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
    '{N} rings. 1 ball.',
    'Can it escape all {N}?',
    'Wait for the drop...',
    'It speeds up on the drop',
  ],
};
const FINALE = { swarm: ['FREE', 'SWARM!', 'ESCAPED'], escape: ['ESCAPED', 'FREE', 'OUT!'] };

function resolve(opts) {
  const seed = opts.seed;
  const R = rng(seed);
  const mode = opts.mode && opts.mode !== 'random' ? opts.mode : R.pick(['swarm', 'swarm', 'escape']);

  let palette = opts.palette;
  if (!palette || palette === 'random') palette = R.pick(Object.keys(PALETTES));
  else if (['neon', 'asmr', 'luxe'].includes(palette)) palette = R.pick(byMood(palette));
  if (!PALETTES[palette]) throw new Error(`Unknown palette "${palette}". Run with --list to see them.`);

  let dropPalette = opts.dropPalette;
  if (dropPalette === undefined || dropPalette === 'auto') dropPalette = PALETTES[palette].drop;
  else if (dropPalette === 'none' || dropPalette === 'same') dropPalette = null;
  else if (['neon', 'asmr', 'luxe'].includes(dropPalette)) dropPalette = R.pick(byMood(dropPalette).filter((p) => p !== palette));
  if (dropPalette && !PALETTES[dropPalette]) throw new Error(`Unknown drop palette "${dropPalette}"`);

  const shapePool = mode === 'escape'
    ? ['circle', 'circle', 'hexagon', 'octagon', 'squircle', 'flower', 'blob', 'heart', 'star6']
    : ['circle', 'circle', 'hexagon', 'triangle', 'square', 'diamond', 'pentagon', 'octagon', 'star', 'star6', 'heart', 'flower', 'squircle', 'gear', 'blob'];
  let shape = opts.shape && opts.shape !== 'random' ? opts.shape : R.pick(shapePool);
  if (!SHAPES.includes(shape)) throw new Error(`Unknown shape "${shape}". Options: ${SHAPES.join(', ')}`);

  const rings = opts.rings || (mode === 'swarm' ? R.pick([60, 80, 100, 120]) : R.pick([50, 60, 75, 100]));
  // Non-circular rings must turn together (or twist gradually) or the nesting turns into a tangle.
  // Counter-rotating patterns only read well on circles, where the gaps show the motion.
  const rotation = shape !== 'circle' ? R.pick(['uniform', 'spiral'])
    : mode === 'swarm' ? R.pick(['still', 'uniform']) : R.pick(['uniform', 'alternate', 'spiral', 'wave', 'random']);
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
  };
  return cfg;
}

module.exports = { resolve };
