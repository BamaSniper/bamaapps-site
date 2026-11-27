// "Ring eraser": a ball bounces inside a glowing center circle on the beat. Every hit fires a jagged,
// spectrum-shaped blast outward that eats through hundreds of thin concentric rings. A big counter in
// the circle counts the rings left. Ends with a final shockwave and a radial audio visualizer.
//
// Everything is planned up front as pure functions of time, so frames render in parallel.

const { sampler, spectrum, SPEC_BANDS } = require('./audio');
const { rng, lowerBound } = require('./sim');

const TAU = Math.PI * 2;

function buildEraser(cfg, bm) {
  const R = rng(cfg.seed * 104729 + 3);
  const I = sampler(bm.intensity), D = sampler(bm.drop), SP = spectrum(bm);
  const N = cfg.rings, dur = cfg.duration;
  const Rc = cfg.coreR, R0 = cfg.coreR + cfg.firstGap, R1 = cfg.outerR;
  const radius = new Float32Array(N);
  const spacing = cfg.ringSpacing;
  for (let i = 0; i < N; i++) radius[i] = R0 + spacing * i;
  const tEnd = dur - cfg.finaleHold;

  // music grid
  const beats = bm.beats, gridT = [], gridL = [];
  for (let i = 0; i < beats.length; i++) {
    const b0 = beats[i], b1 = i + 1 < beats.length ? beats[i + 1] : b0 + 60 / bm.bpm;
    for (let j = 0; j < 4; j++) { gridT.push(b0 + ((b1 - b0) * j) / 4); gridL.push(j === 0 ? 1 : j === 2 ? 2 : 4); }
  }
  const kick = (t) => { const i = lowerBound(beats, t + 1e-9) - 1; if (i < 0) return 0; return (0.4 + 0.6 * (bm.beatStrength[i] || 0)) * Math.exp(-(t - beats[i]) / 0.13); };
  const dropStarts = [];
  for (let i = 1; i < bm.drop.length; i++) if (bm.drop[i] > 0.5 && bm.drop[i - 1] <= 0.5) dropStarts.push(i / 100);

  // ---- ball: straight chords inside the core circle, every wall hit on the grid ----
  const rb = cfg.heroPx, Rw = Rc - cfg.coreLine / 2 - rb;
  const segs = []; // t0,x0,y0,t1,x1,y1
  const hits = []; // {t, a}
  let t = 0.25, x = 0, y = 0, dx, dy;
  { const a = R() * TAU; dx = Math.cos(a); dy = Math.sin(a); }
  while (t < tEnd) {
    const lvlMax = D(t) > 0.5 ? 4 : 2;
    const vd = Rw * cfg.speed * (2.4 + 3.5 * I(t) + 2.5 * D(t));
    const b = x * dx + y * dy, c = x * x + y * y - Rw * Rw;
    const L = -b + Math.sqrt(Math.max(0, b * b - c));
    let best = -1, bc = Infinity;
    for (let i = lowerBound(gridT, t + 0.09); i < gridT.length && gridT[i] <= t + 2; i++) {
      if (gridL[i] > lvlMax) continue;
      const s = L / (gridT[i] - t), cost = Math.abs(Math.log(s / vd)) + (gridL[i] === 1 ? 0 : 0.1);
      if (cost < bc) { bc = cost; best = gridT[i]; }
      if (s < vd * 0.4) break;
    }
    if (best < 0) best = t + L / vd;
    if (best > tEnd) break;
    let hx = x + dx * L, hy = y + dy * L;
    { const hl = Math.hypot(hx, hy) || 1; hx *= Rw / hl; hy *= Rw / hl; } // keep exactly on the wall
    segs.push(t, x, y, best, hx, hy);
    hits.push({ t: best, a: Math.atan2(hy, hx) });
    // reflect + a little randomness so it never settles into a loop
    const nx = -hx / Rw, ny = -hy / Rw, d = dx * nx + dy * ny;
    dx -= 2 * d * nx; dy -= 2 * d * ny;
    const j = R.gauss() * cfg.jitter, cj = Math.cos(j), sj = Math.sin(j);
    [dx, dy] = [dx * cj - dy * sj, dx * sj + dy * cj];
    if (dx * nx + dy * ny < 0.3) { const a = Math.atan2(ny, nx) + R.range(-0.9, 0.9); dx = Math.cos(a); dy = Math.sin(a); }
    { const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl; }
    t = best; x = hx; y = hy;
  }
  // finale: the ball breaks out
  { const a = Math.atan2(y, x) + R.gauss() * 0.3; segs.push(tEnd, x, y, tEnd + 1.2, x + Math.cos(a) * 1600, y + Math.sin(a) * 1600); }

  // ---- countdown: every hit fires a beam and removes rings from the OUTSIDE in ----
  // Bigger bites when the music is louder. With hundreds of rings most start off-screen, so the
  // visible field only starts shrinking toward the core late in the video (the payoff).
  const weight = hits.map((h) => 0.25 + I(h.t) + 0.9 * D(h.t));
  const wsum = weight.reduce((x, y) => x + y, 0) || 1;
  const preN = Math.round(N * cfg.preFinale);
  const removeT = []; // time each ring disappears, outermost first
  let acc = 0, removed = 0;
  hits.forEach((h, i) => {
    acc += weight[i];
    const upto = Math.round((acc / wsum) * preN);
    for (; removed < upto; removed++) removeT.push(h.t);
  });
  // final shockwave clears the rest, inside-out wave
  const death = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    const ring = N - 1 - k; // k-th removed is the k-th from the outside
    death[ring] = k < removeT.length ? removeT[k] : tEnd + (radius[ring] - Rc) / (cfg.blastSpeed * 0.8);
  }
  const deathTimes = Array.from(death).sort((x, y) => x - y);
  const blasts = hits.map((h) => ({ t: h.t, a: h.a, seed: R() * 1000 }));
  const hitT = hits.map((h) => h.t);

  const ballPos = (tt) => {
    const n = segs.length / 6; if (!n || tt < segs[0]) return [0, 0];
    let lo = 0, hi = n - 1;
    while (lo < hi) { const mm = (lo + hi) >> 1; if (segs[mm * 6 + 3] < tt) lo = mm + 1; else hi = mm; }
    const i = lo * 6; if (segs[i + 3] < tt) return null;
    const u = segs[i + 3] > segs[i] ? Math.max(0, (tt - segs[i]) / (segs[i + 3] - segs[i])) : 1;
    return [segs[i + 1] + (segs[i + 4] - segs[i + 1]) * u, segs[i + 2] + (segs[i + 5] - segs[i + 2]) * u];
  };

  return {
    cfg, bm, N, radius, spacing, Rc, death, blasts, hitT, hits, deathTimes,
    finaleT: tEnd, dropStarts, I, D, SP, kick, ballPos,
    aliveAt: (tt) => N - lowerBound(deathTimes, tt + 1e-9),
    stats: { hits: hits.length, rings: N, removedBeforeFinale: removeT.length },
  };
}

// ---------------- drawing ----------------
function drawEraser(r, t) {
  const { ctx, W, H, S, cfg } = r;
  const w = r.w;
  const m = r.dropMix(t);
  const pal = r.palA, light = pal.light && m < 0.5;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(r.bgA, 0, 0);
  if (m > 0) { ctx.globalAlpha = m; ctx.drawImage(r.bgB, 0, 0); ctx.globalAlpha = 1; }
  const kick = w.kick(t), I = w.I(t);
  const sh = cfg.shake * kick * w.D(t) * S;
  const cx = W / 2 + Math.sin(t * 91.7) * sh, cy = r.cy + Math.cos(t * 77.3) * sh;
  const z = S * (1 + cfg.punch * kick * (0.4 + I));

  // rings (whole circles; removed from the outside in)
  const maxR = Math.hypot(W, H) * 0.56;
  ctx.lineWidth = Math.max(1, w.spacing * cfg.ringFill * z);
  for (let i = 0; i < w.N; i++) {
    const rr = w.radius[i] * z;
    if (rr > maxR) break;
    const d = w.death[i];
    if (d + 0.18 < t) continue;
    let col = r.ringColor(i, t, m), alpha = 1;
    if (d <= t) { const u = (t - d) / 0.18; alpha = 1 - u; col = [col[0] + (255 - col[0]) * 0.8, col[1] + (255 - col[1]) * 0.8, col[2] + (255 - col[2]) * 0.8]; }
    ctx.strokeStyle = `rgba(${col[0] | 0},${col[1] | 0},${col[2] | 0},${alpha})`;
    ctx.beginPath(); ctx.arc(cx, cy, rr, 0, TAU); ctx.stroke();
  }

  // beams: a jagged, spectrum-shaped wedge shoots out from each hit and cuts through the rings
  const life = cfg.beamLife;
  const bg = light ? pal.bg[1] : '#050507';
  const k0 = lowerBound(w.hitT, t - life);
  for (let k = k0; k < w.blasts.length && w.blasts[k].t <= t; k++) {
    const bl = w.blasts[k], age = t - bl.t, u = age / life;
    const reach = Math.min(maxR, (w.Rc + cfg.blastSpeed * age)) * z;
    const shrink = u < 0.6 ? 1 : 1 - (u - 0.6) / 0.4; // closes up at the end of its life
    const steps = 46, left = [], right = [];
    for (let j = 0; j <= steps; j++) {
      const rr = w.Rc * z * 0.9 + (reach - w.Rc * z * 0.9) * (j / steps);
      const band = Math.floor((j / steps) * SPEC_BANDS * cfg.bandSpan) % SPEC_BANDS;
      const sv = w.SP(bl.t, band);
      const jag = 0.35 + 0.65 * Math.abs(Math.sin(bl.seed + j * 2.39996));
      const px = (cfg.beamBase + cfg.beamGrow * (j / steps)) * (0.3 + sv) * jag * shrink * S; // half-width in px
      const hw = Math.min(1.2, px / Math.max(rr, 1));
      left.push([cx + Math.cos(bl.a - hw) * rr, cy + Math.sin(bl.a - hw) * rr]);
      right.push([cx + Math.cos(bl.a + hw) * rr, cy + Math.sin(bl.a + hw) * rr]);
    }
    ctx.fillStyle = bg;
    ctx.beginPath(); ctx.moveTo(cx, cy);
    for (const p of left) ctx.lineTo(p[0], p[1]);
    for (let j = right.length - 1; j >= 0; j--) ctx.lineTo(right[j][0], right[j][1]);
    ctx.closePath(); ctx.fill();
  }
  // final shockwave ring
  if (t > w.finaleT) {
    const u = (t - w.finaleT) / ((maxR / z - w.Rc) / (cfg.blastSpeed * 0.8));
    if (u < 1.2) {
      ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
      ctx.strokeStyle = `rgba(255,255,255,${0.8 * Math.max(0, 1 - u)})`; ctx.lineWidth = 26 * S;
      ctx.beginPath(); ctx.arc(cx, cy, (w.Rc + (maxR / z - w.Rc) * u) * z, 0, TAU); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  // core circle
  const lastHit = w.hitT[Math.max(0, lowerBound(w.hitT, t + 1e-9) - 1)] ?? -9;
  const hitPulse = Math.exp(-(t - lastHit) / 0.12);
  const coreCol = r.ringColor(Math.floor(((lowerBound(w.hitT, t + 1e-9) * 7) % w.N)), t, m);
  const Rc = w.Rc * z;
  const outro = t > w.finaleT + 0.35;
  ctx.fillStyle = light ? 'rgba(255,255,255,0.92)' : 'rgba(6,6,10,0.94)';
  ctx.beginPath(); ctx.arc(cx, cy, Rc, 0, TAU); ctx.fill();
  if (r.coreStars) { ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, Rc, 0, TAU); ctx.clip(); ctx.drawImage(r.coreStars, cx - Rc, cy - Rc, Rc * 2, Rc * 2); ctx.restore(); }
  if (!outro) {
    ctx.strokeStyle = `rgb(${coreCol[0] | 0},${coreCol[1] | 0},${coreCol[2] | 0})`;
    ctx.lineWidth = cfg.coreLine * S * (1 + 0.5 * hitPulse);
    ctx.beginPath(); ctx.arc(cx, cy, Rc, 0, TAU); ctx.stroke();
  }

  // ball + trail
  const p = w.ballPos(t);
  if (p) {
    for (let i = 14; i >= 1; i--) {
      const q = w.ballPos(t - i * 0.01); if (!q) continue;
      const u = 1 - i / 15;
      ctx.fillStyle = `rgba(${coreCol[0] | 0},${coreCol[1] | 0},${coreCol[2] | 0},${0.5 * u})`;
      ctx.beginPath(); ctx.arc(cx + q[0] * z, cy + q[1] * z, cfg.heroPx * S * (0.4 + 0.6 * u), 0, TAU); ctx.fill();
    }
    ctx.fillStyle = light ? '#3b2f35' : '#ffffff';
    ctx.beginPath(); ctx.arc(cx + p[0] * z, cy + p[1] * z, cfg.heroPx * S, 0, TAU); ctx.fill();
  }

  // outro: radial audio visualizer around the empty core
  if (outro) {
    const e = Math.min(1, (t - w.finaleT - 0.35) / 0.5);
    const bars = 96;
    ctx.lineCap = 'round'; ctx.lineWidth = 7 * S;
    for (let i = 0; i < bars; i++) {
      const a = (i / bars) * TAU - Math.PI / 2;
      const band = Math.floor((Math.abs(i - bars / 2) / (bars / 2)) * (SPEC_BANDS - 1));
      const v = w.SP(t, SPEC_BANDS - 1 - band);
      const len = (20 + 260 * v * v) * S * e;
      const col = r.ringColor(Math.floor((i / bars) * w.N), t, m);
      ctx.strokeStyle = `rgba(${col[0] | 0},${col[1] | 0},${col[2] | 0},${e})`;
      ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * (Rc + 14 * S), cy + Math.sin(a) * (Rc + 14 * S));
      ctx.lineTo(cx + Math.cos(a) * (Rc + 14 * S + len), cy + Math.sin(a) * (Rc + 14 * S + len)); ctx.stroke();
    }
    // wobbly inner ring
    ctx.strokeStyle = `rgba(255,255,255,${0.9 * e})`; ctx.lineWidth = 4 * S;
    ctx.beginPath();
    for (let i = 0; i <= 180; i++) {
      const a = (i / 180) * TAU, v = w.SP(t, (i * 7) % SPEC_BANDS);
      const rr = Rc * (0.78 + 0.08 * v * Math.sin(i * 1.7 + t * 20));
      if (i) ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); else ctx.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    ctx.stroke();
  }

  r.bloom(t, m, light, kick);
  r.flashes(t);

  // counter in the core
  const alive = w.aliveAt(t);
  if (!outro) {
    const tc = light ? '#3b2f35' : '#ffffff';
    const size = (alive >= 1000 ? 74 : 90) * (1 + 0.12 * hitPulse);
    r.text(String(alive), cx, cy + 4 * S, size, tc, { glow: light ? 0 : 10 });
  }
  if (cfg.hook) r.text(cfg.hook, W / 2, 255 * S, cfg.hook.length > 26 ? 50 : 58, light ? pal.textColor : '#ffffff', { glow: light ? 0 : 14 });
  if (cfg.watermark) r.text(cfg.watermark, W / 2, 320 * S, 26, light ? pal.textColor : '#ffffff', { alpha: 0.5, spacing: 2 });
}

module.exports = { buildEraser, drawEraser };
