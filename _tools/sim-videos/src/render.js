// Draws one frame of a planned world at time t.

const fs = require('fs');
const { createCanvas, Path2D, GlobalFonts } = require('@napi-rs/canvas');
const { PALETTES } = require('./palettes');
const { TAU, LUT_N } = require('./shapes');
const { lowerBound, rng } = require('./sim');
const { drawEraser } = require('./eraser');
const { drawFill } = require('./fill');
const { drawMultiply } = require('./multiply');

const FONT_CANDIDATES = [
  ['/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf', 'SimHUD'],
  ['/usr/share/fonts/opentype/inter/Inter-Black.otf', 'SimHUD'],
  ['/System/Library/Fonts/Supplemental/Arial Black.ttf', 'SimHUD'],
  ['C:\\Windows\\Fonts\\ariblk.ttf', 'SimHUD'],
];
let FONT = 'sans-serif';
for (const [p, n] of FONT_CANDIDATES) if (fs.existsSync(p)) { GlobalFonts.registerFromPath(p, n); FONT = n; break; }

function lerp(a, b, u) { return a + (b - a) * u; }
function mixRgb(a, b, u) { return [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)]; }
function css(c, a = 1) { return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`; }
function cyc(stops, u) {
  u = ((u % 1) + 1) % 1;
  const x = u * stops.length, i = Math.floor(x), f = x - i;
  const s = f * f * (3 - 2 * f);
  return mixRgb(stops[i % stops.length], stops[(i + 1) % stops.length], s);
}

function shapePath(shape, gap) {
  const p = new Path2D();
  const steps = shape.name === 'circle' ? 360 : LUT_N;
  const a0 = gap || 0, a1 = TAU;
  let first = true;
  const n = Math.ceil(steps * (a1 - a0) / TAU);
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n, r = shape.r(a);
    if (first) { p.moveTo(r * Math.cos(a), r * Math.sin(a)); first = false; } else p.lineTo(r * Math.cos(a), r * Math.sin(a));
  }
  if (!gap) p.closePath();
  return p;
}

class Renderer {
  constructor(world, { scale = 1 } = {}) {
    this.w = world;
    const cfg = world.cfg;
    this.cfg = cfg;
    this.S = scale;
    this.W = Math.round(1080 * scale); this.H = Math.round(1920 * scale);
    this.canvas = createCanvas(this.W, this.H);
    this.ctx = this.canvas.getContext('2d');
    this.g1 = createCanvas(Math.round(this.W / 4), Math.round(this.H / 4));
    this.g2 = createCanvas(Math.round(this.W / 10), Math.round(this.H / 10));
    this.palA = PALETTES[cfg.palette];
    this.palB = cfg.dropPalette ? PALETTES[cfg.dropPalette] : null;
    this.path = world.shape ? shapePath(world.shape, cfg.gap) : null;
    if (cfg.mode === 'eraser') this.coreStars = this.makeCoreStars();
    this.bgA = this.makeBg(this.palA);
    this.bgB = this.palB ? this.makeBg(this.palB) : null;
    this.cy = this.H * cfg.centerY;
  }

  makeCoreStars() {
    const n = 256, c = createCanvas(n, n), x = c.getContext('2d'), R = rng(this.cfg.seed + 5);
    for (let i = 0; i < 140; i++) { x.fillStyle = `rgba(255,255,255,${R.range(0.08, 0.5)})`; x.beginPath(); x.arc(R() * n, R() * n, R.range(0.4, 1.3), 0, TAU); x.fill(); }
    return c;
  }

  makeBg(pal) {
    const c = createCanvas(this.W, this.H), x = c.getContext('2d');
    const gr = x.createRadialGradient(this.W / 2, this.H * this.cfg.centerY, 0, this.W / 2, this.H * this.cfg.centerY, this.H * 0.75);
    gr.addColorStop(0, pal.bg[0]); gr.addColorStop(1, pal.bg[1]);
    x.fillStyle = gr; x.fillRect(0, 0, this.W, this.H);
    const R = rng(this.cfg.seed + 99);
    if (this.cfg.background === 'stars') {
      for (let i = 0; i < 260; i++) {
        x.fillStyle = pal.light ? `rgba(120,100,110,${R.range(0.05, 0.2)})` : `rgba(255,255,255,${R.range(0.05, 0.45)})`;
        x.beginPath(); x.arc(R() * this.W, R() * this.H, R.range(0.5, 2.2) * this.S, 0, TAU); x.fill();
      }
    } else if (this.cfg.background === 'rays') {
      x.strokeStyle = pal.light ? 'rgba(80,60,70,0.05)' : 'rgba(255,255,255,0.035)';
      x.lineWidth = 2 * this.S;
      for (let i = 0; i < 48; i++) { const a = (i / 48) * TAU; x.beginPath(); x.moveTo(this.W / 2, this.cy); x.lineTo(this.W / 2 + Math.cos(a) * this.H, this.cy + Math.sin(a) * this.H); x.stroke(); }
    } else if (this.cfg.background === 'dots') {
      x.fillStyle = pal.light ? 'rgba(80,60,70,0.07)' : 'rgba(255,255,255,0.05)';
      const step = 36 * this.S;
      for (let yy = step / 2; yy < this.H; yy += step) for (let xx = step / 2; xx < this.W; xx += step) { x.beginPath(); x.arc(xx, yy, 1.6 * this.S, 0, TAU); x.fill(); }
    }
    // vignette
    const v = x.createRadialGradient(this.W / 2, this.H / 2, this.H * 0.35, this.W / 2, this.H / 2, this.H * 0.8);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, pal.light ? 'rgba(90,60,70,0.12)' : 'rgba(0,0,0,0.55)');
    x.fillStyle = v; x.fillRect(0, 0, this.W, this.H);
    return c;
  }

  // how much of the drop palette is showing (smooth, stateless)
  dropMix(t) {
    if (!this.palB) return 0;
    let s = 0; for (let i = 0; i < 8; i++) s += this.w.D(t - i * 0.03); return s / 8;
  }

  teamColor(c) {
    const h = (this.cfg.teamHex || ['#ff2d95', '#2f8cff'])[c];
    const n = parseInt(h.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  ringColor(k, t, m, uOverride) {
    const cfg = this.cfg, N = this.w.N;
    const pick = (pal) => {
      if (uOverride !== undefined) return cyc(pal.ringsRgb, uOverride);
      if (cfg.colorMode === 'bands') { const L = pal.ringsRgb.length; return pal.ringsRgb[(((k + Math.floor(t * cfg.drift * 4)) % L) + L) % L]; }
      // eraser: spread the gradient over the ~140 rings that are actually on screen
      const span = cfg.mode === 'eraser' ? 140 : N;
      return cyc(pal.ringsRgb, (k * cfg.colorCycles) / span - t * cfg.drift);
    };
    const a = pick(this.palA);
    return m > 0 ? mixRgb(a, pick(this.palB), m) : a;
  }

  draw(t) {
    if (this.cfg.mode === 'eraser') return drawEraser(this, t);
    if (this.cfg.mode === 'fill') return drawFill(this, t);
    if (this.cfg.mode === 'multiply') return drawMultiply(this, t);
    const { ctx, W, H, S, cfg, w } = this;
    const pal = this.palA;
    const m = this.dropMix(t);
    const light = pal.light && m < 0.5;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(this.bgA, 0, 0);
    if (m > 0) { ctx.globalAlpha = m; ctx.drawImage(this.bgB, 0, 0); ctx.globalAlpha = 1; }

    const I = w.I(t), D = w.D(t), kick = w.kick(t);
    const inner = w.innerAt(t);
    let z = w.zoomAt(t) * S * (1 + cfg.punch * kick * (0.4 + I));
    const [camX, camY] = w.camAt(t);
    const sh = cfg.shake * kick * D * S;
    const ox = W / 2 - camX * z + Math.sin(t * 91.7) * sh, oy = this.cy - camY * z + Math.cos(t * 77.3) * sh;
    const toS = (x, y) => [ox + x * z, oy + y * z];
    const diag = Math.hypot(W, H) * 0.62 + Math.hypot(camX, camY) * z;

    // ---- rings ----
    const lw = (cfg.ringRatio - 1) * cfg.ringFill;
    const flash = new Float32Array(w.N);
    const h0 = lowerBound(w.hits.t, t - 0.3), h1 = lowerBound(w.hits.t, t + 1e-6);
    for (let i = h0; i < h1; i++) { const k = w.hits.k[i]; flash[k] = Math.max(flash[k], 1 - (t - w.hits.t[i]) / 0.3); }
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const first = Math.max(0, inner - 3);
    for (let k = first; k < w.N; k++) {
      const R = w.radius[k] * z;
      if (R * w.shape.min > diag) break;
      let alpha = cfg.depthFade ? 0.45 + 0.55 * Math.exp(-(k - inner) / cfg.depthFade) : 1;
      let sc = 1, white = flash[k] * 0.55;
      if (k < inner) { // just broke: pop and fade
        const u = (t - w.breakT[k]) / 0.28;
        if (u > 1) continue;
        alpha *= 1 - u; sc = 1 + 0.06 * u; white = 0.8 * (1 - u);
      }
      const th = w.theta(k, t), c = Math.cos(th) * R * sc, s = Math.sin(th) * R * sc;
      ctx.setTransform(c, s, -s, c, ox, oy);
      let col = this.ringColor(k, t, m);
      if (white > 0) col = mixRgb(col, light ? [255, 255, 255] : [255, 255, 255], white);
      ctx.strokeStyle = css(col, alpha);
      ctx.lineWidth = lw * (1 + 0.5 * flash[k] * (k === inner ? 1 : 0));
      ctx.stroke(this.path);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // ---- impact sparks ----
    ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
    const hs = Math.max(h0, h1 - 260);
    for (let i = hs; i < h1; i++) {
      const u = (t - w.hits.t[i]) / 0.3;
      const [sx, sy] = toS(w.hits.x[i], w.hits.y[i]);
      ctx.fillStyle = css(light ? this.ringColor(w.hits.k[i], t, m) : [255, 255, 255], 0.55 * (1 - u));
      ctx.beginPath(); ctx.arc(sx, sy, (6 + 22 * u) * S * (cfg.mode === 'escape' ? 1.6 : 1), 0, TAU); ctx.fill();
    }

    // ---- particles ----
    const P = w.parts;
    const p0 = lowerBound(P.t, t - 1.6), p1 = lowerBound(P.t, t + 1e-6);
    ctx.lineCap = 'round';
    for (let i = p0; i < p1; i++) {
      const dt = t - P.t[i];
      if (dt > P.life[i]) continue;
      const e = Math.exp(-2.4 * dt), d = (1 - e) / 2.4;
      const x = P.x[i] + P.vx[i] * d, y = P.y[i] + P.vy[i] * d;
      const vx = P.vx[i] * e, vy = P.vy[i] * e;
      const [ax, ay] = toS(x, y), [bx, by] = toS(x - vx * 0.05, y - vy * 0.05);
      const col = P.white[i] ? [255, 255, 255] : this.ringColor(P.k[i], t, m);
      ctx.strokeStyle = css(col, 1 - dt / P.life[i]);
      ctx.lineWidth = 3.2 * S;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';

    // ---- balls ----
    const ballCol = mixRgb(pal.ballRgb, this.palB ? this.palB.ballRgb : pal.ballRgb, m);
    const nb = w.ballsAt(t);
    const groups = new Map();
    const smallR = cfg.ballPx * S * (nb > 600 ? 0.7 : nb > 250 ? 0.85 : 1);
    for (let i = 1; i < nb; i++) {
      const b = w.balls[i], p = w.ballPos(b, t);
      if (!p) continue;
      const key = b.colorK;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(toS(p[0], p[1]));
    }
    for (const [k, pts] of groups) {
      const col = mixRgb(this.ringColor(k, t, m), [255, 255, 255], light ? 0 : 0.5);
      ctx.fillStyle = css(light ? mixRgb(col, [60, 40, 50], 0.35) : col);
      ctx.beginPath();
      for (const [x, y] of pts) { ctx.moveTo(x + smallR, y); ctx.arc(x, y, smallR, 0, TAU); }
      ctx.fill();
    }
    // hero + trail
    const hero = w.balls[0];
    const hp = w.ballPos(hero, t);
    if (hp) {
      const trailN = cfg.mode === 'escape' ? 26 : 16;
      let prev = toS(hp[0], hp[1]);
      for (let i = 1; i <= trailN; i++) {
        const q = w.ballPos(hero, t - i * 0.011);
        if (!q) break;
        const cur = toS(q[0], q[1]);
        const u = 1 - i / trailN;
        ctx.strokeStyle = css(this.ringColor(Math.max(0, inner), t + i * 0.02, m), u * 0.9);
        ctx.lineWidth = cfg.heroPx * S * 1.5 * u;
        ctx.beginPath(); ctx.moveTo(prev[0], prev[1]); ctx.lineTo(cur[0], cur[1]); ctx.stroke();
        prev = cur;
      }
      const [x, y] = toS(hp[0], hp[1]);
      ctx.fillStyle = cfg.mode === 'escape' && !light ? '#ffffff' : css(ballCol);
      ctx.beginPath(); ctx.arc(x, y, cfg.heroPx * S * (1 + 0.25 * kick), 0, TAU); ctx.fill();
    }

    this.bloom(t, m, light, kick);
    this.flashes(t);

    this.drawHud(t, m, light, inner, nb);
  }

  bloom(t, m, light, kick) {
    const { ctx, W, H } = this, pal = this.palA;
    const glow = ((light ? 0.6 : 1) * pal.glow * (1 - m) + (this.palB ? this.palB.glow * m : 0)) * (this.cfg.glowScale ?? 1);
    if (glow <= 0) return;
    const g1 = this.g1.getContext('2d'), g2 = this.g2.getContext('2d');
    g1.clearRect(0, 0, this.g1.width, this.g1.height); g1.filter = 'blur(3px)'; g1.drawImage(this.canvas, 0, 0, this.g1.width, this.g1.height); g1.filter = 'none';
    g2.clearRect(0, 0, this.g2.width, this.g2.height); g2.filter = 'blur(3px)'; g2.drawImage(this.g1, 0, 0, this.g2.width, this.g2.height); g2.filter = 'none';
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
    ctx.globalAlpha = Math.min(1, (light ? 0.18 : 0.55) * glow * (0.85 + 0.5 * kick));
    ctx.drawImage(this.g1, 0, 0, W, H);
    ctx.globalAlpha = Math.min(1, (light ? 0.15 : 0.6) * glow * (0.85 + 0.5 * kick));
    ctx.drawImage(this.g2, 0, 0, W, H);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }

  flashes(t) {
    const { ctx, W, H, w } = this;
    for (const td of w.dropStarts) {
      if (t >= td && t < td + 0.6) { ctx.fillStyle = `rgba(255,255,255,${this.cfg.flash * Math.exp(-(t - td) / 0.14)})`; ctx.fillRect(0, 0, W, H); }
    }
    if (t >= w.finaleT && t < w.finaleT + 1) { ctx.fillStyle = `rgba(255,255,255,${0.6 * Math.exp(-(t - w.finaleT) / 0.2)})`; ctx.fillRect(0, 0, W, H); }
  }

  text(str, x, y, size, color, { weight = '', alpha = 1, glow = 0, spacing = 0, align = 'center' } = {}) {
    const { ctx, S } = this;
    ctx.font = `${weight} ${Math.round(size * S)}px ${FONT}`.trim();
    ctx.textAlign = align; ctx.textBaseline = 'middle';
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing * S}px`;
    ctx.globalAlpha = alpha;
    if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow * S; }
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
    ctx.shadowBlur = 0; ctx.globalAlpha = 1;
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  }

  drawHud(t, m, light, inner, nb) {
    const { W, S, cfg, w, ctx } = this;
    if (cfg.mode === 'escape' && !cfg.counter) {
      if (cfg.hook) this.text(cfg.hook, W / 2, 255 * S, cfg.hook.length > 30 ? 44 : 50, light ? this.palA.textColor : '#ffffff', { glow: light ? 0 : 6 });
      if (t > w.finaleT) { // the payoff
        const u = Math.min(1, (t - w.finaleT) / 0.45), e = 1 - Math.pow(1 - u, 3);
        this.text('ESCAPED!', W / 2, this.cy, 140 * (0.55 + 0.45 * e), light ? this.palA.textColor : '#ffffff', { alpha: e, glow: light ? 0 : 36 });
      }
      return;
    }
    // soft scrim so the hook and counters stay readable over busy rings
    const sc = ctx.createLinearGradient(0, 160 * S, 0, 560 * S);
    const sCol = light ? '251,246,239' : '0,0,0';
    sc.addColorStop(0, `rgba(${sCol},0)`); sc.addColorStop(0.25, `rgba(${sCol},${light ? 0.55 : 0.5})`);
    sc.addColorStop(0.75, `rgba(${sCol},${light ? 0.55 : 0.5})`); sc.addColorStop(1, `rgba(${sCol},0)`);
    ctx.fillStyle = sc; ctx.fillRect(0, 160 * S, W, 400 * S);
    const tc = light ? this.palA.textColor : '#ffffff';
    const accent = css(this.ringColor(inner, t, m));
    const shadow = light ? 0 : 18;
    if (cfg.hook) this.text(cfg.hook, W / 2, 255 * S, cfg.hook.length > 26 ? 50 : 58, tc, { glow: shadow });
    const left = w.N - inner;
    const lastBreak = inner > 0 ? w.breakT[inner - 1] : -9;
    const pop = 1 + 0.35 * Math.exp(-(t - lastBreak) / 0.12);
    if (cfg.mode === 'swarm') {
      this.text('RINGS', W * 0.3, 335 * S, 26, tc, { alpha: 0.7, spacing: 6 });
      this.text(String(left), W * 0.3, 395 * S, 76 * pop, accent, { glow: shadow * 1.3 });
      const lastBirth = nb > 0 ? w.births[nb - 1] : -9;
      const pop2 = 1 + 0.3 * Math.exp(-(t - lastBirth) / 0.12);
      this.text('BALLS', W * 0.7, 335 * S, 26, tc, { alpha: 0.7, spacing: 6 });
      this.text(nb.toLocaleString('en-US'), W * 0.7, 395 * S, 76 * pop2, tc, { glow: shadow });
    } else {
      this.text(String(left), W / 2, 370 * S, 96 * pop, accent, { glow: shadow * 1.3 });
      this.text('RINGS LEFT', W / 2, 438 * S, 24, tc, { alpha: 0.7, spacing: 6 });
    }
    if (cfg.watermark) this.text(cfg.watermark, W / 2, 492 * S, 24, tc, { alpha: 0.45, spacing: 2 });
    if (t > w.finaleT) {
      const u = Math.min(1, (t - w.finaleT) / 0.5);
      const e = 1 - Math.pow(1 - u, 3);
      this.text(cfg.finaleText, W / 2, this.cy, 130 * (0.6 + 0.4 * e), tc, { alpha: e, glow: shadow * 2.5, weight: '' });
      if (cfg.mode === 'swarm') this.text(`${w.balls.length.toLocaleString('en-US')} balls`, W / 2, this.cy + 110 * S, 44, tc, { alpha: e * 0.85, glow: shadow });
    }
  }

  pixels() {
    return this.canvas.data(); // raw RGBA, no copy through ImageData
  }
}

module.exports = { Renderer };
