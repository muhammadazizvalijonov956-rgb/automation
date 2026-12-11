import fs from 'fs';
import path from 'path';

export interface SfxPaths {
  whoosh: string;
  pop: string;
  verdict: string;
  bed: string;
}

function writeWav(filePath: string, samples: Float32Array, sampleRate = 44100): void {
  const numSamples = samples.length;
  const byteRate = sampleRate * 2;
  const blockAlign = 2;
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // Mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(16, 34); // 16-bit
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  fs.writeFileSync(filePath, buffer);
}

function generateWhoosh(sampleRate = 44100): Float32Array {
  const duration = 0.42;
  const len = Math.floor(sampleRate * duration);
  const out = new Float32Array(len);
  let lp = 0;
  let hp = 0;

  for (let i = 0; i < len; i++) {
    const t = i / len;
    const env = Math.sin(Math.PI * t) ** 1.6;
    const white = Math.random() * 2 - 1;
    const cutoff = 0.04 + Math.sin(Math.PI * t) * 0.22;
    lp += cutoff * (white - lp);
    hp = lp - hp * 0.85;
    const sub = Math.sin(2 * Math.PI * (90 + 140 * t) * (i / sampleRate)) * 0.25;
    out[i] = (hp * 1.4 + sub) * env * 0.55;
  }
  return out;
}

function generateWinnerPop(sampleRate = 44100): Float32Array {
  const duration = 0.38;
  const len = Math.floor(sampleRate * duration);
  const out = new Float32Array(len);

  for (let i = 0; i < len; i++) {
    const sec = i / sampleRate;
    const t = i / len;
    // Crisp pitch-drop pop + bright two-note chime (C6 -> G6)
    const popEnv = Math.exp(-sec * 38);
    const popFreq = 180 + 420 * Math.exp(-sec * 45);
    const pop = Math.sin(2 * Math.PI * popFreq * sec) * popEnv * 0.5;

    const chimeEnv = Math.exp(-sec * 11);
    const tone1 = Math.sin(2 * Math.PI * 1046.5 * sec) * 0.32;
    const tone2 = sec > 0.055 ? Math.sin(2 * Math.PI * 1567.98 * (sec - 0.055)) * 0.35 : 0;

    out[i] = (pop + (tone1 + tone2) * chimeEnv) * (1 - t * 0.15) * 0.65;
  }
  return out;
}

function generateVerdictHit(sampleRate = 44100): Float32Array {
  const duration = 0.95;
  const len = Math.floor(sampleRate * duration);
  const out = new Float32Array(len);

  for (let i = 0; i < len; i++) {
    const sec = i / sampleRate;
    // Sub drop + warm major triad swell
    const subEnv = Math.exp(-sec * 5.5);
    const subFreq = 48 + 75 * Math.exp(-sec * 14);
    const sub = Math.sin(2 * Math.PI * subFreq * sec) * subEnv * 0.65;

    const padEnv = Math.min(1, sec / 0.06) * Math.exp(-sec * 3.2);
    const c4 = Math.sin(2 * Math.PI * 261.63 * sec);
    const g4 = Math.sin(2 * Math.PI * 392.0 * sec);
    const e5 = Math.sin(2 * Math.PI * 659.25 * sec);
    const chord = (c4 * 0.4 + g4 * 0.35 + e5 * 0.25) * padEnv * 0.45;

    out[i] = (sub + chord) * 0.75;
  }
  return out;
}

function generateAmbientBed(sampleRate = 44100): Float32Array {
  // Seamless 4-second warm low-pass tech pulse
  const duration = 4.0;
  const len = Math.floor(sampleRate * duration);
  const out = new Float32Array(len);

  for (let i = 0; i < len; i++) {
    const sec = i / sampleRate;
    const pulse = 0.65 + 0.35 * Math.sin(2 * Math.PI * 1.0 * sec); // 120 BPM half-note pulse
    const bass = Math.sin(2 * Math.PI * 65.41 * sec) * 0.45; // C2
    const fifth = Math.sin(2 * Math.PI * 98.0 * sec) * 0.25; // G2
    const shimmer = Math.sin(2 * Math.PI * 196.0 * sec) * 0.12 * pulse;
    out[i] = (bass + fifth + shimmer) * pulse * 0.35;
  }
  return out;
}

export function ensureSfxAssets(): SfxPaths {
  const sfxDir = path.join(process.cwd(), 'output', 'sfx');
  fs.mkdirSync(sfxDir, { recursive: true });

  const paths: SfxPaths = {
    whoosh: path.join(sfxDir, 'whoosh.wav'),
    pop: path.join(sfxDir, 'pop.wav'),
    verdict: path.join(sfxDir, 'verdict.wav'),
    bed: path.join(sfxDir, 'bed.wav'),
  };

  if (!fs.existsSync(paths.whoosh)) writeWav(paths.whoosh, generateWhoosh());
  if (!fs.existsSync(paths.pop)) writeWav(paths.pop, generateWinnerPop());
  if (!fs.existsSync(paths.verdict)) writeWav(paths.verdict, generateVerdictHit());
  if (!fs.existsSync(paths.bed)) writeWav(paths.bed, generateAmbientBed());

  return paths;
}