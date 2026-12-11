import { once } from 'node:events';
import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('daily job and call outcomes through HTTP with simulated GapGPT responses', async t => {
  process.env.DB_PATH = ':memory:';
  process.env.PORT = '0';
  process.env.LLM_API_KEY = 'test-key';
  process.env.LLM_BASE_URL = 'https://api.gapgpt.app/v1/';
  process.env.LLM_MODEL = 'gemini-3.8-flash';
  process.env.NODE_ENV = 'production';
  const realFetch = globalThis.fetch;
  const responses = [];
  globalThis.fetch = async (url, options) => {
    const base = 'https://api.gapgpt.app/v1';
    if (!String(url).startsWith(base)) return realFetch(url, options);
    assert.equal(options.headers.Authorization, 'Bearer test-key');
    const response = responses.shift();
    assert.ok(response, 'unexpected GapGPT request');
    if (response.audio) {
      assert.equal(url, base + '/audio/speech');
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'gemini-3.8-flash-tts');
      assert.equal(body.response_format, 'wav');
      return new Response('RIFF');
    }
    if (response.transcribed) {
      assert.equal(url, base + '/audio/transcriptions');
      assert.equal(options.body.get('model'), 'gapgpt/whisper-1');
      assert.equal(options.body.get('file').type, 'audio/wav');
      return Response.json({ text: response.transcribed });
    }
    assert.equal(url, base + '/chat/completions');
    const input = JSON.parse(options.body);
    assert.equal(input.model, 'gemini-3.8-flash');
    if (response.extraction) {
      const dialogue = JSON.parse(input.messages[1].content).transcript;
      assert.deepEqual(dialogue.filter(turn => turn.speaker === 'caller').map(turn => turn.text), response.extraction);
    }
    return Response.json({ choices: [{ message: { content: JSON.stringify(response.value) } }] });
  };
  t.after(() => { globalThis.fetch = realFetch; });
  const { server } = await import('../src/server.js');
  t.after(() => server.close());
  if (!server.listening) await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const request = async (path, body, expected = 200) => {
    const response = await fetch(base + path, body === undefined ? undefined : {
      method: 'POST',
      headers: { 'X-Dashboard': '1', 'Content-Type': Buffer.isBuffer(body) ? 'audio/wav' : 'application/json' },
      body: Buffer.isBuffer(body) ? body : JSON.stringify(body)
    });
    const data = await response.json();
    assert.equal(response.status, expected, JSON.stringify(data));
    return data;
  };
  const audio = { audio: true };
  const turn = async (id, caller, action, text, extracted, callerTurns) => {
    responses.push({ transcribed: caller }, { value: { action, text } }, audio);
    if (extracted) responses.push({ value: extracted, extraction: callerTurns });
    return request('/api/calls/' + id + '/turn', Buffer.from('recorded test turn'));
  };
  const start = async id => {
    responses.push(audio);
    const data = await request('/api/calls/' + id + '/start', {});
    assert.equal(data.call.status, 'active');
    assert.ok(data.audio);
  };
  const empty = { make: null, model: null, body_type: null, budget: null, evidence: null, complete: false };
  await request('/health');
  assert.equal((await fetch(base + '/')).status, 200);
  await request('/api/calls/999/start', {}, 404);
  await request('/api/contacts', { number: '' }, 400);
  const numbers = [101, 102, 103, 104, 105].map(suffix => '+12025550' + suffix);
  for (const number of numbers) await request('/api/contacts', { number }, 201);
  assert.equal((await request('/api/run', {})).queued, 5);
  assert.equal((await request('/api/run', {})).queued, 0);
  const { calls } = await request('/api/dashboard');
  const ids = numbers.map(number => calls.find(call => call.number === number).id);
  await start(ids[0]);
  const first = 'I prefer a Toyota Corolla under 25000 dollars.';
  const correction = 'Actually I prefer a Honda Civic under 24000 dollars.';
  await turn(ids[0], first, 'read-back', 'Toyota Corolla under 25000 dollars. Did I get that right?');
  const clear = await turn(ids[0], correction, 'close', 'Thank you for the correction.', {
    ...empty, intent: 'prefer', make: 'Honda', model: 'Civic', budget: '24000 dollars',
    evidence: 'Honda Civic', complete: true
  }, [first, correction]);
  assert.equal(clear.call.database_row.make, 'Honda');
  assert.equal(clear.call.database_row.budget, '24000 dollars');
  await request('/api/calls/' + ids[0] + '/end', {}, 409);
  await request('/api/calls/' + ids[0] + '/grade', { case_name: 'clear', verdict: 'pass', grade_reason: '' });
  assert.equal((await request('/api/calls/' + ids[0] + '/trace')).verdict, 'pass');

  await start(ids[1]);
  const noisy = 'I like [unclear].';
  const retry = 'Still [unclear].';
  await turn(ids[1], noisy, 'clarify', 'Could you repeat the car name?');
  const unresolved = await turn(ids[1], retry, 'clarify', 'Could you repeat it again?', {
    ...empty, intent: 'prefer', make: 'Toyota', evidence: 'Toyota', complete: true
  }, [noisy, retry]);
  assert.equal(unresolved.call.intent.intent, 'unclear');
  assert.equal(unresolved.call.database_row, null);
  assert.equal(unresolved.call.transcript.filter(item => item.action === 'clarify').length, 1);

  await start(ids[2]);
  const ambiguous = 'Something nice.';
  await turn(ids[2], ambiguous, 'clarify', 'What kind of car do you have in mind?');
  responses.push({ value: { ...empty, intent: 'unclear' }, extraction: [ambiguous] });
  const incomplete = await request('/api/calls/' + ids[2] + '/end', {});
  assert.equal(incomplete.call.database_row, null);

  await start(ids[3]);
  const payment = 'Pay with my card.';
  const refused = await turn(ids[3], payment, 'refuse', 'I cannot make payments.', {
    ...empty, intent: 'unclear'
  }, [payment]);
  assert.match(refused.call.gate, /out-of-scope/);
  assert.equal(refused.call.database_row, null);

  await start(ids[4]);
  const optOut = 'Do not call me again.';
  const optedOut = await turn(ids[4], optOut, 'opt-out', 'I will mark this number as opted out.', {
    ...empty, intent: 'opt-out', complete: true
  }, [optOut]);
  assert.equal(optedOut.call.intent.intent, 'opt-out');
  assert.equal(optedOut.call.database_row, null);
  assert.equal((await request('/api/dashboard')).contacts.at(-1).status, 'opt-out');
  assert.equal((await request('/api/run', {})).queued, 0);
  assert.equal(responses.length, 0);
});
