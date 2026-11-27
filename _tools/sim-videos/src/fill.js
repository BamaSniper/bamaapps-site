// "Particle fill": cannons on rotating arms spray thousands of glowing particles into a circle.
// Real granular physics (verlet + spatial grid) so they pile up and slosh until the circle is full,
// then the wall bursts. Spray pulses on the beat, speeds up on drops, colors follow the music.
//
// Physics is sequential, so each render worker re-runs the (fast, deterministic) sim up to its
// first frame and then steps along with rendering.

const { sampler } = require('./audio');
const { rng, lowerBound } = require('./sim');

const TAU = Math.PI * 2;

function buildFill(cfg, bm) {
  const I = sampler(bm.intensity), D = sampler(bm.drop);
  const dur = cfg.duration, tEnd = dur - cfg.finaleHold;
  const Rw = cfg.arenaR, pr = cfg.particleR;
  const beats = bm.beats;
  const kick = (t) => { const i = lowerBound(beats, t + 1e-9) - 1; if (i < 0) return 0; return (0.4 + 0.6 * (bm.beatStrength[i] || 0)) * Math.exp(-(t - beats[i]) / 0.13); };
  const dropStarts = [];
  for (let i = 1; i < bm.drop.length; i++) if (bm.drop[i] > 0.5 && bm.drop[i - 1] <= 0.5) dropStarts.push(i / 100);

  // emission schedule: total particles to (nearly) fill the circle by the finale
  const total = Math.round(cfg.fillFrac * Math.pow(Rw / pr, 2));
  const steps = 4000, cdf = new Float64Array(steps + 1), tS = 0.3, tF = tEnd - 0.6;
  for (let i = 1; i <= steps; i++) {
    const t = tS + ((tF - tS) * i) / steps;
    cdf[i] = cdf[i - 1] + (0.35 + I(t) + 0.9 * D(t)) * (0.55 + 0.9 * kick(t));
  }
  const emitted = (t) => { if (t <= tS) return 0; const u = Math.min(1, (t - tS) / (tF - tS)); return Math.floor((cdf[Math.floor(u * steps)] / cdf[steps]) * total); };

  // cannon arm angles (integrated so speed follows the music smoothly)
  const SPIN_DT = 0.005, nSpin = Math.ceil(dur / SPIN_DT) + 2, spin = new Float64Array(nSpin);
  for (let i = 1; i < nSpin; i++) { const t = i * SPIN_DT; spin[i] = spin[i - 1] + cfg.armSpin * (0.4 + 0.9 * I(t) + 0.8 * D(t)) * SPIN_DT; }
  const spinAt = (t) => { const x = Math.max(0, t / SPIN_DT), i = Math.min(nSpin - 2, Math.floor(x)), f = Math.min(1, x - i); return spin[i] * (1 - f) + spin[i + 1] * f; };
  const armAngle = (c, t) => cfg.armPhase[c] + cfg.armDir[c] * spinAt(t) * cfg.armMul[c];

  const MAX = total + 50;
  const x = new Float32Array(MAX), y = new Float32Array(MAX), px = new Float32Array(MAX), py = new Float32Array(MAX);
  const team = new Uint8Array(MAX), hue = new Float32Array(MAX), shade = new Float32Array(MAX), born = new Float32Array(MAX);
  const alive = new Uint8Array(MAX);
  const cell = pr * 2, G = Math.ceil((Rw * 2 + cell * 6) / cell), off = Rw + cell * 3;
  const head = new Int32Array(G * G), next = new Int32Array(MAX);

  const state = {};
  function reset() {
    state.t = 0; state.n = 0; state.frame = -1; state.burst = false; state.R = rng(cfg.seed * 31337 + 11);
    alive.fill(0);
  }
  reset();

  const SUB = cfg.substeps, FPS = cfg.fps;
  const dt = 1 / (FPS * SUB);
  const g = cfg.gravity;

  function free(sx, sy) {
    const cx = Math.floor((sx + off) / cell), cy = Math.floor((sy + off) / cell);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const gx = cx + a, gy = cy + b; if (gx < 0 || gy < 0 || gx >= G || gy >= G) continue;
      for (let j = head[gy * G + gx]; j >= 0; j = next[j]) { const dx = x[j] - sx, dy = y[j] - sy; if (dx * dx + dy * dy < pr * pr * 3.2) return false; }
    }
    return true;
  }

  function substep() {
    const t = state.t, R = state.R;
    // build grid
    head.fill(-1);
    for (let i = 0; i < state.n; i++) {
      if (!alive[i]) continue;
      const cx = Math.floor((x[i] + off) / cell), cy = Math.floor((y[i] + off) / cell);
      if (cx < 0 || cy < 0 || cx >= G || cy >= G) { next[i] = -1; continue; }
      const h = cy * G + cx; next[i] = head[h]; head[h] = i;
    }
    // emit
    if (!state.burst) {
      const want = emitted(t);
      let tries = 0;
      while (state.n < Math.min(want, MAX) && tries < 40) {
        tries++;
        let c = (state.n + tries) % cfg.cannons;
        if (cfg.battle) { // weighted pick so the lead changes hands during the video
          const share = 0.5 + cfg.battleSwing * Math.sin(cfg.battlePhase + t * TAU * cfg.battleFreq) * (0.6 + 0.6 * D(t)) + cfg.battleBias * Math.min(1, t / tEnd);
          c = R() < share ? 0 : 1;
        }
        const a = armAngle(c, t);
        // nozzle tip first; if the pile has buried it, emit from any free spot along the arm
        const L = tries <= cfg.cannons ? cfg.armLen : R.range(0.1, 0.92);
        const nx = Math.cos(a) * Rw * L, ny = Math.sin(a) * Rw * L;
        const jx = nx + R.gauss() * pr * 0.8, jy = ny + R.gauss() * pr * 0.8;
        if (!free(jx, jy)) continue;
        const i = state.n++;
        // nozzle points inward with a twist, speed pulses on the kick
        const aim = a + Math.PI + cfg.aimTwist[c] + R.gauss() * cfg.spread;
        const sp = cfg.sprayV * (0.75 + 0.5 * kick(t) + 0.35 * D(t)) * R.range(0.85, 1.15);
        x[i] = jx; y[i] = jy; px[i] = jx - Math.cos(aim) * sp * dt; py[i] = jy - Math.sin(aim) * sp * dt;
        team[i] = c; born[i] = t; shade[i] = R.range(-0.18, 0.18); alive[i] = 1;
        hue[i] = cfg.battle ? c * 0.5 : (t * cfg.hueSpeed + c * 0.12) % 1;
        const h = Math.floor((jy + off) / cell) * G + Math.floor((jx + off) / cell);
        if (h >= 0 && h < G * G) { next[i] = head[h]; head[h] = i; }
      }
    }
    // integrate (verlet)
    const damp = cfg.damping;
    for (let i = 0; i < state.n; i++) {
      if (!alive[i]) continue;
      const vx = (x[i] - px[i]) * damp, vy = (y[i] - py[i]) * damp;
      px[i] = x[i]; py[i] = y[i];
      x[i] += vx; y[i] += vy + g * dt * dt;
    }
    // collisions (one relaxation pass per substep)
    const minD = pr * 2, minD2 = minD * minD;
    for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) {
      for (let i = head[gy * G + gx]; i >= 0; i = next[i]) {
        for (let a = 0; a <= 1; a++) for (let b = -1; b <= 1; b++) {
          if (a === 0 && b < 0) continue;
          const ny2 = gy + a, nx2 = gx + b; if (nx2 < 0 || nx2 >= G || ny2 >= G) continue;
          let j = a === 0 && b === 0 ? next[i] : head[ny2 * G + nx2];
          for (; j >= 0; j = next[j]) {
            const dx = x[j] - x[i], dy = y[j] - y[i], d2 = dx * dx + dy * dy;
            if (d2 >= minD2 || d2 < 1e-9) continue;
            const d = Math.sqrt(d2), push = ((minD - d) / d) * 0.5 * cfg.stiff;
            x[i] -= dx * push; y[i] -= dy * push; x[j] += dx * push; y[j] += dy * push;
          }
        }
      }
    }
    // wall
    if (!state.burst) {
      const lim = Rw - pr;
      for (let i = 0; i < state.n; i++) {
        if (!alive[i]) continue;
        const d = Math.hypot(x[i], y[i]);
        if (d > lim) { const k = lim / d; x[i] *= k; y[i] *= k; }
      }
    } else {
      for (let i = 0; i < state.n; i++) if (alive[i] && (Math.abs(x[i]) > 1400 || y[i] > 1400 || y[i] < -1800)) alive[i] = 0;
    }
    // finale: the wall bursts
    if (!state.burst && t >= tEnd) {
      state.burst = true;
      for (let i = 0; i < state.n; i++) {
        const d = Math.hypot(x[i], y[i]) || 1, v = R.range(500, 1700) * (0.4 + 0.6 * d / Rw);
        px[i] = x[i] - (x[i] / d) * v * dt; py[i] = y[i] - (y[i] / d) * v * dt - R.range(200, 700) * dt;
      }
    }
    state.t += dt;
  }

  function advanceTo(t) {
    const target = Math.round(t * FPS);
    if (target < state.frame) reset();
    while (state.frame < target) { for (let s = 0; s < SUB; s++) substep(); state.frame++; }
  }

  return {
    cfg, bm, I, D, kick, dropStarts, finaleT: tEnd, total, Rw, pr, armAngle,
    x, y, team, hue, shade, born, alive, state, advanceTo,
    stats: { hits: beats.length, total },
  };
}

// ---------------- drawing ----------------
function drawFill(r, t) {
  const { ctx, W, H, S, cfg } = r;
  const w = r.w;
  w.advanceTo(t);
  const m = r.dropMix(t);
  const pal = r.palA, light = pal.light && m < 0.5;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(r.bgA, 0, 0);
  if (m > 0) { ctx.globalAlpha = m; ctx.drawImage(r.bgB, 0, 0); ctx.globalAlpha = 1; }
  const kick = w.kick(t);
  const cx = W / 2, cy = r.cy, z = S;
  const burst = w.state.burst;

  // arena wall
  if (!burst || t < w.finaleT + 0.25) {
    const a = burst ? 1 - (t - w.finaleT) / 0.25 : 1;
    ctx.strokeStyle = light ? `rgba(60,45,55,${0.7 * a})` : `rgba(255,255,255,${(0.55 + 0.35 * kick) * a})`;
    ctx.lineWidth = (3 + 2 * kick) * S;
    ctx.beginPath(); ctx.arc(cx, cy, w.Rw * z, 0, TAU); ctx.stroke();
  }

  // particles, batched by quantized color
  const Q = 24, buckets = Array.from({ length: Q * 3 }, () => []);
  const n = w.state.n, prad = w.pr * z * 0.92;
  for (let i = 0; i < n; i++) {
    if (!w.alive[i]) continue;
    const q = Math.floor(((w.hue[i] % 1) + 1) % 1 * Q) % Q, sh = w.shade[i] < -0.06 ? 0 : w.shade[i] > 0.06 ? 2 : 1;
    buckets[q * 3 + sh].push(i);
  }
  for (let b = 0; b < buckets.length; b++) {
    const list = buckets[b]; if (!list.length) continue;
    const q = Math.floor(b / 3), sh = (b % 3) - 1;
    let col;
    if (cfg.battle) col = r.teamColor(q >= Q / 2 ? 1 : 0);
    else col = r.ringColor(0, 0, m, (q + 0.5) / Q);
    const k = sh * 0.22;
    col = k > 0 ? col.map((v) => v + (255 - v) * k) : col.map((v) => v * (1 + k));
    ctx.fillStyle = `rgb(${col[0] | 0},${col[1] | 0},${col[2] | 0})`;
    ctx.beginPath();
    for (const i of list) { const sx = cx + w.x[i] * z, sy = cy + w.y[i] * z; ctx.moveTo(sx + prad, sy); ctx.arc(sx, sy, prad, 0, TAU); }
    ctx.fill();
  }

  // cannons: arm from the hub to a cone nozzle pointing inward
  if (!burst) {
    for (let c = 0; c < cfg.cannons; c++) {
      const a = w.armAngle(c, t), L = w.Rw * cfg.armLen * z;
      const ex = cx + Math.cos(a) * L, ey = cy + Math.sin(a) * L;
      ctx.strokeStyle = light ? 'rgba(60,45,55,0.8)' : 'rgba(255,255,255,0.75)'; ctx.lineWidth = 4 * S;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(ex, ey); ctx.stroke();
      const aim = a + Math.PI + cfg.aimTwist[c], len = (70 + 14 * kick) * S, wid = 22 * S;
      const tipx = ex + Math.cos(aim) * len, tipy = ey + Math.sin(aim) * len;
      const nxp = -Math.sin(aim), nyp = Math.cos(aim);
      const col = cfg.battle ? r.teamColor(c) : [235, 235, 245];
      const grd = ctx.createLinearGradient(ex, ey, tipx, tipy);
      grd.addColorStop(0, light ? '#ffffff' : '#9aa0aa'); grd.addColorStop(1, `rgb(${col[0] | 0},${col[1] | 0},${col[2] | 0})`);
      ctx.fillStyle = grd;
      ctx.beginPath();
      ctx.moveTo(ex - nxp * wid * 0.35, ey - nyp * wid * 0.35); ctx.lineTo(ex + nxp * wid * 0.35, ey + nyp * wid * 0.35);
      ctx.lineTo(tipx + nxp * wid, tipy + nyp * wid); ctx.lineTo(tipx - nxp * wid, tipy - nyp * wid); ctx.closePath(); ctx.fill();
      if (cfg.battle && cfg.teamNames) r.text(cfg.teamNames[c], ex + Math.cos(a) * 34 * S, ey + Math.sin(a) * 34 * S, 26, '#ffffff', { alpha: 0.85, spacing: 2 });
    }
    ctx.fillStyle = light ? '#3b2f35' : '#ffffff';
    ctx.beginPath(); ctx.arc(cx, cy, 9 * S, 0, TAU); ctx.fill();
  }

  r.bloom(t, m, light, kick);
  r.flashes(t);

  // HUD
  const tc = light ? pal.textColor : '#ffffff';
  if (cfg.hook) r.text(cfg.hook, W / 2, 255 * S, cfg.hook.length > 26 ? 50 : 58, tc, { glow: light ? 0 : 14 });
  const fillPct = Math.min(100, Math.round((w.state.n / w.total) * 100));
  if (cfg.battle) {
    let a = 0, b = 0; for (let i = 0; i < w.state.n; i++) { if (w.team[i]) b++; else a++; } // everything sprayed so far (stays fixed after the burst)
    const tot = Math.max(1, a + b), pa = Math.round((a / tot) * 100);
    const ca = r.teamColor(0), cb = r.teamColor(1);
    r.text(`${pa}%`, W * 0.3, 360 * S, 72, `rgb(${ca.map((v) => v | 0).join(',')})`, { glow: light ? 0 : 14 });
    r.text(`${100 - pa}%`, W * 0.7, 360 * S, 72, `rgb(${cb.map((v) => v | 0).join(',')})`, { glow: light ? 0 : 14 });
    if (cfg.teamNames) { r.text(cfg.teamNames[0], W * 0.3, 420 * S, 26, tc, { alpha: 0.7, spacing: 5 }); r.text(cfg.teamNames[1], W * 0.7, 420 * S, 26, tc, { alpha: 0.7, spacing: 5 }); }
    if (t > w.finaleT + 0.2) {
      const e = Math.min(1, (t - w.finaleT - 0.2) / 0.4), win = pa >= 50 ? 0 : 1, wc = r.teamColor(win);
      r.text(`${cfg.teamNames ? cfg.teamNames[win] : 'TEAM ' + (win + 1)} WINS`, W / 2, r.cy, 110 * (0.7 + 0.3 * e), `rgb(${wc.map((v) => v | 0).join(',')})`, { alpha: e, glow: light ? 0 : 30 });
    }
  } else if (cfg.showFill) {
    r.text(`${fillPct}%`, W / 2, 360 * S, 80, tc, { glow: light ? 0 : 14 });
  }
}

module.exports = { buildFill, drawFill };
