#!/usr/bin/env node
// Synthesizes a royalty-free 128 BPM EDM test track (intro, build, drop, break, build, drop).
// Used to test beat sync without needing a licensed song.  node demo-track.js out/demo-128.wav

const fs = require('fs');
const path = require('path');

const SR = 44100, BPM = 128, BEAT = 60 / BPM, BAR = BEAT * 4, BARS = 35;
const LEN = Math.ceil(BARS * BAR * SR);
const L = new Float32Array(LEN), R = new Float32Array(LEN);
let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

// sections by bar
const sec = (b) => (b < 8 ? 'intro' : b < 12 ? 'build' : b < 20 ? 'drop' : b < 24 ? 'break' : b < 26 ? 'build2' : b < 33 ? 'drop' : 'outro');

function add(buf, i, v) { if (i >= 0 && i < LEN) buf[i] += v; }
function kick(t0, g = 1) {
  const n = Math.floor(0.35 * SR), s = Math.floor(t0 * SR); let ph = 0;
  for (let i = 0; i < n; i++) { const t = i / SR; const f = 45 + 110 * Math.exp(-t * 28); ph += (2 * Math.PI * f) / SR; const v = Math.sin(ph) * Math.exp(-t * 7) * 0.9 * g; add(L, s + i, v); add(R, s + i, v); }
}
function hat(t0, g = 0.12, open = false) {
  const n = Math.floor((open ? 0.18 : 0.05) * SR), s = Math.floor(t0 * SR); let prev = 0;
  for (let i = 0; i < n; i++) { const w = rnd(); const hp = w - prev; prev = w; const v = hp * Math.exp((-i / SR) * (open ? 18 : 70)) * g; add(L, s + i, v * 0.8); add(R, s + i, v); }
}
function clap(t0, g = 0.35) {
  const n = Math.floor(0.2 * SR), s = Math.floor(t0 * SR);
  for (let i = 0; i < n; i++) { const t = i / SR; const env = Math.exp(-t * 22) + 0.5 * Math.exp(-((t - 0.012) ** 2) / 0.00001); const v = rnd() * env * g; add(L, s + i, v); add(R, s + i, v * 0.9); }
}
const NOTES = [57, 53, 60, 55]; // A F C G (vi IV I V in C)
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
function saw(f, t) { return 2 * ((f * t) % 1) - 1; }
function bassNote(t0, dur, midi, g = 0.32) {
  const n = Math.floor(dur * SR), s = Math.floor(t0 * SR); let lp = 0;
  for (let i = 0; i < n; i++) { const t = i / SR; const raw = saw(hz(midi - 24), t) * 0.6 + Math.sin(2 * Math.PI * hz(midi - 24) * t); lp += 0.08 * (raw - lp); const env = Math.min(1, t * 200) * Math.exp(-t * 4); add(L, s + i, lp * env * g); add(R, s + i, lp * env * g); }
}
function chord(t0, dur, root, g = 0.06, bright = 1) {
  const n = Math.floor(dur * SR), s = Math.floor(t0 * SR); const iv = [0, 3, 7, 12, 15]; const lp = [0, 0];
  for (let i = 0; i < n; i++) {
    const t = i / SR; let a = 0, b = 0;
    iv.forEach((d, k) => { const f = hz(root + d); a += saw(f * 1.003, t + k * 0.01); b += saw(f * 0.997, t + k * 0.013); });
    const env = Math.min(1, t * 30) * Math.min(1, (dur - t) * 12);
    const c = 0.04 + 0.25 * bright; lp[0] += c * (a - lp[0]); lp[1] += c * (b - lp[1]);
    add(L, s + i, lp[0] * env * g); add(R, s + i, lp[1] * env * g);
  }
}

for (let bar = 0; bar < BARS; bar++) {
  const t = bar * BAR, s = sec(bar), root = NOTES[Math.floor(bar / 2) % 4];
  for (let q = 0; q < 4; q++) {
    const bt = t + q * BEAT;
    if (s === 'intro' || s === 'drop' || s === 'outro') kick(bt, s === 'drop' ? 1 : 0.8);
    if (s !== 'break') hat(bt + BEAT / 2, s === 'drop' ? 0.16 : 0.1, s === 'drop');
    if (s === 'drop') { hat(bt + BEAT / 4, 0.06); hat(bt + (3 * BEAT) / 4, 0.06); if (q % 2) clap(bt); bassNote(bt + BEAT / 2, BEAT / 2, root); }
    if (s === 'intro' && bar >= 4 && q % 2) clap(bt, 0.2);
  }
  if (s === 'build' || s === 'build2') { // snare roll speeding up + riser
    const local = s === 'build' ? bar - 8 : bar - 24, total = s === 'build' ? 4 : 2;
    const div = local < total / 2 ? 4 : 8;
    for (let i = 0; i < div; i++) clap(t + (i * BAR) / div, 0.12 + 0.25 * ((local * div + i) / (total * div)));
  }
  if (s === 'drop') chord(t, BAR, root + 12, 0.05, 1);
  if (s === 'break' || s === 'intro') chord(t, BAR, root + 12, s === 'break' ? 0.07 : 0.035, 0.15);
  if (s === 'build' || s === 'build2') chord(t, BAR, root + 12, 0.05, 0.1 + 0.6 * ((bar % 4) / 4));
}
// normalize + soft clip
let mx = 0; for (let i = 0; i < LEN; i++) mx = Math.max(mx, Math.abs(L[i]), Math.abs(R[i]));
const out = Buffer.alloc(44 + LEN * 4);
out.write('RIFF', 0); out.writeUInt32LE(36 + LEN * 4, 4); out.write('WAVE', 8); out.write('fmt ', 12);
out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22); out.writeUInt32LE(SR, 24);
out.writeUInt32LE(SR * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(LEN * 4, 40);
for (let i = 0; i < LEN; i++) {
  out.writeInt16LE(Math.round(Math.tanh((L[i] / mx) * 1.4) * 0.9 * 32767), 44 + i * 4);
  out.writeInt16LE(Math.round(Math.tanh((R[i] / mx) * 1.4) * 0.9 * 32767), 46 + i * 4);
}
const file = process.argv[2] || 'out/demo-128.wav';
fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
fs.writeFileSync(file, out);
console.log(`Wrote ${file} (${(LEN / SR).toFixed(1)}s, ${BPM} BPM; drops at bars 12 and 26 = ${(12 * BAR).toFixed(1)}s and ${(26 * BAR).toFixed(1)}s)`);
