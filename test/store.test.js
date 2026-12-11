import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conclude, openStore, schedule } from '../src/store.js';

test('scheduled runs happen once daily and exclude opted-out numbers across days', () => {
  const db = openStore(':memory:');
  db.exec(`
    INSERT INTO contacts(number,status,answered_day) VALUES
      ('+12025550101','answered','2026-12-10'),
      ('+12025550102','opt-out',NULL),
      ('+12025550103','answered','2026-12-11');
  `);
  const date = '2026-12-11';
  const time = date + 'T09:00:00Z';
  assert.equal(schedule(db, date, 'scheduled', 'v1', time), 1);
  assert.equal(schedule(db, date, 'scheduled', 'v1', time), null);
  assert.equal(schedule(db, date, 'manual', 'v1', time), 0);
  assert.deepEqual(db.prepare('SELECT number FROM calls').all().map(row => row.number), ['+12025550101']);
  db.close();
});

test('extraction requires evidence from a caller turn and honors opt-out over a prior preference', () => {
  const extracted = { intent: 'prefer', make: 'Toyota', model: 'Corolla', evidence: 'Toyota Corolla', complete: true };
  const transcript = [
    { speaker: 'agent', text: 'Toyota Corolla?' },
    { speaker: 'caller', text: 'I am unsure.' }
  ];
  assert.equal(conclude(extracted, transcript, '+12025550101').intent.intent, 'unclear');
  transcript.push({ speaker: 'agent', action: 'opt-out', text: 'I will opt you out.' });
  assert.equal(conclude(extracted, transcript, '+12025550101').intent.intent, 'opt-out');
});
