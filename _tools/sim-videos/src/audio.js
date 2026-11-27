// Beat detection for EDM / club tracks, plus a synthetic beat map for silent renders.
// Output (a "beatmap"):
//   duration, bpm, beats[] (seconds), beatStrength[] (0..1), barStart (index of the first downbeat)
//   intensity: Float32Array at 100 Hz (0..1, how loud/busy the music is)
//   drop:      Float32Array at 100 Hz (0 or 1, drop / chorus sections)

const { execFileSync } = require('child_process');

const SR = 22050;
const N_FFT = 1024;
const HOP = 256;
const TABLE_HZ = 100;
const SPEC_BANDS = 48;
// an STFT frame is stamped at its start, but an attack shows up in the flux once it is inside the window
const LATENCY = (N_FFT * 0.65) / SR;

function decode(file, start, duration) {
  const args = ['-v', 'error'];
  if (start) args.push('-ss', String(start));
  args.push('-i', file);
  if (duration) args.push('-t', String(duration));
  args.push('-ac', '1', '-ar', String(SR), '-f', 'f32le', 'pipe:1');
  const buf = execFileSync('ffmpeg', args, { maxBuffer: 1 << 30 });
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ar = re[i + j], ai = im[i + j];
        const br = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci;
        const bi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j] = ar + br; im[i + j] = ai + bi;
        re[i + j + len / 2] = ar - br; im[i + j + len / 2] = ai - bi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

function percentile(arr, p) {
  const s = Array.from(arr).sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))];
}

function analyze(file, { start = 0, duration = 0, bpm = 0, offset = null } = {}) {
  const x = decode(file, start, duration);
  const dur = x.length / SR;
  const nFrames = Math.max(1, Math.floor((x.length - N_FFT) / HOP));
  const fps = SR / HOP;
  const win = new Float64Array(N_FFT).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT));
  const re = new Float64Array(N_FFT), im = new Float64Array(N_FFT);
  const half = N_FFT / 2;
  let prev = new Float64Array(half);
  const flux = new Float64Array(nFrames), low = new Float64Array(nFrames), rms = new Float64Array(nFrames);
  const lowBins = Math.ceil(160 / (SR / N_FFT));
  // log-spaced spectrum bands (40 Hz .. 10 kHz) for audio-shaped visuals
  const NB = SPEC_BANDS, spec = new Float32Array(nFrames * NB);
  const edges = Array.from({ length: NB + 1 }, (_, i) => Math.max(1, Math.round((40 * Math.pow(10000 / 40, i / NB)) / (SR / N_FFT))));
  for (let f = 0; f < nFrames; f++) {
    const o = f * HOP;
    let e = 0;
    for (let i = 0; i < N_FFT; i++) { const v = x[o + i]; re[i] = v * win[i]; im[i] = 0; e += v * v; }
    rms[f] = Math.sqrt(e / N_FFT);
    fft(re, im);
    const cur = new Float64Array(half);
    let fl = 0, lo = 0;
    for (let k = 1; k < half; k++) {
      const m = Math.log1p(100 * Math.hypot(re[k], im[k]));
      cur[k] = m;
      const d = m - prev[k];
      if (d > 0) { fl += d; if (k <= lowBins) lo += d; }
    }
    flux[f] = fl; low[f] = lo; prev = cur;
    for (let b = 0; b < NB; b++) { let m = 0; const e1 = Math.max(edges[b] + 1, edges[b + 1]); for (let k = edges[b]; k < e1 && k < half; k++) m = Math.max(m, cur[k]); spec[f * NB + b] = m; }
  }
  // onset envelope: flux minus a local mean, half-wave rectified
  const env = new Float64Array(nFrames);
  const W = Math.round(fps * 0.25);
  for (let f = 0; f < nFrames; f++) {
    let s = 0, c = 0;
    for (let j = Math.max(0, f - W); j <= Math.min(nFrames - 1, f + W); j++) { s += flux[j]; c++; }
    env[f] = Math.max(0, flux[f] - s / c) + 0.5 * Math.max(0, low[f]);
  }

  // ---- tempo ----
  let period; // in frames
  if (bpm > 0) {
    period = (60 / bpm) * fps;
  } else {
    let best = -Infinity;
    const lo = Math.floor((60 / 190) * fps), hi = Math.ceil((60 / 70) * fps);
    const ac = new Float64Array(hi + 2);
    for (let L = lo - 1; L <= hi + 1; L++) {
      let s = 0;
      for (let f = 0; f + L < nFrames; f++) s += env[f] * env[f + L];
      ac[L] = s / (nFrames - L);
    }
    for (let L = lo; L <= hi; L++) {
      const b = (60 * fps) / L;
      const prior = Math.exp(-0.5 * Math.pow(Math.log2(b / 126) / 0.45, 2));
      const score = ac[L] * prior;
      if (ac[L] >= ac[L - 1] && ac[L] >= ac[L + 1] && score > best) {
        best = score;
        const d = ac[L - 1] - 2 * ac[L] + ac[L + 1];
        period = L + (d !== 0 ? (0.5 * (ac[L - 1] - ac[L + 1])) / d : 0);
      }
    }
    if (!period) period = (60 / 125) * fps;
  }
  // ---- phase + fine tempo: comb over a kick-weighted envelope (EDM kicks sit on the beat) ----
  const lowMax = percentile(low, 0.98) || 1, envMax = percentile(env, 0.98) || 1;
  const kenv = new Float64Array(nFrames);
  for (let f = 0; f < nFrames; f++) kenv[f] = low[f] / lowMax + 0.25 * env[f] / envMax;
  const atK = (fr) => { const i = Math.floor(fr), t = fr - i; return i < 0 || i + 1 >= nFrames ? 0 : kenv[i] * (1 - t) + kenv[i + 1] * t; };
  const comb = (per, ph) => { let s = 0; for (let fr = ph; fr < nFrames; fr += per) s += atK(fr) + 0.5 * atK(fr - 1) + 0.5 * atK(fr + 1); return s; };
  let phase = 0;
  if (offset !== null && offset !== undefined) {
    phase = offset * fps;
  } else {
    let best = -Infinity, bestPer = period;
    const span = bpm > 0 ? 0 : 0.012;
    for (let k = -12; k <= 12; k++) {
      const per = period * (1 + (span * k) / 12);
      for (let ph = 0; ph < per; ph += 0.5) { const s = comb(per, ph); if (s > best) { best = s; phase = ph; bestPer = per; } }
    }
    period = bestPer;
    for (let ph = phase - 0.5; ph <= phase + 0.5; ph += 0.1) { const s = comb(period, ph); if (s > best) { best = s; phase = ph; } }
  }
  const bpmOut = (60 * fps) / period;
  // grid beats, then snap each to a nearby strong onset (handles tiny tempo drift)
  const beats = [];
  const snapW = Math.round(0.035 * fps);
  for (let fr = phase; fr < nFrames; fr += period) {
    let bf = fr, bv = atK(fr);
    for (let j = -snapW; j <= snapW; j++) { const v = atK(fr + j); if (v > bv * 1.3) { bv = v; bf = fr + j; } }
    beats.push((fr + bf) / 2 / fps + LATENCY);
  }
  while (beats.length && beats[0] - 60 / bpmOut > 0) beats.unshift(beats[0] - 60 / bpmOut);

  // beat strength from low-band onset (kick)
  const lowP = percentile(low, 0.97) || 1;
  const beatStrength = beats.map((t) => {
    const f = Math.round(t * fps); let m = 0;
    for (let j = -2; j <= 2; j++) if (f + j >= 0 && f + j < nFrames) m = Math.max(m, low[f + j]);
    return Math.min(1, m / lowP);
  });
  // downbeat: the beat phase (mod 4) with the most kick energy
  const ph4 = [0, 0, 0, 0];
  beatStrength.forEach((s, i) => (ph4[i % 4] += s));
  const barStart = ph4.indexOf(Math.max(...ph4));

  // normalize each band to 0..1 (5th..98th percentile) so quiet and loud bands both move
  for (let b = 0; b < NB; b++) {
    const col = new Float32Array(nFrames); for (let f = 0; f < nFrames; f++) col[f] = spec[f * NB + b];
    const lo = percentile(col, 0.05), hi = percentile(col, 0.98);
    for (let f = 0; f < nFrames; f++) spec[f * NB + b] = Math.max(0, Math.min(1, (spec[f * NB + b] - lo) / (hi - lo + 1e-9)));
  }
  return finish({ duration: dur, bpm: bpmOut, beats, beatStrength, barStart, spec, specFps: fps }, rms, fps);
}

function finish(bm, rms, fps) {
  // intensity table at 100 Hz from smoothed loudness
  const n = Math.ceil(bm.duration * TABLE_HZ) + 1;
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) { const f = Math.min(rms.length - 1, Math.floor((i / TABLE_HZ) * fps)); raw[i] = rms[f] || 0; }
  const beat = 60 / bm.bpm;
  const sm = boxSmooth(raw, Math.round(beat * 2 * TABLE_HZ));
  const lo = percentile(sm, 0.05), hi = percentile(sm, 0.97) || 1;
  const intensity = sm.map((v) => Math.max(0, Math.min(1, (v - lo) / (hi - lo + 1e-9))));
  // drops: bars that are loud AND have a strong kick
  const drop = new Float32Array(n);
  const bar = beat * 4;
  const barEnergy = [];
  for (let t = bm.beats[bm.barStart] || 0; t < bm.duration; t += bar) {
    const a = Math.floor(t * TABLE_HZ), b = Math.min(n, Math.floor((t + bar) * TABLE_HZ));
    let s = 0; for (let i = a; i < b; i++) s += intensity[i];
    barEnergy.push({ t, e: s / Math.max(1, b - a) });
  }
  // a drop is a bar near the loudest level of the track (verses/intros sit well below it)
  const top = percentile(barEnergy.map((b) => b.e), 0.95) || 1e-9;
  for (const b of barEnergy) {
    if (b.e > 0.82 * top) {
      for (let i = Math.floor(b.t * TABLE_HZ); i < Math.min(n, Math.floor((b.t + bar) * TABLE_HZ)); i++) drop[i] = 1;
    }
  }
  return { ...bm, intensity, drop };
}

function boxSmooth(a, w) {
  const out = new Float32Array(a.length);
  let s = 0; const q = [];
  for (let i = 0; i < a.length; i++) {
    s += a[i]; q.push(a[i]);
    if (q.length > w) s -= q.shift();
    out[i] = s / q.length;
  }
  // center the window
  const shift = Math.floor(w / 2);
  return out.map((_, i) => out[Math.min(a.length - 1, i + shift)]);
}

// Silent render: a steady grid plus a typical EDM structure (intro, build, drop, break, build, drop).
// dropsSpec: "16-32,44-60" (seconds) to match the song you will add in TikTok.
function synthetic({ bpm = 128, offset = 0, duration = 65, dropsSpec = '' }) {
  const beat = 60 / bpm;
  const beats = [];
  for (let t = offset; t < duration; t += beat) beats.push(t);
  let drops;
  if (dropsSpec) {
    drops = dropsSpec.split(',').map((s) => s.split('-').map(Number));
  } else {
    const bar = beat * 4;
    const q = (x) => offset + Math.round((x * duration) / bar) * bar;
    drops = [[q(0.22), q(0.47)], [q(0.62), q(0.93)]];
  }
  const n = Math.ceil(duration * TABLE_HZ) + 1;
  const intensity = new Float32Array(n), drop = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / TABLE_HZ;
    let v = 0.3 + 0.1 * Math.min(1, t / 8);
    for (const [a, b] of drops) {
      if (t >= a && t < b) { v = 1; drop[i] = 1; }
      else if (t < a && t > a - beat * 16) v = Math.max(v, 0.35 + 0.5 * (1 - (a - t) / (beat * 16))); // build
    }
    intensity[i] = v;
  }
  const beatStrength = beats.map((t) => (drop[Math.min(n - 1, Math.round(t * TABLE_HZ))] ? 1 : 0.55));
  return { duration, bpm, beats, beatStrength, barStart: 0, intensity, drop };
}

function sampler(table) {
  return (t) => {
    const x = t * TABLE_HZ;
    const i = Math.max(0, Math.min(table.length - 2, Math.floor(x)));
    const f = Math.max(0, Math.min(1, x - i));
    return table[i] * (1 - f) + table[i + 1] * f;
  };
}

// spectrum lookup: band value (0..1) at time t; synthetic maps fall back to a beat-driven pseudo-spectrum
function spectrum(bm) {
  if (bm.spec && bm.spec.length) {
    const nf = bm.spec.length / SPEC_BANDS;
    return (t, b) => { const f = Math.max(0, Math.min(nf - 1, Math.round(t * bm.specFps))); return bm.spec[f * SPEC_BANDS + Math.max(0, Math.min(SPEC_BANDS - 1, b))]; };
  }
  const I = sampler(bm.intensity);
  return (t, b) => { const x = Math.sin(t * 37.1 + b * 1.7) * Math.sin(t * 13.3 + b * 0.53); return Math.max(0, Math.min(1, I(t) * (0.55 + 0.45 * x) * (1 - b / SPEC_BANDS * 0.5))); };
}

module.exports = { analyze, synthetic, sampler, spectrum, TABLE_HZ, SPEC_BANDS };
