// "Multiply": one ball in a circle with a spinning obstacle. After the first catch it starts
// multiplying on the beat, into tens of thousands of tiny particles that behave like a fluid while
// the obstacle stirs them. The counter races past its target, the pressure builds, the RPM climbs,
// and finally the wall shatters and everything explodes out. Big final count.
//
// Physics: verlet + uniform grid, bouncy walls/obstacles for the lone-ball phase. Deterministic,
// so each render worker re-runs it up to its first frame.

const { sampler } = require('./audio');
const { rng, lowerBound } = require('./sim');

const TAU = Math.PI * 2;

// Obstacles: convex polygons in units of the arena radius, local (unrotated) frame.
function rect(cx, cy, w, h) { return [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]]; }
function blade(a0, a1, r0, r1, n = 10) {
  const p = [];
  for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; p.push([Math.cos(a) * r1, Math.sin(a) * r1]); }
  p.push([Math.cos(a1) * r0, Math.sin(a1) * r0], [Math.cos(a0) * r0, Math.sin(a0) * r0]);
  return p;
}
const OBSTACLES = {
  bracket: () => [rect(0, -0.13, 0.92, 0.05), rect(0, 0.13, 0.92, 0.05), rect(-0.46, 0, 0.05, 0.42), rect(0.46, 0, 0.05, 0.42)],
  fan3: () => [0, 1, 2].map((i) => blade((i / 3) * TAU - 0.5, (i / 3) * TAU + 0.5, 0.13, 0.9)),
  fan2: () => [0, 1].map((i) => blade((i / 2) * TAU - 0.42, (i / 2) * TAU + 0.42, 0.13, 0.9)),
  cross: () => [rect(0, 0, 1.5, 0.06), rect(0, 0, 0.06, 1.5)],
  bar: () => [rect(0, 0, 1.6, 0.07)],
  boxes: () => [rect(-0.42, -0.42, 0.34, 0.34), rect(0.42, 0.42, 0.34, 0.34)],
};

function prepPolys(polys) {
  // edges with outward normals; bounding radius for quick rejects
  return polys.map((pts) => {
    let sx = 0, sy = 0; for (const [x, y] of pts) { sx += x; sy += y; }
    const cx = sx / pts.length, cy = sy / pts.length;
    const edges = [];
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
      let nx = by - ay, ny = -(bx - ax); const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
      if ((ax - cx) * nx + (ay - cy) * ny < 0) { nx = -nx; ny = -ny; }
      edges.push([nx, ny, ax * nx + ay * ny]);
    }
    let br = 0; for (const [x, y] of pts) br = Math.max(br, Math.hypot(x - cx, y - cy));
    return { pts, edges, cx, cy, br };
  });
}

function buildMultiply(cfg, bm) {
  const I = sampler(bm.intensity), D = sampler(bm.drop);
  const dur = cfg.duration, tEnd = dur - cfg.finaleHold;
  const Rw = cfg.arenaR, pr = cfg.particleR;
  const beats = bm.beats;
  const kick = (t) => { const i = lowerBound(beats, t + 1e-9) - 1; if (i < 0) return 0; return (0.4 + 0.6 * (bm.beatStrength[i] || 0)) * Math.exp(-(t - beats[i]) / 0.13); };
  const dropStarts = [];
  for (let i = 1; i < bm.drop.length; i++) if (bm.drop[i] > 0.5 && bm.drop[i - 1] <= 0.5) dropStarts.push(i / 100);

  const target = cfg.target, final = Math.round(target * cfg.overshoot);
  const polys = prepPolys((OBSTACLES[cfg.obstacle] || OBSTACLES.bracket)().map((p) => p.map(([x, y]) => [x * Rw, y * Rw])));

  // rotation: RPM climbs over the video and surges with the music
  const SPIN_DT = 0.005, nSpin = Math.ceil(dur / SPIN_DT) + 2, spin = new Float64Array(nSpin);
  const rpmAt = (t) => cfg.rpm0 + (cfg.rpm1 - cfg.rpm0) * Math.min(1, t / tEnd) + cfg.rpmBoost * (0.5 * I(t) + 0.5 * D(t));
  for (let i = 1; i < nSpin; i++) { const t = i * SPIN_DT; spin[i] = spin[i - 1] + (rpmAt(t) / 60) * TAU * cfg.dir * SPIN_DT; }
  const angleAt = (t) => { const x = Math.max(0, t / SPIN_DT), i = Math.min(nSpin - 2, Math.floor(x)), f = Math.min(1, x - i); return spin[i] * (1 - f) + spin[i + 1] * f; };

  // growth schedule after the first catch: exponential-ish, released on the beats
  const tFull = tEnd - cfg.pressureTime;
  const countAt = (t, tc) => {
    if (t < tc) return 1;
    const u = Math.min(1, (t - tc) / Math.max(1, tFull - tc));
    // doubles on every beat right after the catch, then a steady climb to the target
    const beat = 60 / bm.bpm;
    const doubling = Math.pow(2, (t - tc) / (beat * cfg.doubleEvery));
    const base = Math.min(target, Math.max(Math.min(doubling, cfg.burstCap), target * Math.pow(u, cfg.growth)));
    if (t <= tFull) return Math.max(1, Math.round(base));
    return Math.round(target + (final - target) * Math.min(1, (t - tFull) / cfg.pressureTime)); // overflow: pressure
  };

  const MAX = final + 64;
  const x = new Float32Array(MAX), y = new Float32Array(MAX), px = new Float32Array(MAX), py = new Float32Array(MAX);
  const hue = new Float32Array(MAX), shade = new Float32Array(MAX), born = new Float32Array(MAX);
  const cell = pr * 2, G = Math.ceil((Rw * 2 + cell * 8) / cell), off = Rw + cell * 4;
  const head = new Int32Array(G * G), next = new Int32Array(MAX);

  const SUB = cfg.substeps, FPS = cfg.fps, dt = 1 / (FPS * SUB), g = cfg.gravity;
  const st = {};
  function reset() {
    st.t = 0; st.frame = -1; st.n = 1; st.catchT = Infinity; st.burst = false; st.R = rng(cfg.seed * 7717 + 5);
    st.lastSpawnT = 0; st.lastSpawnN = 0; st.beatIdx = 0;
    const a = st.R() * TAU, sp = cfg.ballSpeed;
    x[0] = Math.cos(a) * Rw * 0.6; y[0] = Math.sin(a) * Rw * 0.6 - Rw * 0.2;
    const va = st.R() * TAU; px[0] = x[0] - Math.cos(va) * sp * dt; py[0] = y[0] - Math.sin(va) * sp * dt;
    hue[0] = 0; shade[0] = 0; born[0] = 0;
  }
  reset();

  function bounce(i, nx, ny, e, vox, voy) {
    // reflect the velocity relative to a (possibly moving) surface with normal n
    let vx = x[i] - px[i] - vox * dt, vy = y[i] - py[i] - voy * dt;
    const vn = vx * nx + vy * ny;
    if (vn < 0) { vx -= (1 + e) * vn * nx; vy -= (1 + e) * vn * ny; px[i] = x[i] - (vx + vox * dt); py[i] = y[i] - (vy + voy * dt); }
  }

  function substep() {
    const t = st.t, R = st.R, n0 = st.n;
    const ang = angleAt(t), ca = Math.cos(ang), sa = Math.sin(ang);
    const omega = (rpmAt(t) / 60) * TAU * cfg.dir;
    const lone = st.n < 40; // the lone-ball phase uses bouncy, energetic collisions

    // multiply on the beat
    if (st.catchT < Infinity && !st.burst) {
      while (st.beatIdx < beats.length && beats[st.beatIdx] <= t) {
        const bt = beats[st.beatIdx++];
        if (bt < st.catchT) continue;
        const want = Math.min(MAX, countAt(bt + 1e-6, st.catchT));
        const add = Math.max(0, want - st.n);
        const gen = (bt - st.catchT) * cfg.hueSpeed;
        for (let k = 0; k < add; k++) {
          const src = Math.floor(R() * st.n), i = st.n++;
          const a = R() * TAU, d = pr * R.range(0.3, 1.2);
          x[i] = x[src] + Math.cos(a) * d; y[i] = y[src] + Math.sin(a) * d;
          const kickV = cfg.splitV * (0.5 + kick(bt)) * R.range(0.3, 1);
          px[i] = x[i] - (x[src] - px[src]) - Math.cos(a) * kickV * dt; py[i] = y[i] - (y[src] - py[src]) - Math.sin(a) * kickV * dt;
          hue[i] = cfg.colorBy === 'birth' ? gen + R.gauss() * 0.01 : hue[src];
          shade[i] = R.range(-0.2, 0.2); born[i] = bt;
        }
        if (add > 0) { st.lastSpawnT = bt; st.lastSpawnN = add; }
      }
    }

    // grid
    head.fill(-1);
    for (let i = 0; i < st.n; i++) {
      const cx = Math.floor((x[i] + off) / cell), cy = Math.floor((y[i] + off) / cell);
      if (cx < 0 || cy < 0 || cx >= G || cy >= G) { next[i] = -1; continue; }
      const h = cy * G + cx; next[i] = head[h]; head[h] = i;
    }
    // integrate
    const damp = lone ? 1 : cfg.damping;
    for (let i = 0; i < st.n; i++) {
      const vx = (x[i] - px[i]) * damp, vy = (y[i] - py[i]) * damp;
      px[i] = x[i]; py[i] = y[i];
      x[i] += vx; y[i] += vy + g * dt * dt;
    }
    // particle-particle
    const minD = pr * 2, minD2 = minD * minD, stiff = cfg.stiff;
    for (let gy = 0; gy < G; gy++) {
      const row = gy * G;
      for (let gx = 0; gx < G; gx++) {
        for (let i = head[row + gx]; i >= 0; i = next[i]) {
          for (let a = 0; a <= 1; a++) for (let b = -1; b <= 1; b++) {
            if (a === 0 && b < 0) continue;
            const ny2 = gy + a, nx2 = gx + b; if (nx2 < 0 || nx2 >= G || ny2 >= G) continue;
            for (let j = a === 0 && b === 0 ? next[i] : head[ny2 * G + nx2]; j >= 0; j = next[j]) {
              const dx = x[j] - x[i], dy = y[j] - y[i], d2 = dx * dx + dy * dy;
              if (d2 >= minD2 || d2 < 1e-12) continue;
              const d = Math.sqrt(d2), push = ((minD - d) / d) * 0.5 * stiff;
              x[i] -= dx * push; y[i] -= dy * push; x[j] += dx * push; y[j] += dy * push;
            }
          }
        }
      }
    }
    // obstacle (rotating convex polygons)
    for (let i = 0; i < st.n; i++) {
      const lx = x[i] * ca + y[i] * sa, ly = -x[i] * sa + y[i] * ca; // world -> local
      for (const P of polys) {
        const ddx = lx - P.cx, ddy = ly - P.cy;
        if (ddx * ddx + ddy * ddy > (P.br + pr) * (P.br + pr)) continue;
        let best = -Infinity, bn = null;
        for (const e of P.edges) { const d = e[0] * lx + e[1] * ly - e[2]; if (d > pr) { best = null; break; } if (d > best) { best = d; bn = e; } }
        if (best === null || !bn) continue;
        const push = pr - best;
        const nlx = lx + bn[0] * push, nly = ly + bn[1] * push;
        x[i] = nlx * ca - nly * sa; y[i] = nlx * sa + nly * ca;
        if (i === 0 && st.catchT === Infinity && t >= cfg.minCatchT) st.catchT = t; // the first catch
        if (lone) {
          const wnx = bn[0] * ca - bn[1] * sa, wny = bn[0] * sa + bn[1] * ca;
          bounce(i, wnx, wny, cfg.restitution, -omega * y[i], omega * x[i]);
        }
      }
    }
    // wall
    if (!st.burst) {
      const lim = Rw - pr;
      for (let i = 0; i < st.n; i++) {
        const d = Math.hypot(x[i], y[i]);
        if (d > lim) { const k = lim / d; x[i] *= k; y[i] *= k; if (lone) bounce(i, -x[i] / lim, -y[i] / lim, cfg.restitution, 0, 0); }
      }
      // keep the lone ball lively: if it slows to a crawl, give it a nudge on the next beat
      if (lone && st.n === 1) {
        const v = Math.hypot(x[0] - px[0], y[0] - py[0]) / dt;
        if (v < cfg.ballSpeed * 0.45) { const a = R() * TAU; px[0] = x[0] - Math.cos(a) * cfg.ballSpeed * dt; py[0] = y[0] - Math.sin(a) * cfg.ballSpeed * dt; }
      }
      // safety: the first catch always happens by the deadline
      if (st.catchT === Infinity && t >= cfg.maxCatchT) st.catchT = t;
    }
    // finale: the wall shatters
    if (!st.burst && t >= tEnd) {
      st.burst = true;
      for (let i = 0; i < st.n; i++) {
        const d = Math.hypot(x[i], y[i]) || 1, v = R.range(600, 2200) * (0.3 + 0.7 * d / Rw);
        px[i] = x[i] - (x[i] / d) * v * dt; py[i] = y[i] - (y[i] / d) * v * dt;
      }
    }
    st.t += dt;
  }

  function advanceTo(t) {
    const targetF = Math.round(t * FPS);
    if (targetF < st.frame) reset();
    while (st.frame < targetF) { for (let s = 0; s < SUB; s++) substep(); st.frame++; }
  }

  // wall shards for the explosion (deterministic)
  const SR = rng(cfg.seed + 404);
  const shards = Array.from({ length: 56 }, (_, i) => ({
    a: ((i + SR.range(0.1, 0.9)) / 56) * TAU, len: (TAU / 56) * SR.range(0.6, 1.1), v: SR.range(500, 1300), spin: SR.range(-8, 8), size: SR.range(10, 26),
  }));

  return {
    cfg, bm, I, D, kick, dropStarts, finaleT: tEnd, Rw, pr, target, final, polys, angleAt, rpmAt, shards,
    x, y, px, py, hue, shade, born, st, advanceTo,
    stats: { hits: beats.length, total: final },
  };
}

// ---------------- drawing ----------------
// Particles are stamped straight into the pixel buffer: much faster than tens of thousands of arcs.
function stampDisks(buf, W, H, xs, ys, cols, n, rad) {
  const R = Math.ceil(rad + 1);
  for (let i = 0; i < n; i++) {
    const cx = xs[i], cy = ys[i];
    if (cx < -R || cy < -R || cx > W + R || cy > H + R) continue;
    const c = cols[i], cr = c & 255, cg = (c >> 8) & 255, cb = (c >> 16) & 255;
    const x0 = Math.max(0, Math.floor(cx - R)), x1 = Math.min(W - 1, Math.ceil(cx + R));
    const y0 = Math.max(0, Math.floor(cy - R)), y1 = Math.min(H - 1, Math.ceil(cy + R));
    for (let yy = y0; yy <= y1; yy++) {
      const dy = yy + 0.5 - cy;
      for (let xx = x0; xx <= x1; xx++) {
        const dx = xx + 0.5 - cx, d = Math.sqrt(dx * dx + dy * dy);
        let a = rad + 0.5 - d; if (a <= 0) continue; if (a > 1) a = 1;
        // soft spherical highlight
        const lit = 1 + 0.35 * (1 - Math.min(1, d / rad));
        const o = (yy * W + xx) * 4;
        buf[o] += (Math.min(255, cr * lit) - buf[o]) * a;
        buf[o + 1] += (Math.min(255, cg * lit) - buf[o + 1]) * a;
        buf[o + 2] += (Math.min(255, cb * lit) - buf[o + 2]) * a;
      }
    }
  }
}

function drawMultiply(r, t) {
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
  const st = w.st, burst = st.burst, sinceBurst = t - w.finaleT;
  const over = st.n > w.target;

  // wall (pulses on the beat; glows red under pressure)
  if (!burst) {
    const press = over ? Math.min(1, (st.n - w.target) / (w.final - w.target)) : 0;
    const wob = press * 4 * Math.sin(t * 60) * S;
    ctx.strokeStyle = press > 0 ? `rgba(255,${(255 * (1 - press)) | 0},${(255 * (1 - press)) | 0},0.9)` : light ? 'rgba(60,45,55,0.7)' : `rgba(255,255,255,${0.55 + 0.35 * kick})`;
    ctx.lineWidth = (3 + 2 * kick + 3 * press) * S;
    ctx.beginPath(); ctx.arc(cx, cy, w.Rw * z + wob, 0, TAU); ctx.stroke();
  } else if (sinceBurst < 2.5) { // shards fly out
    ctx.strokeStyle = light ? 'rgba(60,45,55,0.8)' : 'rgba(255,255,255,0.85)'; ctx.lineWidth = 4 * S;
    ctx.globalAlpha = Math.max(0, 1 - sinceBurst / 2.5);
    for (const s of w.shards) {
      const d = w.Rw + s.v * sinceBurst, a = s.a, rot = s.spin * sinceBurst;
      const sx = cx + Math.cos(a) * d * z, sy = cy + Math.sin(a) * d * z + 600 * sinceBurst * sinceBurst * z;
      ctx.save(); ctx.translate(sx, sy); ctx.rotate(rot);
      ctx.beginPath(); ctx.moveTo(-s.size * S, 0); ctx.lineTo(s.size * S * 0.6, -s.size * S * 0.5); ctx.lineTo(s.size * S * 0.3, s.size * S * 0.6); ctx.closePath(); ctx.stroke();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  // particles: stamp into the pixel buffer
  const n = st.n;
  if (!r._mx || r._mx.length < w.x.length) { r._mx = new Float32Array(w.x.length); r._my = new Float32Array(w.x.length); r._mc = new Int32Array(w.x.length); }
  const sx = r._mx, sy = r._my, sc = r._mc;
  const palCache = new Map();
  for (let i = 0; i < n; i++) {
    sx[i] = cx + w.x[i] * z; sy[i] = cy + w.y[i] * z;
    const q = Math.floor((((w.hue[i] % 1) + 1) % 1) * 48), sh = Math.round(w.shade[i] * 10);
    const key = q * 64 + sh + 32;
    let c = palCache.get(key);
    if (c === undefined) {
      let col = r.ringColor(0, 0, m, (q + 0.5) / 48);
      const k = sh / 10;
      col = k > 0 ? col.map((v) => v + (255 - v) * k) : col.map((v) => v * (1 + k));
      c = (col[0] | 0) | ((col[1] | 0) << 8) | ((col[2] | 0) << 16);
      palCache.set(key, c);
    }
    sc[i] = c;
  }
  const img = ctx.getImageData(0, 0, W, H);
  const rad = Math.max(1, w.pr * z * (n > 1 ? 0.95 : 1.6));
  stampDisks(img.data, W, H, sx, sy, sc, n, rad);
  ctx.putImageData(img, 0, 0);

  // the lone ball gets a trail so it reads before the multiplying starts
  if (n === 1 || t - st.catchT < 0.4) {
    // trail from recent positions (velocity-based, stateless)
    const vx = (w.x[0] - w.px[0]) * cfg.fps * cfg.substeps, vy = (w.y[0] - w.py[0]) * cfg.fps * cfg.substeps;
    const col = r.ringColor(0, 0, m, 0.05);
    for (let k = 10; k >= 1; k--) {
      const u = 1 - k / 11;
      ctx.fillStyle = `rgba(${col[0] | 0},${col[1] | 0},${col[2] | 0},${0.5 * u})`;
      ctx.beginPath(); ctx.arc(sx[0] - vx * k * 0.008 * z, sy[0] - vy * k * 0.008 * z, 11 * S * (0.4 + 0.6 * u), 0, TAU); ctx.fill();
    }
    ctx.fillStyle = light ? '#3b2f35' : '#ffffff';
    ctx.beginPath(); ctx.arc(sx[0], sy[0], 11 * S, 0, TAU); ctx.fill();
  }

  // obstacle
  if (!burst || sinceBurst < 0.12) {
    const ang = w.angleAt(t);
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang); ctx.scale(z, z);
    for (const P of w.polys) {
      ctx.beginPath(); P.pts.forEach(([px2, py2], k) => (k ? ctx.lineTo(px2, py2) : ctx.moveTo(px2, py2))); ctx.closePath();
      ctx.fillStyle = light ? '#fffdf9' : '#f2f2f5'; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = light ? 'rgba(60,45,55,0.5)' : 'rgba(30,30,40,0.6)'; ctx.stroke();
    }
    if (cfg.bladeLabel && cfg.obstacle.startsWith('fan')) {
      const nb = cfg.obstacle === 'fan3' ? 3 : 2;
      for (let i = 0; i < nb; i++) {
        const a = (i / nb) * TAU; ctx.save(); ctx.rotate(a); ctx.translate(w.Rw * 0.55, 0); ctx.rotate(Math.PI / 2);
        ctx.font = `800 ${Math.round(w.Rw * 0.085)}px SimHUD, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(40,40,50,0.75)'; ctx.fillText(cfg.bladeLabel, 0, 0); ctx.restore();
      }
    }
    // hub
    ctx.fillStyle = light ? '#3b2f35' : '#d8d8de'; ctx.beginPath(); ctx.arc(0, 0, w.Rw * 0.06, 0, TAU); ctx.fill();
    ctx.fillStyle = light ? '#fff' : '#20202a'; ctx.beginPath(); ctx.arc(0, 0, w.Rw * 0.025, 0, TAU); ctx.fill();
    ctx.restore();
  }

  r.bloom(t, m, light, kick);
  r.flashes(t);

  // ---- HUD ----
  const tc = light ? pal.textColor : '#ffffff';
  if (cfg.hook && !(burst && sinceBurst > 0.8)) r.text(cfg.hook, W / 2, 250 * S, cfg.hook.length > 28 ? 44 : 52, tc, { glow: light ? 0 : 12 });
  if (!burst) {
    r.text(`${Math.round(w.rpmAt(t))} RPM`, W / 2, 330 * S, 26, tc, { alpha: 0.55, spacing: 4 });
    const by = cy + (w.Rw + 95) * z;
    const shown = n.toLocaleString('en-US');
    const col = over ? '#ff4d4d' : tc;
    r.text(shown, W / 2 - 10 * S, by, 76, col, { align: 'right', glow: light ? 0 : 10 });
    r.text(`/ ${w.target.toLocaleString('en-US')}`, W / 2 + 4 * S, by + 8 * S, 40, tc, { align: 'left', alpha: 0.5 });
    const bw = 380 * S, prog = Math.min(1, n / w.target);
    ctx.fillStyle = light ? 'rgba(60,45,55,0.15)' : 'rgba(255,255,255,0.15)'; ctx.fillRect(W / 2 - bw / 2, by + 52 * S, bw, 5 * S);
    ctx.fillStyle = over ? '#ff4d4d' : '#3d8bff'; ctx.fillRect(W / 2 - bw / 2, by + 52 * S, bw * prog, 5 * S);
    if (t - st.lastSpawnT < 0.5 && st.lastSpawnN > 0) {
      const u = (t - st.lastSpawnT) / 0.5;
      r.text(`+${st.lastSpawnN.toLocaleString('en-US')}`, W / 2 + 200 * S, by - 45 * S - 20 * u * S, 30, over ? '#ff4d4d' : '#3d8bff', { alpha: 1 - u });
    }
  } else if (sinceBurst > 0.7) { // final count card
    const e = Math.min(1, (sinceBurst - 0.7) / 0.5), ee = 1 - Math.pow(1 - e, 3);
    r.text(n.toLocaleString('en-US'), W / 2, cy - 40 * S, 170 * (0.8 + 0.2 * ee), tc, { alpha: ee, glow: light ? 0 : 24 });
    r.text('BALLS', W / 2, cy + 95 * S, 40, tc, { alpha: ee * 0.8, spacing: 10 });
    if (cfg.cta) r.text(cfg.cta, W / 2, cy + 190 * S, 46, '#ffd60a', { alpha: ee, glow: light ? 0 : 14 });
  }
}

module.exports = { buildMultiply, drawMultiply, OBSTACLES: Object.keys(OBSTACLES) };
