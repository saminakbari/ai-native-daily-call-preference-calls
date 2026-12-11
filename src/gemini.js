import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';

const BASE_URL = (process.env.LLM_BASE_URL || 'https://api.gapgpt.app/v1').replace(/\/+$/, '');
const MODEL = process.env.LLM_MODEL || 'gemini-3.8-flash';
const TRANSCRIPTION_MODEL = 'gapgpt/whisper-1';
export const SPEECH_MODEL = 'gemini-3.8-flash-tts';
export const PROMPT_VERSION = 'v1';

const prompts = Object.fromEntries(readFileSync(
  new URL('../prompts/' + PROMPT_VERSION + '.txt', import.meta.url), 'utf8'
).trim().split(/\r?\n\r?\n/).map(section => {
  const titleEnd = section.indexOf('\n');
  return [section.slice(0, titleEnd).trim(), section.slice(titleEnd + 1).trim()];
}));
export const opening = prompts.OPENING;

const string = { type: 'string' };
const nullable = { type: ['string', 'null'] };
const actions = ['continue', 'clarify', 'unclear', 'read-back', 'close', 'refuse', 'opt-out'];
const intents = ['prefer', 'none', 'opt-out', 'unclear'];
const fields = ['make', 'body_type', 'model', 'budget', 'evidence'];

async function request(path, model, body) {
  const key = process.env.LLM_API_KEY;
  if (!key) throw new Error('Set LLM_API_KEY to your GapGPT key before starting a voice call.');
  const headers = { Authorization: 'Bearer ' + key };
  if (!(body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const response = await fetch(BASE_URL + path, {
    method: 'POST',
    headers,
    body: body instanceof FormData ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(60000)
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    const message = result?.error?.message;
    const detail = typeof message === 'string'
      ? message.replaceAll(key, '[redacted]').replace(/\s+/g, ' ').trim().slice(0, 400)
      : '';
    throw new Error('GapGPT ' + model + ' returned HTTP ' + response.status + (detail ? '. ' + detail : '.'));
  }
  return response;
}

async function structured(system, input, properties) {
  const schema = { type: 'object', properties, required: Object.keys(properties) };
  const response = await request('/chat/completions', MODEL, {
    model: MODEL,
    messages: [
      { role: 'system', content: system + '\nReturn only a JSON object matching: ' + JSON.stringify(schema) },
      { role: 'user', content: JSON.stringify(input) }
    ]
  });
  const result = await response.json();
  const text = result.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) throw new Error('GapGPT returned empty text.');
  return JSON.parse(text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'));
}

export async function transcribe(bytes, mimeType) {
  const extension = mimeType.split('/')[1];
  const body = new FormData();
  body.set('model', TRANSCRIPTION_MODEL);
  body.set('file', new Blob([bytes], { type: mimeType }), 'turn.' + extension);
  const response = await request('/audio/transcriptions', TRANSCRIPTION_MODEL, body);
  const { text } = await response.json();
  if (typeof text !== 'string' || !text.trim()) throw new Error('GapGPT returned an empty transcript.');
  return text.trim();
}

export async function reply(transcript, clarified, readBack) {
  const result = await structured(prompts.CONVERSE, { clarified, readBack, transcript }, {
    action: { ...string, enum: actions }, text: string
  });
  if (!actions.includes(result.action) || typeof result.text !== 'string' ||
      !result.text.trim() || result.text.length > 1000) throw new Error('Invalid Gemini reply.');
  return result;
}

export async function extract(transcript) {
  const result = await structured(prompts.EXTRACT, { transcript }, {
    intent: { ...string, enum: intents }, complete: { type: 'boolean' },
    ...Object.fromEntries(fields.map(field => [field, nullable]))
  });
  if (!intents.includes(result.intent) || typeof result.complete !== 'boolean' ||
      fields.some(key => result[key] !== null && typeof result[key] !== 'string')) {
    throw new Error('Invalid Gemini intent.');
  }
  for (const key of fields) result[key] = result[key]?.trim() || null;
  return result;
}

export async function speak(text) {
  const response = await request('/audio/speech', SPEECH_MODEL, {
    model: SPEECH_MODEL, input: text, voice: 'Kore', response_format: 'wav'
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.toString('ascii', 0, 4) !== 'RIFF') throw new Error('GapGPT did not return WAV audio.');
  return bytes.toString('base64');
}
