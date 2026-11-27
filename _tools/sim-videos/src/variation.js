// Turns a seed (plus any CLI overrides) into a full set of creative choices,
// so every seed is a different-looking video.

const { rng } = require('./sim');
const { PALETTES, byMood } = require('./palettes');
const { SHAPES } = require('./shapes');

const HOOKS = {
  swarm: [
    'Can 1 ball break {N} rings?',
    '1 ball vs {N} rings',
    'Every ring = more balls',
    'Wait for the drop...',
    'How many balls at the end?',
    'This gets out of hand',
  ],
  escape: [
    'Will the ball escape {N} rings?',
    'Will the ball escape {N} rings?',
    'Can the ball escape {N} rings?',
    'Will it escape all {N} rings?',
  ],
  eraser: ['', '', '', 'Wait for the end', 'Watch till 0', 'Can it clear {N} rings?'],
};
const FINALE = { swarm: ['FREE', 'SWARM!', 'ESCAPED'], escape: ['ESCAPED', 'FREE', 'OUT!'], eraser: [''] };

function resolve(opts) {
  const seed = opts.seed;
  const R = rng(seed);
  // eraser and escape follow the reference formats; swarm is opt-in (--mode swarm)
  const mode = opts.mode && opts.mode !== 'random' ? opts.mode : R.pick(['eraser', 'eraser', 'escape']);
  if (!['eraser', 'escape', 'swarm'].includes(mode)) throw new Error(`Unknown mode "${mode}". Options: eraser, escape, swarm`);

  let palette = opts.palette;
  if (!palette || palette === 'random') palette = R.pick(Object.keys(PALETTES));
  else if (['neon', 'asmr', 'luxe'].includes(palette)) palette = R.pick(byMood(palette));
  if (!PALETTES[palette]) throw new Error(`Unknown palette "${palette}". Run with --list to see them.`);

  let dropPalette = opts.dropPalette;
  if (dropPalette === undefined || dropPalette === 'auto') dropPalette = PALETTES[palette].drop;
  else if (dropPalette === 'none' || dropPalette === 'same') dropPalette = null;
  else if (['neon', 'asmr', 'luxe'].includes(dropPalette)) dropPalette = R.pick(byMood(dropPalette).filter((p) => p !== palette));
  if (dropPalette && !PALETTES[dropPalette]) throw new Error(`Unknown drop palette "${dropPalette}"`);

  const shapePool = mode !== 'swarm'
    ? ['circle']
    : ['circle', 'circle', 'hexagon', 'triangle', 'square', 'diamond', 'pentagon', 'octagon', 'star', 'star6', 'heart', 'flower', 'squircle', 'gear', 'blob'];
  let shape = opts.shape && opts.shape !== 'random' ? opts.shape : R.pick(shapePool);
  if (!SHAPES.includes(shape)) throw new Error(`Unknown shape "${shape}". Options: ${SHAPES.join(', ')}`);

  const rings = opts.rings || (mode === 'swarm' ? R.pick([60, 80, 100, 120]) : mode === 'eraser' ? R.pick([500, 750, 1000, 1000]) : R.pick([50, 75, 100, 100]));
  // Non-circular rings must turn together (or twist gradually) or the nesting turns into a tangle.
  // Counter-rotating patterns only read well on circles, where the gaps show the motion.
  const rotation = shape !== 'circle' ? R.pick(['uniform', 'spiral'])
    : mode === 'swarm' ? R.pick(['still', 'uniform']) : R.pick(['uniform', 'uniform', 'spiral']);
  const hookT = R.pick(HOOKS[mode]);
  const hook = opts.hook !== undefined ? opts.hook : hookT.replace('{N}', rings);

  const cfg = {
    mode, seed, palette, dropPalette, shape, rings, rotation, hook,
    duration: opts.duration,
    endcardDur: 0,
    finaleHold: 3.2,
    ringRatio: mode === 'swarm' ? R.pick([1.022, 1.026, 1.03]) : R.pick([1.03, 1.036, 1.045]),
    ringFill: R.pick([0.35, 0.5, 0.62, 0.75]),
    twist: R.pick([0, 0.04, 0.09, 0.15]),
    spin: (shape === 'circle' && mode === 'swarm' ? 0.2 : R.range(0.25, 0.7)) * (R() < 0.5 ? -1 : 1),
    gap: mode === 'escape' ? R.pick([0.4, 0.5, 0.62]) : 0,
    minDt: 0.09, maxDt: 2.6,
    speed: R.range(0.85, 1.15),
    jitter: R.range(0.2, 0.45),
    maxBalls: opts.maxBalls || R.pick([1000, 1500, 2000]),
    growth: R.range(1.6, 2.1),
    dropMultiplier: R.range(1.09, 1.14),
    heroPx: mode === 'escape' ? 19 : 15,
    ballPx: 9,
    screenR0: mode === 'swarm' ? 280 : 700,
    screenR1: mode === 'swarm' ? 460 : 700,
    follow: 0.92,
    centerY: mode === 'swarm' ? 0.53 : 0.55,
    colorMode: R.pick(['gradient', 'gradient', 'bands']),
    colorCycles: R.pick([1, 1.5, 2, 3]),
    drift: R.range(0.02, 0.08) * (R() < 0.5 ? -1 : 1),
    depthFade: mode === 'swarm' ? R.pick([0, 20, 40]) : 0,
    background: R.pick(['plain', 'stars', 'rays', 'dots']),
    punch: R.range(0.015, 0.035),
    shake: R.range(4, 10),
    finaleText: R.pick(FINALE[mode]),
    watermark: opts.watermark || '',
    counter: !!opts.counter,
    flash: 0.5,
  };
  if (mode === 'escape') Object.assign(cfg, {
    // thick, tightly packed rainbow rings with small staggered gaps, tight follow-cam, flat look
    ringRatio: R.pick([1.026, 1.03, 1.034]), ringFill: R.pick([0.78, 0.84, 0.88]),
    twist: R.pick([0.05, 0.08, 0.12, 0.18]), spin: R.range(0.5, 0.9) * (R() < 0.5 ? -1 : 1),
    gap: R.pick([0.32, 0.4, 0.48]), colorMode: 'gradient', colorCycles: R.pick([3, 4, 5]), glowScale: 0.22,
    background: 'plain', depthFade: 0, heroPx: 13, screenR0: 820, screenR1: 820, centerY: 0.5,
    shake: 0, punch: R.range(0.008, 0.015), flash: 0.18,
  });
  if (mode === 'eraser') Object.assign(cfg, {
    coreR: R.pick([125, 135, 145]), coreLine: R.pick([9, 11, 13]), firstGap: R.pick([14, 20, 26]), outerR: 1180, ringSpacing: R.pick([6, 7, 8]),
    ringFill: R.pick([0.42, 0.5, 0.58]), colorMode: R.pick(['gradient', 'gradient', 'bands']), colorCycles: R.pick([0.7, 1, 1, 1.5]), glowScale: 0.45,
    drift: R.range(0.01, 0.05) * (R() < 0.5 ? -1 : 1),
    heroPx: 9, centerY: 0.5, speed: R.range(0.9, 1.2), jitter: R.range(0.25, 0.5),
    blastSpeed: R.range(2200, 3400), blastWidth: R.range(0.12, 0.2), bandSpan: R.pick([1, 2]), beamBase: R.range(30, 55), beamGrow: R.range(240, 400), beamLife: R.range(0.35, 0.55),
    killFrac: R.pick([0.55, 0.65, 0.75]), preFinale: R.range(0.9, 0.97),
    background: R.pick(['plain', 'plain', 'stars']), shake: R.range(2, 6), punch: R.range(0.006, 0.014), flash: 0.25,
  });
  return cfg;
}

module.exports = { resolve };
