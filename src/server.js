import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { extract, opening, PROMPT_VERSION, reply, speak, transcribe } from './gemini.js';
import { finish, openStore, schedule, transaction } from './store.js';

const {
  HOST = '127.0.0.1', PORT = '8080', DB_PATH = 'data/calls.sqlite',
  TIME_ZONE = 'Asia/Tehran', DAILY_TIME = '10:00',
  TRACE_ORIGIN = 'local'
} = process.env;

if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(DAILY_TIME)) throw new Error('DAILY_TIME must be HH:MM.');
const clock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const today = () => clock.format(new Date()).slice(0, 10);
const now = () => new Date().toISOString();
const db = openStore(DB_PATH);
const assets = new Map([
  ['/', ['text/html; charset=utf-8', 'index.html']],
  ['/app.js', ['text/javascript; charset=utf-8', 'app.js']],
  ['/style.css', ['text/css; charset=utf-8', 'style.css']]
].map(([path, [type, name]]) => [path, [type, readFileSync(new URL('../public/' + name, import.meta.url))]]));
const busy = new Set();
const cases = ['clear', 'noisy', 'ambiguous', 'out-of-scope'];
const mimeTypes = new Set(['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav']);
const getCall = id => db.prepare('SELECT * FROM calls WHERE id=?').get(id);

function failure(status, message) {
  return Object.assign(new Error(message), { status });
}

function send(res, status, value, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type });
  res.end(type.startsWith('application/json') ? JSON.stringify(value) : value);
}

async function body(req, limit = 16000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw failure(413, 'Request is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function json(req) {
  try {
    return JSON.parse(await body(req));
  } catch (error) {
    if (error.status) throw error;
    throw failure(400, 'Invalid JSON.');
  }
}

function trace(id) {
  const call = getCall(id);
  if (!call) throw failure(404, 'Call not found.');
  return {
    ...call,
    transcript: JSON.parse(call.transcript),
    intent: JSON.parse(call.intent),
    database_row: db.prepare('SELECT * FROM preferences WHERE call_id=?').get(id) ?? null
  };
}

function saveTranscript(id, transcript) {
  db.prepare('UPDATE calls SET transcript=? WHERE id=?').run(JSON.stringify(transcript), id);
}

async function endCall(call, transcript) {
  const callerSpoke = transcript.some(turn => turn.speaker === 'caller');
  try {
    finish(db, call, transcript, callerSpoke ? await extract(transcript) : null, now());
  } catch (error) {
    if (!transcript.some(turn => ['refuse', 'opt-out'].includes(turn.action))) throw error;
    finish(db, call, transcript, null, now());
  }
}

function startScheduled() {
  const local = clock.format(new Date());
  if (local.slice(11) >= DAILY_TIME) schedule(db, local.slice(0, 10), 'scheduled', PROMPT_VERSION, now(), TRACE_ORIGIN);
}
startScheduled();
setInterval(startScheduled, 15000).unref();

async function callAction(req, res, id, action) {
  if (busy.has(id)) throw failure(409, 'Wait for the current turn to finish.');
  busy.add(id);
  try {
    const call = getCall(id);
    if (!call) throw failure(404, 'Call not found.');
    const transcript = JSON.parse(call.transcript);
    if (action === 'grade') {
      const { case_name, verdict, grade_reason } = (await json(req)) ?? {};
      if (!cases.includes(case_name) || !['pass', 'fail'].includes(verdict) ||
          typeof grade_reason !== 'string' || (verdict === 'fail' && !grade_reason.trim())) {
        throw failure(400, 'Choose a case and verdict. For a failure, enter the reason.');
      }
      if (call.status !== 'finished') throw failure(409, 'Finish the call before grading.');
      db.prepare('UPDATE calls SET case_name=?, verdict=?, grade_reason=? WHERE id=?')
        .run(case_name, verdict, grade_reason.trim(), id);
      return send(res, 200, trace(id));
    }
    if (action === 'start') {
      const contact = db.prepare('SELECT status FROM contacts WHERE id=?').get(call.contact_id);
      if (call.status !== 'queued' || call.day !== today() || contact?.status !== 'eligible') {
        throw failure(409, 'This call is no longer eligible to start.');
      }
      if (call.prompt_version !== PROMPT_VERSION) throw failure(409, 'Use a call queued with the current prompt version.');
      const audio = await speak(opening);
      transaction(db, () => {
        if (call.day !== today()) throw failure(409, 'The scheduled day has ended.');
        db.prepare("UPDATE contacts SET status='answered',answered_day=? WHERE id=? AND status='eligible'")
          .run(call.day, call.contact_id);
        db.prepare("UPDATE calls SET started_at=?,status='active',transcript=? WHERE id=?")
          .run(now(), JSON.stringify([{ speaker: 'agent', text: opening }]), id);
      });
      return send(res, 200, { audio, call: trace(id) });
    }
    if (call.status !== 'active') throw failure(409, 'This call is not active.');
    if (call.prompt_version !== PROMPT_VERSION) throw failure(409, 'This call requires its original prompt version.');
    if (action === 'end') {
      await endCall(call, transcript);
      return send(res, 200, { call: trace(id) });
    }

    const mime = req.headers['content-type']?.split(';')[0];
    if (!mimeTypes.has(mime)) throw failure(415, 'Use WebM, Ogg, MP4 or WAV audio.');
    const audio = await body(req, 5_000_000);
    if (!audio.length) throw failure(400, 'No audio was recorded.');
    const text = await transcribe(audio, mime === 'audio/mp4' ? 'audio/m4a' : mime);
    const clarified = transcript.some(turn => turn.action === 'clarify');
    const readBack = transcript.some(turn => turn.action === 'read-back');
    transcript.push({ speaker: 'caller', text });
    saveTranscript(id, transcript);
    let response = await reply(transcript, clarified, readBack);
    if (response.action === 'clarify' && clarified) {
      response = { action: 'unclear', text: 'I could not confirm a car preference. Thank you for your time.' };
    }
    if (response.action === 'read-back' && readBack) {
      response = { action: 'close', text: 'Thank you for sharing your preference.' };
    }
    const ending = ['close', 'unclear', 'refuse', 'opt-out'].includes(response.action);
    if (response.action === 'opt-out') {
      db.prepare("UPDATE contacts SET status='opt-out' WHERE id=?").run(call.contact_id);
    }
    const spoken = await speak(response.text).catch(error => {
      if (!['opt-out', 'refuse'].includes(response.action)) throw error;
      return null;
    });
    transcript.push({ speaker: 'agent', ...response, ...(spoken ? {} : { speech_failed: true }) });
    saveTranscript(id, transcript);
    if (ending) await endCall(call, transcript);
    return send(res, 200, { audio: spoken, call: trace(id) });
  } finally {
    busy.delete(id);
  }
}

export const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; media-src 'self' blob:; frame-ancestors 'none'");
  res.setHeader('Permissions-Policy', 'microphone=(self)');
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/health' && req.method === 'GET') {
      db.prepare('SELECT 1').get();
      return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && req.headers['x-dashboard'] !== '1') throw failure(403, 'Dashboard header required.');
    if (req.method === 'GET' && assets.has(path)) {
      const [type, content] = assets.get(path);
      return send(res, 200, content, type);
    }
    if (req.method === 'GET' && path === '/api/dashboard') {
      return send(res, 200, {
        day: today(), timezone: TIME_ZONE, time: DAILY_TIME, origin: TRACE_ORIGIN,
        contacts: db.prepare('SELECT * FROM contacts ORDER BY id').all(),
        calls: db.prepare('SELECT id,number,day,status,gate,case_name FROM calls ORDER BY id DESC LIMIT 100').all(),
        runs: db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 10').all()
      });
    }
    if (req.method === 'POST' && path === '/api/contacts') {
      const { number } = (await json(req)) ?? {};
      if (typeof number !== 'string' || !/^\+[1-9]\d{6,14}$/.test(number)) {
        throw failure(400, 'Enter a number in international format, for example +12025550101.');
      }
      const result = db.prepare('INSERT INTO contacts(number) VALUES(?) ON CONFLICT(number) DO NOTHING').run(number);
      if (!result.changes) throw failure(409, 'This number is already on the list.');
      return send(res, 201, { number });
    }
    if (req.method === 'POST' && path === '/api/run') {
      return send(res, 200, { queued: schedule(db, today(), 'manual', PROMPT_VERSION, now(), TRACE_ORIGIN) });
    }
    const match = path.match(/^\/api\/calls\/(\d+)(?:\/(start|turn|end|grade|trace))?$/);
    if (match) {
      const id = Number(match[1]);
      const action = match[2];
      if (req.method === 'GET' && (!action || action === 'trace')) {
        const data = trace(id);
        if (action) res.setHeader('Content-Disposition', 'attachment; filename="call-' + id + '.json"');
        return send(res, 200, data);
      }
      if (req.method === 'POST' && action && action !== 'trace') return await callAction(req, res, id, action);
    }
    throw failure(404, 'Page not found.');
  } catch (error) {
    if (!res.headersSent) send(res, error.status ?? 502, { error: error.message === 'fetch failed' ? 'Cannot reach GapGPT from this server.' : error.message });
  }
});
server.listen(Number(PORT), HOST, () => console.log('Daily calls listening on ' + HOST + ':' + PORT));

