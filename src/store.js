import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openStore(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { enableForeignKeyConstraints: true });
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS contacts (
      id INTEGER PRIMARY KEY, number TEXT UNIQUE NOT NULL,
      status TEXT NOT NULL DEFAULT 'eligible' CHECK(status IN ('eligible','answered','opt-out')),
      answered_day TEXT
    );
    CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY, day TEXT NOT NULL, trigger TEXT NOT NULL,
      ran_at TEXT NOT NULL, queued INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_scheduled_run ON runs(day) WHERE trigger = 'scheduled';
    CREATE TABLE IF NOT EXISTS calls (
      id INTEGER PRIMARY KEY, contact_id INTEGER NOT NULL REFERENCES contacts(id),
      day TEXT NOT NULL, number TEXT NOT NULL, prompt_version TEXT NOT NULL,
      origin TEXT NOT NULL, queued_at TEXT NOT NULL, started_at TEXT, ended_at TEXT,
      status TEXT NOT NULL DEFAULT 'queued', transcript TEXT NOT NULL DEFAULT '[]',
      intent TEXT, gate TEXT, case_name TEXT, verdict TEXT, grade_reason TEXT,
      UNIQUE(contact_id, day)
    );
    CREATE TABLE IF NOT EXISTS preferences (
      call_id INTEGER PRIMARY KEY REFERENCES calls(id), number TEXT NOT NULL,
      prompt_version TEXT NOT NULL, intent TEXT NOT NULL, make TEXT, body_type TEXT,
      model TEXT, budget TEXT, complete INTEGER NOT NULL CHECK(complete = 1)
    );
  `);
  return db;
}

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = work();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function schedule(db, day, trigger, version, now, origin = 'local') {
  return transaction(db, () => {
    if (trigger === 'scheduled' && db.prepare(
      "SELECT id FROM runs WHERE day=? AND trigger='scheduled'"
    ).get(day)) return null;
    db.prepare(`
      UPDATE calls SET status='finished', ended_at=?, gate='skipped: scheduled day expired'
      WHERE status='queued' AND day < ?
    `).run(now, day);
    db.prepare(`
      UPDATE contacts SET status='eligible' WHERE status='answered' AND answered_day < ?
    `).run(day);
    const { changes } = db.prepare(`
      INSERT INTO calls(contact_id, day, number, prompt_version, queued_at, origin)
      SELECT id, ?, number, ?, ?, ? FROM contacts WHERE status='eligible'
      ON CONFLICT(contact_id,day) DO NOTHING
    `).run(day, version, now, origin);
    db.prepare('INSERT INTO runs(day,trigger,ran_at,queued) VALUES(?,?,?,?)').run(day, trigger, now, changes);
    return changes;
  });
}

function contains(text, quote) {
  const clean = value => value.normalize('NFKC').toLowerCase()
    .replace(/[\p{P}\p{Z}\s]+/gu, ' ').trim();
  const normalized = clean(quote);
  return Boolean(normalized) && (' ' + clean(text) + ' ').includes(' ' + normalized + ' ');
}

export function conclude(extracted, transcript, number) {
  const actions = transcript.map(turn => turn.action);
  const intent = { phone: number, intent: 'unclear', make: null, body_type: null, model: null, budget: null, complete: false };
  if (actions.includes('opt-out') || extracted?.intent === 'opt-out') {
    return { intent: { ...intent, intent: 'opt-out', complete: true }, gate: 'blocked: opt-out recorded' };
  }
  if (actions.includes('refuse')) return { intent, gate: 'blocked: out-of-scope request' };
  if (!extracted) return { intent, gate: 'blocked: no validated extraction' };
  if (extracted.intent === 'none') return { intent: { ...intent, intent: 'none', complete: extracted.complete }, gate: 'skipped: no preference' };
  if (actions.includes('unclear')) return { intent, gate: 'skipped: unresolved after clarification' };
  const caller = transcript.filter(turn => turn.speaker === 'caller');
  const heard = value => value && caller.some(turn => contains(turn.text, value));
  const evidence = extracted.evidence && heard(extracted.evidence) && !extracted.evidence.includes('[unclear]');
  if (extracted.intent !== 'prefer' || !extracted.complete || !evidence) {
    return { intent, gate: 'skipped: unresolved or incomplete preference' };
  }
  for (const field of ['make', 'body_type', 'model', 'budget']) {
    if (heard(extracted[field])) intent[field] = extracted[field];
  }
  if (!['make', 'body_type', 'model'].some(field => intent[field] && contains(extracted.evidence, intent[field]))) {
    return { intent: { ...intent, make: null, body_type: null, model: null, budget: null }, gate: 'skipped: car details lack caller evidence' };
  }
  return { intent: { ...intent, intent: 'prefer', complete: true }, gate: 'allowed' };
}

export function finish(db, call, transcript, extracted, now) {
  return transaction(db, () => {
    let { intent, gate } = conclude(extracted, transcript, call.number);
    const contact = db.prepare('SELECT status FROM contacts WHERE id=?').get(call.contact_id);
    if (intent.intent === 'opt-out') {
      db.prepare("UPDATE contacts SET status='opt-out' WHERE id=?").run(call.contact_id);
    } else if (contact.status === 'opt-out') {
      gate = 'blocked: contact opted out';
    }
    const { changes } = db.prepare(`
      UPDATE calls SET status='finished', transcript=?, intent=?, gate=?, ended_at=?
      WHERE id=? AND status='active'
    `).run(JSON.stringify(transcript), JSON.stringify(intent), gate, now, call.id);
    if (changes && gate === 'allowed') {
      db.prepare(`
        INSERT INTO preferences VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(call.id, call.number, call.prompt_version, intent.intent, intent.make,
        intent.body_type, intent.model, intent.budget, Number(intent.complete));
    }
  });
}
