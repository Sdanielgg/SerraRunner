/* global __dirname */
const fs = require('node:fs');
const path = require('node:path');
const { Buffer } = require('node:buffer');

// Original, deterministic engine loops. Every partial completes a whole number
// of cycles. Long local clips avoid frequent queue transitions on mobile.
const sampleRate = 22050;
const frames = sampleRate * 16;
// Exhaust pulse frequency, harmonic balance and mechanical noise give each
// engine a distinct loop. The mixer changes the loop's pitch as revs rise.
const profiles = {
  jeep: { pulse: 40, grit: 0.24, resonance: 3, sharpness: 1.22 },
  crawler: { pulse: 30, grit: 0.32, resonance: 2, sharpness: 1.35 },
  rally: { pulse: 55, grit: 0.17, resonance: 4, sharpness: 1.04 },
  gt3: { pulse: 70, grit: 0.13, resonance: 5, sharpness: 0.98 },
};
const directory = path.resolve(__dirname, '../assets/audio');
fs.mkdirSync(directory, { recursive: true });
function writeClip(filename, samples, peak) {
  const wav = Buffer.alloc(44 + samples.length * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24); wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((value, index) => wav.writeInt16LE(Math.round(value / peak * 26000), 44 + index * 2));
  fs.writeFileSync(path.join(directory, filename), wav);
}
for (const [id, profile] of Object.entries(profiles)) {
  const samples = new Float64Array(frames);
  const weights = Array.from({ length: 18 }, (_, index) => {
    const harmonic = index + 1;
    return (1 + 1.3 * Math.exp(-(((harmonic - profile.resonance) / 1.5) ** 2))) / harmonic ** profile.sharpness;
  });
  let peak = 0;
  for (let frame = 0; frame < frames; frame++) {
    const time = frame / sampleRate;
    const cycle = Math.PI * 2 * profile.pulse * time;
    let exhaust = 0;
    for (let harmonic = 1; harmonic <= 18; harmonic++) {
      exhaust += weights[harmonic - 1] * Math.sin(cycle * harmonic + 0.08 * harmonic * harmonic);
    }
    let mechanical = 0;
    for (let partial = 0; partial < 10; partial++) mechanical += Math.sin(Math.PI * 2 * (193 + partial * 79) * time + partial * 1.7) / 10;
    // Integer-frequency modulation and partials preserve the loop boundary.
    const value = Math.tanh(exhaust * 0.72) * (1 + 0.025 * Math.sin(Math.PI * 2 * time)) + profile.grit * mechanical;
    samples[frame] = value; peak = Math.max(peak, Math.abs(value));
  }
  writeClip(`engine-${id}.wav`, samples, peak);
}
if (process.argv.includes('--engines-only')) {
  console.log(`Generated engine loops: ${Object.keys(profiles).join(', ')}.`);
  process.exit(0);
}
const horn = new Float64Array(frames); let hornPeak = 0;
for (let i = 0; i < frames; i++) {
  const phase = Math.PI * 2 * i / sampleRate;
  const edgeFrames = sampleRate * 0.05;
  const edge = i < edgeFrames ? i / edgeFrames : i >= frames - edgeFrames ? (frames - 1 - i) / edgeFrames : 1;
  const envelope = Math.max(0, Math.min(1, edge));
  const value = envelope * Math.tanh(0.85 * (Math.sin(phase * 360) + 0.55 * Math.sin(phase * 480) + 0.18 * Math.sin(phase * 720) + 0.12 * Math.sin(phase * 960)));
  horn[i] = value; hornPeak = Math.max(hornPeak, Math.abs(value));
}
writeClip('horn.wav', horn, hornPeak);
console.log(`Generated engine loops: ${Object.keys(profiles).join(', ')}.`);
console.log('Generated continuous dual-tone horn loop.');
