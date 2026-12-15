import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, '../public');
const androidRawDir = path.resolve(__dirname, '../android/app/src/main/res/raw');

function createWavBuffer(samples, sampleRate = 44100, numChannels = 1) {
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * bytesPerSample;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);

  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bytesPerSample * 8, 34);

  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    const val = s < 0 ? s * 0x8000 : s * 0x7fff;
    buffer.writeInt16LE(Math.round(val), 44 + i * 2);
  }

  return buffer;
}

function normalize(samples, peakTarget = 0.85) {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
  }
  if (peak > 0) {
    const scale = peakTarget / peak;
    for (let i = 0; i < samples.length; i++) {
      samples[i] *= scale;
    }
  }
  return samples;
}

function generateNotificationChime() {
  const sampleRate = 44100;
  const duration = 0.52;
  const totalSamples = Math.floor(sampleRate * duration);
  const samples = new Float32Array(totalSamples);

  const notes = [
    { start: 0.0, freq: 587.33, tau: 0.15, amp: 0.65 },
    { start: 0.08, freq: 880.0, tau: 0.18, amp: 0.72 },
    { start: 0.16, freq: 1174.66, tau: 0.28, amp: 0.85 },
    { start: 0.165, freq: 2349.32, tau: 0.14, amp: 0.18 },
  ];

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    let val = 0;
    for (const note of notes) {
      if (t >= note.start) {
        const dt = t - note.start;
        const attack = Math.min(1, dt / 0.005);
        const decay = Math.exp(-dt / note.tau);
        const env = attack * decay * note.amp;
        const f = note.freq;
        val +=
          (Math.sin(2 * Math.PI * f * dt) * 0.7 +
            Math.sin(2 * Math.PI * f * 2.0 * dt) * 0.2 +
            Math.sin(2 * Math.PI * f * 3.01 * dt) * 0.1) *
          env;
      }
    }
    samples[i] = val;
  }
  return createWavBuffer(normalize(samples, 0.86), sampleRate, 1);
}

function generateMessagePing() {
  const sampleRate = 44100;
  const duration = 0.36;
  const totalSamples = Math.floor(sampleRate * duration);
  const samples = new Float32Array(totalSamples);

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    let val = 0;
    if (t < 0.18) {
      const dt = t;
      const attack = Math.min(1, dt / 0.004);
      const decay = Math.exp(-dt / 0.08);
      const freq = 520 + (659.25 - 520) * Math.min(1, dt / 0.015);
      val +=
        (Math.sin(2 * Math.PI * freq * dt) * 0.8 +
          Math.sin(2 * Math.PI * freq * 2 * dt) * 0.2) *
        attack *
        decay *
        0.7;
    }
    if (t >= 0.06) {
      const dt = t - 0.06;
      const attack = Math.min(1, dt / 0.005);
      const decay = Math.exp(-dt / 0.18);
      const freq = 987.77;
      val +=
        (Math.sin(2 * Math.PI * freq * dt) * 0.75 +
          Math.sin(2 * Math.PI * freq * 2 * dt) * 0.18 +
          Math.sin(2 * Math.PI * freq * 3 * dt) * 0.07) *
        attack *
        decay *
        0.82;
    }
    samples[i] = val;
  }
  return createWavBuffer(normalize(samples, 0.84), sampleRate, 1);
}

// Original Handover incoming ringtone (loopable 2.4s warm marimba-bell arpeggio)
function generateCallRingtone() {
  const sampleRate = 44100;
  const duration = 2.4;
  const totalSamples = Math.floor(sampleRate * duration);
  const samples = new Float32Array(totalSamples);

  const notes = [
    { start: 0.0, freq: 523.25, tau: 0.24, amp: 0.7 },   // C5
    { start: 0.14, freq: 659.25, tau: 0.24, amp: 0.75 }, // E5
    { start: 0.28, freq: 783.99, tau: 0.30, amp: 0.8 },  // G5
    { start: 0.44, freq: 1046.5, tau: 0.42, amp: 0.85 }, // C6
    { start: 0.92, freq: 659.25, tau: 0.22, amp: 0.65 }, // E5
    { start: 1.06, freq: 783.99, tau: 0.28, amp: 0.78 }, // G5
    { start: 1.22, freq: 987.77, tau: 0.45, amp: 0.8 },  // B5
  ];

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    let val = 0;
    for (const note of notes) {
      if (t >= note.start) {
        const dt = t - note.start;
        const attack = Math.min(1, dt / 0.008);
        const decay = Math.exp(-dt / note.tau);
        const f = note.freq;
        val +=
          (Math.sin(2 * Math.PI * f * dt) * 0.72 +
            Math.sin(2 * Math.PI * f * 2.0 * dt) * 0.2 +
            Math.sin(2 * Math.PI * f * 3.0 * dt) * 0.08) *
          attack *
          decay *
          note.amp;
      }
    }
    samples[i] = val;
  }
  return createWavBuffer(normalize(samples, 0.82), sampleRate, 1);
}

// Original Handover outgoing ringback (loopable 3.2s gentle warm double-pulse)
function generateCallRingback() {
  const sampleRate = 44100;
  const duration = 3.2;
  const totalSamples = Math.floor(sampleRate * duration);
  const samples = new Float32Array(totalSamples);

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    let env = 0;
    if (t < 0.75) {
      env = Math.min(1, t / 0.03) * Math.min(1, (0.75 - t) / 0.05);
    } else if (t >= 0.95 && t < 1.55) {
      const dt = t - 0.95;
      env = Math.min(1, dt / 0.03) * Math.min(1, (1.55 - t) / 0.05);
    }
    if (env > 0) {
      samples[i] =
        (Math.sin(2 * Math.PI * 440 * t) * 0.55 +
          Math.sin(2 * Math.PI * 480 * t) * 0.45) *
        env *
        0.35;
    }
  }
  return createWavBuffer(normalize(samples, 0.42), sampleRate, 1);
}

function generateCallConnectTone() {
  const sampleRate = 44100;
  const duration = 0.34;
  const totalSamples = Math.floor(sampleRate * duration);
  const samples = new Float32Array(totalSamples);
  const notes = [
    { start: 0.0, freq: 523.25, tau: 0.12, amp: 0.65 },
    { start: 0.08, freq: 783.99, tau: 0.18, amp: 0.85 },
  ];
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    let val = 0;
    for (const n of notes) {
      if (t >= n.start) {
        const dt = t - n.start;
        val += Math.sin(2 * Math.PI * n.freq * dt) * Math.min(1, dt / 0.006) * Math.exp(-dt / n.tau) * n.amp;
      }
    }
    samples[i] = val;
  }
  return createWavBuffer(normalize(samples, 0.65), sampleRate, 1);
}

function generateCallEndTone() {
  const sampleRate = 44100;
  const duration = 0.38;
  const totalSamples = Math.floor(sampleRate * duration);
  const samples = new Float32Array(totalSamples);
  const notes = [
    { start: 0.0, freq: 480, tau: 0.11, amp: 0.7 },
    { start: 0.11, freq: 340, tau: 0.18, amp: 0.8 },
  ];
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    let val = 0;
    for (const n of notes) {
      if (t >= n.start) {
        const dt = t - n.start;
        val += Math.sin(2 * Math.PI * n.freq * dt) * Math.min(1, dt / 0.006) * Math.exp(-dt / n.tau) * n.amp;
      }
    }
    samples[i] = val;
  }
  return createWavBuffer(normalize(samples, 0.62), sampleRate, 1);
}

function generateCallBusyTone() {
  const sampleRate = 44100;
  const duration = 0.9;
  const totalSamples = Math.floor(sampleRate * duration);
  const samples = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const active = (t < 0.22) || (t >= 0.42 && t < 0.64);
    if (active) {
      samples[i] = (Math.sin(2 * Math.PI * 480 * t) + Math.sin(2 * Math.PI * 620 * t)) * 0.35;
    }
  }
  return createWavBuffer(normalize(samples, 0.55), sampleRate, 1);
}

fs.mkdirSync(publicDir, { recursive: true });
fs.mkdirSync(androidRawDir, { recursive: true });

fs.writeFileSync(path.join(publicDir, 'notification.wav'), generateNotificationChime());
fs.writeFileSync(path.join(publicDir, 'message.wav'), generateMessagePing());
const ringtoneBuf = generateCallRingtone();
fs.writeFileSync(path.join(publicDir, 'ringtone.wav'), ringtoneBuf);
fs.writeFileSync(path.join(androidRawDir, 'handover_ringtone.wav'), ringtoneBuf);
fs.writeFileSync(path.join(publicDir, 'ringback.wav'), generateCallRingback());
fs.writeFileSync(path.join(publicDir, 'call-connect.wav'), generateCallConnectTone());
fs.writeFileSync(path.join(publicDir, 'call-end.wav'), generateCallEndTone());
fs.writeFileSync(path.join(publicDir, 'call-busy.wav'), generateCallBusyTone());

console.log('Generated all Handover notification and call audio assets.');
