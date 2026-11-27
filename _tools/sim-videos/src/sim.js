// Deterministic, beat-locked simulation.
// Balls travel in straight lines between wall hits, and every hit is scheduled to land
// exactly on a beat / 8th / 16th note of the track. The whole video is planned up front,
// so any frame can be rendered independently (parallel workers).

const { sampler } = require('./audio');
const { TAU } = require('./shapes');

function rng(seed) {
  let a = seed >>> 0;
  const f = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.range = (a, b) => a + (b - a) * f();
  f.pick = (arr) => arr[Math.floor(f() * arr.length)];
  f.gauss = () => { let u = 0, v = 0; while (!u) u = f(); while (!v) v = f(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v); };
  return f;
}

class Heap {
  constructor() { this.a = []; }
  push(t, id) { const a = this.a; a.push([t, id]); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() { const a = this.a; const top = a[0]; const last = a.pop(); if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top; }
  get size() { return this.a.length; }
}

function lowerBound(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < x) lo = m + 1; else hi = m; } return lo; }

function buildWorld(cfg, bm, shape) {
  const R = rng(cfg.seed * 7919 + 17);
  const I = sampler(bm.intensity), D = sampler(bm.drop);
  const N = cfg.rings, g = cfg.ringRatio, fill = cfg.ringFill;
  const dur = cfg.duration;
  const tEnd = dur - cfg.endcardDur - cfg.finaleHold; // last ring breaks here

  // ---- rings ----
  const radius = new Float64Array(N), thick = new Float64Array(N), phase = new Float64Array(N), mul = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    radius[k] = Math.pow(g, k);
    thick[k] = radius[k] * (g - 1) * fill;
    switch (cfg.rotation) {
      case 'alternate': mul[k] = k % 2 ? -1 : 1; break;
      case 'spiral': mul[k] = 1 + k * 0.02; break;
      case 'wave': mul[k] = 0.25 + Math.sin(k * 0.22); break;
      case 'still': mul[k] = 0; break;
      default: mul[k] = 1;
    }
    phase[k] = cfg.twist * k + (cfg.rotation === 'random' ? R() * TAU : 0);
  }
  // integrated spin so rotation speeds up smoothly with the music
  const SPIN_DT = 0.005, nSpin = Math.ceil(dur / SPIN_DT) + 2, spin = new Float64Array(nSpin);
  for (let i = 1; i < nSpin; i++) { const t = i * SPIN_DT; spin[i] = spin[i - 1] + cfg.spin * (0.3 + 1.0 * I(t) + 0.4 * D(t)) * SPIN_DT; }
  const spinAt = (t) => { const x = Math.max(0, t / SPIN_DT), i = Math.min(nSpin - 2, Math.floor(x)), f = Math.min(1, x - i); return spin[i] * (1 - f) + spin[i + 1] * f; };
  const theta = (k, t) => phase[k] + mul[k] * spinAt(t);

  // ---- music grid (16th notes) ----
  const gridT = [], gridL = [];
  const beats = bm.beats;
  for (let i = 0; i < beats.length; i++) {
    const b0 = beats[i], b1 = i + 1 < beats.length ? beats[i + 1] : b0 + 60 / bm.bpm;
    for (let j = 0; j < 4; j++) { gridT.push(b0 + ((b1 - b0) * j) / 4); gridL.push(j === 0 ? 1 : j === 2 ? 2 : 4); }
  }
  const beatStrength = bm.beatStrength;
  const kick = (t) => { const i = lowerBound(beats, t + 1e-9) - 1; if (i < 0) return 0; return (0.4 + 0.6 * (beatStrength[i] || 0)) * Math.exp(-(t - beats[i]) / 0.13); };

  // drop starts (for flashes / palette flips)
  const dropStarts = [];
  for (let i = 1; i < bm.drop.length; i++) if (bm.drop[i] > 0.5 && bm.drop[i - 1] <= 0.5) dropStarts.push(i / 100);

  // ---- break schedule: more breaks when the music is louder ----
  const tStart = Math.min(1.2, tEnd * 0.05);
  const steps = 4000, cdf = new Float64Array(steps + 1);
  for (let i = 1; i <= steps; i++) {
    const t = tStart + ((tEnd - tStart) * i) / steps;
    const w = 0.12 + Math.pow(I(t), 2) * 1.4 + D(t) * 1.2 + 1.3 * Math.exp(-(t - tStart) / 3); // early hook: first rings go fast
    cdf[i] = cdf[i - 1] + w;
  }
  const targetBreak = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    const want = (cdf[steps] * (k + 1)) / N;
    let i = 0; while (i < steps && cdf[i] < want) i++;
    targetBreak[k] = tStart + ((tEnd - tStart) * i) / steps;
  }
  targetBreak[N - 1] = tEnd;

  // ---- geometry ----
  const wallR = (k, phiLocal, rb) => radius[k] * shape.r(phiLocal) - thick[k] / 2 - rb;
  function raycast(k, t, px, py, dx, dy, rb) {
    const th = theta(k, t);
    if (shape.name === 'circle') {
      const Rw = radius[k] - thick[k] / 2 - rb;
      const b = px * dx + py * dy, c = px * px + py * py - Rw * Rw;
      return Math.max(0, -b + Math.sqrt(Math.max(0, b * b - c)));
    }
    const G = (s) => { const qx = px + dx * s, qy = py + dy * s; return Math.hypot(qx, qy) - wallR(k, Math.atan2(qy, qx) - th, rb); };
    const step = radius[k] * 0.035;
    let a = step * 0.25;
    if (G(a) >= 0) return a;
    let b = a;
    for (let n = 0; n < 200; n++) { b = a + step; if (G(b) >= 0) break; a = b; }
    for (let n = 0; n < 16; n++) { const m = (a + b) / 2; if (G(m) >= 0) b = m; else a = m; }
    return (a + b) / 2;
  }
  function inwardNormal(k, t, x, y, rb) {
    const th = theta(k, t), phi = Math.atan2(y, x), e = 0.01;
    const r1 = wallR(k, phi - e - th, rb), r2 = wallR(k, phi + e - th, rb);
    const tx = r2 * Math.cos(phi + e) - r1 * Math.cos(phi - e), ty = r2 * Math.sin(phi + e) - r1 * Math.sin(phi - e);
    let nx = -ty, ny = tx; const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
    if (nx * -x + ny * -y < 0) { nx = -nx; ny = -ny; }
    return [nx, ny];
  }
  const inGap = (k, t, x, y, margin) => {
    if (!cfg.gap) return false;
    let u = (Math.atan2(y, x) - theta(k, t)) % TAU; if (u < 0) u += TAU;
    return u > TAU - margin || u < cfg.gap + margin;
  };

  // ---- state ----
  const breakT = new Float64Array(N).fill(Infinity);
  let inner = 0;
  const balls = []; // {segs: Float64Array-ish arrays, born, colorK, hero}
  const hits = { t: [], x: [], y: [], k: [] };
  const parts = { t: [], x: [], y: [], vx: [], vy: [], life: [], k: [], white: [] };
  const births = [];
  let finaleT = Infinity;
  const heap = new Heap();
  const ballPx = (hero) => (hero ? cfg.heroPx : cfg.ballPx);
  const screenR = (k) => cfg.screenR0 + (cfg.screenR1 - cfg.screenR0) * Math.min(1, k / N);
  const rbWorld = (hero, k) => ballPx(hero) * radius[Math.min(k, N - 1)] / screenR(k);
  const desired = (t) => radius[Math.min(inner, N - 1)] * cfg.speed * (0.8 + 2.0 * I(t) + 0.6 * D(t));

  function addSeg(b, t0, x0, y0, t1, x1, y1, ring, escape) {
    const s = b.segs; s.push(t0, x0, y0, t1, x1, y1); b.ring = ring; b.escape = !!escape;
    b.dx = x1 - x0; b.dy = y1 - y0; const l = Math.hypot(b.dx, b.dy) || 1; b.dx /= l; b.dy /= l;
    heap.push(t1, b.id);
  }

  function plan(b, t, x, y, dx, dy, k) {
    const lvlMax = b.hero ? (D(t) > 0.5 ? 2 : 1) : (D(t) > 0.5 ? 4 : 2);
    const vd = desired(t) * (b.hero ? 1 : 1.15);
    const rb = rbWorld(b.hero, k);
    let gi = lowerBound(gridT, t + cfg.minDt);
    let bestT = -1, bestC = Infinity, bestL = 0, bdx = dx, bdy = dy;
    for (let attempt = 0; attempt < 8 && bestT < 0; attempt++) {
      for (let i = gi; i < gridT.length && gridT[i] <= t + cfg.maxDt; i++) {
        if (gridL[i] > lvlMax) continue;
        const ta = gridT[i];
        const L = raycast(k, ta, x, y, dx, dy, rb);
        const hx = x + dx * L, hy = y + dy * L;
        if (inGap(k, ta, hx, hy, 0.12)) continue;
        const s = L / (ta - t);
        const c = Math.abs(Math.log(s / vd)) + (gridL[i] === 1 ? 0 : 0.08);
        if (c < bestC) { bestC = c; bestT = ta; bestL = L; bdx = dx; bdy = dy; }
        if (s < vd * 0.45) break;
      }
      if (bestT < 0) { const a = 0.55 * (attempt % 2 ? -1 : 1) * Math.ceil((attempt + 1) / 2); const c = Math.cos(a), s = Math.sin(a); [dx, dy] = [bdx * c - bdy * s, bdx * s + bdy * c]; }
    }
    if (bestT < 0) { // past the end of the grid: just keep moving
      bestL = raycast(k, t + 0.5, x, y, dx, dy, rb); bestT = t + Math.max(cfg.minDt, bestL / vd); bdx = dx; bdy = dy;
    }
    addSeg(b, t, x, y, bestT, x + bdx * bestL, y + bdy * bestL, k, false);
  }

  function planEscape(b, t, x, y, k) {
    const gc = cfg.gap / 2;
    // behind schedule -> sprint: faster and allowed on 16th notes, so the ball always gets out in time
    let due = 0; while (due < N && targetBreak[due] <= t) due++;
    const behind = Math.max(0, due - k), sprint = behind > 1 || t > tEnd - 5;
    const vd = desired(t) * 1.1 * (1 + 0.35 * Math.min(behind, 8));
    let gi = lowerBound(gridT, t + (sprint ? 0.06 : cfg.minDt));
    let best = null, bestC = Infinity;
    for (let i = gi; i < gridT.length && gridT[i] <= t + cfg.maxDt * 1.5; i++) {
      if (gridL[i] > (sprint ? 4 : 2)) continue;
      const ta = gridT[i], a = gc + theta(k, ta), r = radius[k] * shape.r(gc);
      const px = r * Math.cos(a), py = r * Math.sin(a);
      const L = Math.hypot(px - x, py - y), s = L / (ta - t);
      const c = Math.abs(Math.log(s / vd));
      if (c < bestC) { bestC = c; best = [ta, px, py]; }
      if (s < vd * 0.45) break;
    }
    if (!best) { // past the last beat: still escape, just off-grid
      const ta = t + 0.25, a = gc + theta(k, ta), r = radius[k] * shape.r(gc);
      best = [ta, r * Math.cos(a), r * Math.sin(a)];
    }
    addSeg(b, t, x, y, best[0], best[1], best[2], k, true);
    return true;
  }

  function newBall(t, x, y, hero, colorK) {
    const b = { id: balls.length, segs: [], born: t, hero, colorK, done: false };
    balls.push(b); births.push(t);
    return b;
  }

  function shatter(k, t, extra) {
    const th = theta(k, t), n = Math.round((cfg.mode === 'swarm' ? 70 : 110) * (extra || 1));
    for (let i = 0; i < n; i++) {
      const a = R() * TAU, r = radius[k] * shape.r(a - th);
      const out = radius[k] * R.range(0.15, 1.1) * (extra ? 2.2 : 1), tan = radius[k] * R.gauss() * 0.25;
      parts.t.push(t); parts.x.push(r * Math.cos(a)); parts.y.push(r * Math.sin(a));
      parts.vx.push(Math.cos(a) * out - Math.sin(a) * tan); parts.vy.push(Math.sin(a) * out + Math.cos(a) * tan);
      parts.life.push(R.range(0.6, 1.5)); parts.k.push(k); parts.white.push(R() < 0.18 ? 1 : 0);
    }
  }
  function spark(t, x, y, k, n, speed) {
    for (let i = 0; i < n; i++) {
      const a = R() * TAU, v = speed * R.range(0.3, 1);
      parts.t.push(t); parts.x.push(x); parts.y.push(y); parts.vx.push(Math.cos(a) * v); parts.vy.push(Math.sin(a) * v);
      parts.life.push(R.range(0.3, 0.8)); parts.k.push(k); parts.white.push(1);
    }
  }

  function breakRing(t, x, y, b) {
    const k = inner;
    breakT[k] = t; inner++;
    shatter(k, t, inner === N ? 3 : 0);
    if (inner === N) { finale(t); return; }
    if (cfg.mode === 'swarm') {
      const prog = inner / N;
      // steady growth, plus the swarm multiplies on every ring broken during a drop
      const steady = Math.round(1 + (cfg.maxBalls - 1) * Math.pow(prog, cfg.growth));
      const boom = D(t) > 0.5 ? Math.min(Math.round(balls.length * cfg.dropMultiplier), Math.round(cfg.maxBalls * Math.min(1, 0.1 + prog))) : 0; // save some growth for the last drop
      const want = Math.min(cfg.maxBalls, Math.max(balls.length + 1, steady, boom));
      const add = want - balls.length;
      spark(t, x, y, k, Math.min(40, 6 + add), radius[inner] * 1.2);
      const base = Math.atan2(-y, -x);
      for (let i = 0; i < add; i++) {
        const nb = newBall(t, x, y, false, k);
        const a = base + R.range(-1.25, 1.25);
        plan(nb, t, x, y, Math.cos(a), Math.sin(a), inner);
      }
    }
  }

  function finale(t) {
    finaleT = t;
    for (const b of balls) {
      if (b.done) continue;
      const s = b.segs, n = s.length - 6;
      const t0 = s[n], t1 = s[n + 3];
      const u = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 1;
      const x = s[n + 1] + (s[n + 4] - s[n + 1]) * u, y = s[n + 2] + (s[n + 5] - s[n + 2]) * u;
      s[n + 3] = t; s[n + 4] = x; s[n + 5] = y;
      const a = Math.atan2(y, x) + R.gauss() * 0.5, dist = radius[N - 1] * R.range(2.5, 4.5);
      s.push(t, x, y, t + R.range(1.4, 2.6), x + Math.cos(a) * dist, y + Math.sin(a) * dist);
      b.done = true;
    }
  }

  // ---- run ----
  const hero = newBall(0, 0, 0, true, 0);
  { const a = R() * TAU; plan(hero, 0, 0, 0, Math.cos(a), Math.sin(a), 0); }

  while (heap.size && finaleT === Infinity) {
    const [t, id] = heap.pop();
    if (t > dur + 2) break;
    const b = balls[id];
    if (b.done) continue;
    const s = b.segs, n = s.length - 6;
    const x = s[n + 4], y = s[n + 5];
    if (b.ring < inner) { // the wall it was heading to is gone: keep flying straight
      plan(b, t, x, y, b.dx, b.dy, inner);
      continue;
    }
    hits.t.push(t); hits.x.push(x); hits.y.push(y); hits.k.push(b.ring);
    if (b.escape) { // passed through the gap
      breakRing(t, x, y, b);
      if (finaleT !== Infinity) break;
      if (t >= targetBreak[inner] - 0.15 && planEscape(b, t, x, y, inner)) continue; // chain through the next gap
      const r = radius[inner] * R.range(0, 0.45), a = R() * TAU;
      let dx = r * Math.cos(a) - x, dy = r * Math.sin(a) - y; const l = Math.hypot(dx, dy); dx /= l; dy /= l;
      plan(b, t, x, y, dx, dy, inner);
      continue;
    }
    const due = t >= targetBreak[inner] || t > tEnd + 0.5;
    if (due && cfg.mode === 'swarm') {
      breakRing(t, x, y, b);
      if (finaleT !== Infinity) break;
      const a = Math.atan2(-y, -x) + R.range(-1, 1);
      plan(b, t, x, y, Math.cos(a), Math.sin(a), inner);
      continue;
    }
    if (due && cfg.mode === 'escape' && b.hero && planEscape(b, t, x, y, inner)) continue;
    // normal bounce
    const [nx, ny] = inwardNormal(b.ring, t, x, y, rbWorld(b.hero, inner));
    let dx = b.dx, dy = b.dy;
    const dot = dx * nx + dy * ny;
    dx -= 2 * dot * nx; dy -= 2 * dot * ny;
    const j = R.gauss() * cfg.jitter, c = Math.cos(j), sn = Math.sin(j);
    [dx, dy] = [dx * c - dy * sn, dx * sn + dy * c];
    if (dx * nx + dy * ny < 0.25) { const a = Math.atan2(ny, nx) + R.range(-1.1, 1.1); dx = Math.cos(a); dy = Math.sin(a); }
    plan(b, t, x, y, dx, dy, inner);
  }
  if (finaleT === Infinity) finaleT = tEnd;

  // ---- queries used by the renderer ----
  const breaks = Array.from(breakT).filter(Number.isFinite);
  const innerAt = (t) => lowerBound(breaks, t + 1e-9);
  const ballsAt = (t) => lowerBound(births, t + 1e-9);
  const zoomRaw = (t) => { const k = Math.min(innerAt(t), N - 1); return screenR(k) / radius[k]; };
  const zoomAt = (t) => { let s = 0; for (let i = 0; i < 10; i++) s += Math.log(zoomRaw(t - i * 0.06)); let z = Math.exp(s / 10); if (t > finaleT) z *= 1 - 0.35 * Math.min(1, (t - finaleT) / 1.6); return z; };
  const ballPos = (b, t) => {
    if (t < b.born) return null;
    const s = b.segs, n = s.length / 6;
    if (!n || s[(n - 1) * 6 + 3] < t) return null;
    let lo = 0, hi = n - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (s[m * 6 + 3] < t) lo = m + 1; else hi = m; }
    const i = lo * 6;
    const u = s[i + 3] > s[i] ? Math.max(0, (t - s[i]) / (s[i + 3] - s[i])) : 1;
    return [s[i + 1] + (s[i + 4] - s[i + 1]) * u, s[i + 2] + (s[i + 5] - s[i + 2]) * u];
  };
  const posAtStateless = ballPos;
  const camAt = (t) => {
    if (cfg.mode !== 'escape') return [0, 0];
    let sx = 0, sy = 0, n = 0;
    for (let i = 0; i < 12; i++) { const p = posAtStateless(balls[0], Math.max(0, Math.min(t, finaleT + 0.4) - i * 0.04)); if (p) { sx += p[0]; sy += p[1]; n++; } }
    return n ? [(sx / n) * cfg.follow, (sy / n) * cfg.follow] : [0, 0];
  };

  return {
    cfg, bm, shape, N, radius, thick, theta, breakT, hits, parts, balls, births,
    finaleT, dropStarts, I, D, kick, innerAt, ballsAt, zoomAt, camAt, ballPos, posAtStateless,
    stats: { balls: balls.length, hits: hits.t.length, particles: parts.t.length, ringsBroken: breaks.length },
  };
}

module.exports = { buildWorld, rng, lowerBound };
