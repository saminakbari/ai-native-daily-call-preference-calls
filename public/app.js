const el = id => document.getElementById(id);
let selected;
let pending = false;
let recorder;
let audioUrl;

async function api(path, payload) {
  const options = payload === undefined ? {} : {
    method: 'POST',
    headers: {
      'X-Dashboard': '1',
      'Content-Type': payload instanceof Blob ? payload.type : 'application/json'
    },
    body: payload instanceof Blob ? payload : JSON.stringify(payload)
  };
  const response = await fetch('/api/' + path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function list(id, items, render) {
  const rows = items.map(item => {
    const row = document.createElement('li');
    render(row, item);
    return row;
  });
  el(id).replaceChildren(...rows);
}

async function refresh() {
  const data = await api('dashboard');
  el('schedule').textContent = 'Daily at ' + data.time + ' · ' + data.timezone + ' · ' + data.origin;
  list('runs', data.runs, (row, run) => {
    row.textContent = new Date(run.ran_at).toLocaleString() + ' · ' + run.trigger + ' · ' + run.queued + ' queued';
  });
  list('contacts', data.contacts, (row, contact) => {
    row.textContent = contact.number + ' · ' + contact.status;
  });
  list('calls', data.calls, (row, call) => {
    const button = document.createElement('button');
    button.setAttribute('aria-current', String(selected?.id === call.id));
    button.disabled = pending || Boolean(recorder);
    button.textContent = call.day + ' · ' + call.number + ' · ' + (call.case_name ?? call.status);
    button.onclick = () => work(async () => { render(await api('calls/' + call.id)); });
    row.append(button);
  });
}

function controls() {
  el('start').disabled = pending;
  el('record').disabled = pending;
  el('record').textContent = recorder ? 'Stop and send' : 'Record turn';
  el('end').disabled = pending || Boolean(recorder);
  el('run').disabled = pending;
  el('save-grade').disabled = pending;
  for (const button of el('calls').querySelectorAll('button')) button.disabled = pending || Boolean(recorder);
}

function render(call) {
  selected = call;
  el('detail').hidden = false;
  el('call-title').textContent = call.number;
  el('call-meta').textContent = call.day + ' · ' + call.prompt_version + ' · ' + call.status;
  el('start').hidden = call.status !== 'queued';
  el('record').hidden = call.status !== 'active';
  el('end').hidden = call.status !== 'active';
  list('transcript', call.transcript, (row, turn) => {
    row.dir = 'auto';
    row.textContent = (turn.speaker === 'agent' ? 'Agent' : 'Caller') + ' · ' + turn.text +
      (turn.speech_failed ? ' [speech output failed]' : '');
  });
  el('result').hidden = call.status !== 'finished';
  el('gate').textContent = call.gate ?? '';
  el('intent').textContent = call.intent ? JSON.stringify(call.intent, null, 2) : 'No intent extracted.';
  el('database').textContent = call.database_row ? JSON.stringify(call.database_row, null, 2) : call.gate;
  el('case').value = call.case_name ?? '';
  el('verdict').value = call.verdict ?? '';
  el('reason').value = call.grade_reason ?? '';
  el('grade-status').textContent = call.verdict ? 'Saved verdict: ' + (call.verdict === 'pass' ? 'Pass' : 'Fail') + '.' : '';
  el('download').href = '/api/calls/' + call.id + '/trace';
  controls();
}

async function work(action) {
  if (pending) return;
  pending = true;
  controls();
  el('status').textContent = '';
  try {
    await action();
    await refresh();
  } catch (error) {
    el('status').textContent = error.message;
    if (selected) {
      try { render(await api('calls/' + selected.id)); } catch {}
    }
  } finally {
    pending = false;
    controls();
  }
}

async function update(result) {
  render(result.call);
  if (!result.audio) return;
  const bytes = Uint8Array.from(atob(result.audio), char => char.charCodeAt(0));
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
  const audio = el('audio');
  audio.src = audioUrl;
  audio.hidden = false;
  try {
    await audio.play();
  } catch {
    el('status').textContent = 'Press play to hear the reply before recording your next turn.';
  }
}

const callPost = (action, payload = {}) => api('calls/' + selected.id + '/' + action, payload);
el('start').onclick = () => work(async () => update(await callPost('start')));
el('end').onclick = () => work(async () => update(await callPost('end')));
el('run').onclick = () => work(async () => {
  const result = await api('run', {});
  el('status').textContent = result.queued + ' new simulated call(s) queued.';
});
el('contact').onsubmit = event => {
  event.preventDefault();
  work(async () => {
    await api('contacts', { number: el('number').value.trim() });
    event.target.reset();
  });
};
el('grade').onsubmit = event => {
  event.preventDefault();
  work(async () => {
    const status = el('grade-status');
    status.textContent = 'Saving grade…';
    try {
      render(await callPost('grade', {
        case_name: el('case').value, verdict: el('verdict').value, grade_reason: el('reason').value
      }));
      status.textContent = 'Grade saved. You can now download the trace.';
    } catch (error) {
      status.textContent = error.message;
    }
  });
};
async function recordingToWav(recording) {
  const sampleRate = 16000;
  const decoder = new OfflineAudioContext(1, 1, sampleRate);
  const decoded = await decoder.decodeAudioData(await recording.arrayBuffer());
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index));
  const dataLength = decoded.length * 2;
  const wav = new DataView(new ArrayBuffer(44 + dataLength));
  wav.setUint32(0, 0x52494646); // RIFF
  wav.setUint32(4, wav.byteLength - 8, true);
  wav.setUint32(8, 0x57415645); // WAVE
  wav.setUint32(12, 0x666d7420); // fmt
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true); // PCM
  wav.setUint16(22, 1, true);
  wav.setUint32(24, sampleRate, true);
  wav.setUint32(28, sampleRate * 2, true);
  wav.setUint16(32, 2, true);
  wav.setUint16(34, 16, true);
  wav.setUint32(36, 0x64617461); // data
  wav.setUint32(40, dataLength, true);
  for (let index = 0; index < decoded.length; index += 1) {
    let sample = 0;
    for (const channel of channels) sample += channel[index];
    sample = Math.max(-1, Math.min(1, sample / channels.length));
    wav.setInt16(44 + index * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return new Blob([wav.buffer], { type: 'audio/wav' });
}

el('record').onclick = () => {
  if (recorder) {
    if (recorder.state === 'recording') recorder.stop();
    return;
  }
  work(async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !window.OfflineAudioContext) {
      throw new Error('Use a modern browser on HTTPS or localhost for microphone access.');
    }
    const audio = el('audio');
    if (!audio.paused && !audio.ended) throw new Error('Wait for the spoken reply to finish.');
    const mimeType = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4']
      .find(type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) throw new Error('This browser does not support a compatible recording format.');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [];
    let capture;
    try {
      capture = new MediaRecorder(stream, { mimeType });
      const timeout = setTimeout(() => {
        if (capture.state === 'recording') capture.stop();
      }, 30000);
      capture.ondataavailable = event => chunks.push(event.data);
      capture.onstop = () => {
        clearTimeout(timeout);
        stream.getTracks().forEach(track => track.stop());
        recorder = null;
        work(async () => {
          const recording = new Blob(chunks, { type: capture.mimeType });
          if (!recording.size) throw new Error('No audio was recorded.');
          const wav = await recordingToWav(recording);
          await update(await callPost('turn', wav));
        });
      };
      capture.start();
      recorder = capture;
    } catch (error) {
      stream.getTracks().forEach(track => track.stop());
      throw error;
    }
  });
};
work(async () => {});
setInterval(() => {
  if (!pending && !recorder) refresh().catch(() => {});
}, 15000);
