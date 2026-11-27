#!/usr/bin/env node
// Beat-synced satisfying-sim video generator.
// Usage examples are in README.md. Quick start:
//   node make-video.js --audio track.mp3 --start 30 --mode swarm --palette asmr
//   node make-video.js --bpm 128 --duration 66 --batch 5          (silent, add the sound in TikTok)

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync, fork } = require('child_process');
const { analyze, synthetic } = require('./src/audio');
const { resolve } = require('./src/variation');
const { makeShape, SHAPES } = require('./src/shapes');
const { PALETTES } = require('./src/palettes');
const { buildWorld } = require('./src/sim');
const { buildEraser } = require('./src/eraser');
const { buildFill } = require('./src/fill');
const { buildMultiply } = require('./src/multiply');
const BUILDERS = { eraser: buildEraser, fill: buildFill, multiply: buildMultiply };
const build = (cfg, bm) => (BUILDERS[cfg.mode] ? BUILDERS[cfg.mode](cfg, bm) : buildWorld(cfg, bm, makeShape(cfg.shape)));
const { Renderer } = require('./src/render');

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) o[k] = true;
    else { o[k] = next; i++; }
  }
  return o;
}

function probeDuration(file) {
  return parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString());
}

function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

function runFfmpeg(args) {
  return new Promise((res, rej) => {
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = ''; p.stderr.on('data', (d) => (err += d));
    p.on('close', (c) => (c === 0 ? res() : rej(new Error(err.slice(-2000)))));
  });
}

// ---------------- worker: render a frame range to a video segment ----------------
async function worker(jobFile, from, to, outFile) {
  const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
  const bm = { ...job.bm, intensity: Float32Array.from(job.bm.intensity), drop: Float32Array.from(job.bm.drop), spec: job.bm.spec ? Float32Array.from(job.bm.spec) : null };
  const world = build(job.cfg, bm);
  const r = new Renderer(world, { scale: job.scale });
  const ff = spawn('ffmpeg', [
    '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${r.W}x${r.H}`, '-r', String(job.fps), '-i', 'pipe:0',
    '-c:v', 'libx264', '-preset', job.preview ? 'veryfast' : 'medium', '-crf', job.preview ? '24' : '18',
    '-pix_fmt', 'yuv420p', '-threads', '2', outFile,
  ], { stdio: ['pipe', 'ignore', 'inherit'] });
  for (let f = from; f < to; f++) {
    r.draw(f / job.fps);
    const px = r.pixels();
    if (!ff.stdin.write(Buffer.from(px.buffer, px.byteOffset, px.byteLength))) await new Promise((ok) => ff.stdin.once('drain', ok));
    if (process.send && (f - from) % 30 === 0) process.send({ done: f - from });
  }
  ff.stdin.end();
  await new Promise((ok, bad) => ff.on('close', (c) => (c === 0 ? ok() : bad(new Error('ffmpeg failed')))));
  if (process.send) process.send({ done: to - from, finished: true });
}

// ---------------- main ----------------
async function renderOne(o, seed, outDir) {
  const fps = o.preview ? 30 : Number(o.fps || 60);
  const scale = o.preview ? 0.5 : 1;
  let bm, audioStart = Number(o.start || 0), duration;
  if (o.audio) {
    const total = probeDuration(o.audio) - audioStart;
    duration = Number(o.duration || Math.min(total, 70));
    if (duration > total) duration = total;
    if (duration < 61 && !o.allowShort) throw new Error(`Only ${duration.toFixed(1)}s of audio after --start. Videos need to be over 60s (pass --allow-short to ignore).`);
    process.stdout.write(`Analyzing ${path.basename(o.audio)} ... `);
    bm = analyze(o.audio, { start: audioStart, duration, bpm: Number(o.bpm || 0), offset: o.offset !== undefined ? Number(o.offset) : null });
    console.log(`${bm.bpm.toFixed(1)} BPM, ${bm.beats.length} beats, drops at ${dropList(bm)}`);
  } else {
    duration = Number(o.duration || 66);
    bm = synthetic({ bpm: Number(o.bpm || 128), offset: Number(o.offset || 0), duration, dropsSpec: o.drops || '' });
    console.log(`Silent render on a ${bm.bpm} BPM grid, drops at ${dropList(bm)}`);
  }
  const cfg = resolve({
    seed, mode: o.mode, palette: o.palette, dropPalette: o.dropPalette, shape: o.shape,
    rings: o.rings ? Number(o.rings) : 0, maxBalls: o.maxBalls ? Number(o.maxBalls) : 0,
    hook: o.hook === true ? '' : o.hook, duration, watermark: o.watermark, battle: o.battle, teams: o.teams, obstacle: o.obstacle, cta: o.cta, label: o.label,
  });
  cfg.fps = fps;
  const name = o.name || `${cfg.mode}-${cfg.shape}-${cfg.palette}-s${seed}`;
  console.log(`\n▶ ${name}\n  mode=${cfg.mode} shape=${cfg.shape} palette=${cfg.palette} → drop=${cfg.dropPalette || 'none'} rings=${cfg.rings} rotation=${cfg.rotation} bg=${cfg.background}\n  hook="${cfg.hook}"`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'simvid-'));
  const job = {
    cfg, scale, fps, preview: !!o.preview,
    bm: { ...bm, intensity: Array.from(bm.intensity), drop: Array.from(bm.drop), spec: bm.spec ? Array.from(bm.spec, (v) => Math.round(v * 1000) / 1000) : null },
  };
  const jobFile = path.join(tmp, 'job.json');
  fs.writeFileSync(jobFile, JSON.stringify(job));

  // quick plan check + cover image
  const world = build(cfg, bm);
  console.log(`  planned: ${world.stats.hits} beat-synced hits, ${cfg.rings} rings, finale at ${world.finaleT.toFixed(1)}s`);
  const coverR = new Renderer(world, { scale: 1 });
  const coverT = world.dropStarts.length ? world.dropStarts[0] + 1.2 : duration * 0.4;
  coverR.draw(coverT);
  const coverFile = path.join(outDir, `${name}_cover.jpg`);
  fs.writeFileSync(coverFile, coverR.canvas.toBuffer('image/jpeg', 92));

  const frames = Math.round(duration * fps);
  const nW = Math.max(1, Number(o.workers || os.cpus().length));
  const per = Math.ceil(frames / nW);
  const segs = [];
  const doneBy = new Array(nW).fill(0); const t0 = Date.now();
  await Promise.all(Array.from({ length: nW }, (_, i) => {
    const from = i * per, to = Math.min(frames, from + per);
    if (from >= to) return null;
    const seg = path.join(tmp, `seg${String(i).padStart(2, '0')}.mp4`); segs.push(seg);
    return new Promise((ok, bad) => {
      const c = fork(__filename, ['--worker', jobFile, String(from), String(to), seg]);
      c.on('message', (m) => { doneBy[i] = m.done; progress(doneBy.reduce((a, b) => a + b, 0), frames, t0); });
      c.on('exit', (code) => (code === 0 ? ok() : bad(new Error(`worker ${i} exited ${code}`))));
    });
  }));
  process.stdout.write('\n');
  segs.sort();
  const list = path.join(tmp, 'list.txt');
  fs.writeFileSync(list, segs.map((s) => `file '${s}'`).join('\n'));
  const silentFile = path.join(outDir, `${name}${o.audio && !o.silent ? '_silent' : ''}.mp4`);
  await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', silentFile]);
  const outputs = [silentFile];
  if (o.audio && !o.silent) {
    const withAudio = path.join(outDir, `${name}.mp4`);
    await runFfmpeg(['-y', '-i', silentFile, '-ss', String(audioStart), '-t', String(duration), '-i', o.audio,
      '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-shortest', '-movflags', '+faststart', withAudio]);
    outputs.unshift(withAudio);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`  ✓ ${outputs.map((f) => path.relative(process.cwd(), f)).join('\n  ✓ ')}\n  ✓ ${path.relative(process.cwd(), coverFile)}  (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  return { name, cfg, outputs, cover: coverFile };
}

function dropList(bm) {
  const out = []; let start = null;
  for (let i = 0; i < bm.drop.length; i++) {
    if (bm.drop[i] > 0.5 && start === null) start = i / 100;
    if ((bm.drop[i] <= 0.5 || i === bm.drop.length - 1) && start !== null) { out.push(`${start.toFixed(1)}-${(i / 100).toFixed(1)}s`); start = null; }
  }
  return out.join(', ') || 'none';
}

function progress(done, total, t0) {
  const el = (Date.now() - t0) / 1000, pct = done / total;
  const eta = pct > 0 ? el / pct - el : 0;
  process.stdout.write(`\r  rendering ${(pct * 100).toFixed(0).padStart(3)}%  ${done}/${total} frames  ~${eta.toFixed(0)}s left   `);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === '--worker') return worker(argv[1], Number(argv[2]), Number(argv[3]), argv[4]);
  const o = parseArgs(argv);
  if (o.list || o.help) {
    console.log('Palettes:');
    for (const p of Object.values(PALETTES)) console.log(`  ${p.name.padEnd(18)} ${p.mood.padEnd(5)} drop→ ${p.drop}`);
    console.log('  (or use a mood: --palette neon | asmr | luxe | random)');
    console.log(`Shapes: ${SHAPES.join(', ')}, random`);
    console.log('Modes: multiply, eraser, escape, fill, swarm, random');
    console.log(`Obstacles (multiply): ${require('./src/multiply').OBSTACLES.join(', ')}`);
    return;
  }
  const outDir = path.resolve(o.out || 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const batch = Number(o.batch || 1);
  const seed0 = o.seed !== undefined ? Number(o.seed) : Math.floor(Math.random() * 100000);
  const results = [];
  for (let i = 0; i < batch; i++) results.push(await renderOne(o, seed0 + i, outDir));
  if (batch > 1) console.log(`\nDone: ${results.length} videos in ${path.relative(process.cwd(), outDir) || '.'}`);
}

main().catch((e) => { console.error('\n' + (e.stack || e.message)); process.exit(1); });
