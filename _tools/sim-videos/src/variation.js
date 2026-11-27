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
  multiply: ['One ball. For now.', 'The first catch changes everything', 'Wait for the explosion...', 'Watch it multiply', 'It only takes one', 'Wait till it pops'],
  fill: ['Let it all go', 'Wait till it fills up', 'Can it fill the circle?', 'So satisfying...', 'Wait for it...'],
  battle: ['Which color wins?', 'Pick a side', 'Who fills it first?', 'Comment your winner'],
};
const TEAM_COLORS = {
  PINK: '#ff2d95', BLUE: '#2f8cff', RED: '#ff3b3b', GREEN: '#2ee86b', PURPLE: '#a24bff', YELLOW: '#ffd60a',
  ORANGE: '#ff8a1f', CYAN: '#19e3ff', WHITE: '#f4f4f8', BLACK: '#3a3a44', GOLD: '#ffc93c', MINT: '#7dffcf',
};
const TEAM_PAIRS = [['PINK', 'BLUE'], ['RED', 'BLUE'], ['PURPLE', 'YELLOW'], ['ORANGE', 'CYAN'], ['GREEN', 'PINK'], ['GOLD', 'PURPLE']];
const FINALE = { swarm: ['FREE', 'SWARM!', 'ESCAPED'], escape: ['ESCAPED', 'FREE', 'OUT!'], eraser: [''], fill: [''], multiply: [''] };

function resolve(opts) {
  const seed = opts.seed;
  const R = rng(seed);
  // eraser and escape follow the reference formats; swarm is opt-in (--mode swarm)
  const mode = opts.mode && opts.mode !== 'random' ? opts.mode : R.pick(['multiply', 'multiply', 'multiply', 'eraser', 'escape', 'fill']);
  if (!['multiply', 'eraser', 'escape', 'fill', 'swarm'].includes(mode)) throw new Error(`Unknown mode "${mode}". Options: multiply, eraser, escape, fill, swarm`);
  const battle = mode === 'fill' && (opts.battle !== undefined ? !!opts.battle : R() < 0.4);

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
  const hookT = R.pick(HOOKS[battle ? 'battle' : mode]);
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
    finaleText: R.pick((FINALE[mode] || [''])),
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
    shake: 0, punch: R.range(0.008, 0.015), flash: 0.18, finaleHold: 4.3,
  });
  if (mode === 'multiply') {
    const pr = R.pick([2.2, 2.5, 2.8, 3.2]), arenaR = 470;
    const target = Math.round((0.8 * Math.pow(arenaR / pr, 2)) / 1000) * 1000;
    Object.assign(cfg, {
      obstacle: opts.obstacle || R.pick(['bracket', 'fan3', 'fan3', 'fan2', 'cross', 'bar', 'boxes']),
      arenaR, particleR: pr, target, overshoot: R.range(1.22, 1.35),
      minCatchT: R.range(2, 3.5), maxCatchT: R.range(5, 7), pressureTime: R.range(5, 7), growth: R.range(1.15, 1.45), doubleEvery: R.pick([1, 1, 2]), burstCap: R.pick([256, 512, 1024]),
      ballSpeed: R.range(800, 1100), gravity: R.pick([1400, 1900, 2400]), restitution: 0.93, splitV: R.range(120, 260),
      damping: 0.998, stiff: 0.8, substeps: 4,
      rpm0: R.range(8, 14), rpm1: R.range(26, 40), rpmBoost: R.range(4, 9), dir: R() < 0.5 ? -1 : 1,
      colorBy: 'birth', hueSpeed: R.range(0.06, 0.12), centerY: 0.5,
      cta: opts.cta || '', bladeLabel: opts.label || '',
      glowScale: 0.55, shake: 0, punch: 0, flash: 0.25, background: R.pick(['plain', 'plain', 'stars']),
    });
  }
  if (mode === 'fill') {
    const cannons = battle ? 2 : R.pick([2, 2, 3]);
    let names = typeof opts.teams === 'string' ? opts.teams.split(',').map((x) => x.trim().toUpperCase()).slice(0, 2) : null;
    const pair = R.pick(TEAM_PAIRS);
    if (!names || names.length < 2) names = pair;
    // a team named after a color gets that color; anything else (countries, LIKE/FOLLOW...) uses the pair's colors
    const teamHex = names.map((nm, i) => TEAM_COLORS[nm] || TEAM_COLORS[pair[i]]);
    Object.assign(cfg, {
      battle, cannons, teamNames: battle ? names : null, teamHex: battle ? teamHex : null,
      // the lead swings with the music; winner decided by the seed
      battleSwing: R.range(0.14, 0.22), battleFreq: R.range(0.07, 0.13), battlePhase: R() * Math.PI * 2, battleBias: R.range(0.03, 0.06) * (R() < 0.5 ? -1 : 1),
      arenaR: R.pick([440, 460, 480]), particleR: R.pick([5, 5.5, 6, 7]), fillFrac: R.range(0.74, 0.8),
      armLen: R.range(0.55, 0.8), armSpin: R.range(0.5, 1.0),
      armDir: Array.from({ length: cannons }, (_, i) => (i % 2 ? -1 : 1)), armMul: Array.from({ length: cannons }, () => R.range(0.7, 1.3)),
      armPhase: Array.from({ length: cannons }, (_, i) => (i / cannons) * Math.PI * 2 + R.range(-0.3, 0.3)),
      aimTwist: Array.from({ length: cannons }, () => R.range(-0.5, 0.5)), spread: R.range(0.08, 0.2),
      sprayV: R.range(550, 900), gravity: R.pick([1400, 1800, 2200]), damping: 0.995, stiff: 0.85, substeps: 6,
      hueSpeed: R.range(0.012, 0.03), showFill: R() < 0.5, centerY: 0.53,
      glowScale: 0.7, shake: 0, punch: 0, flash: 0.3, background: R.pick(['plain', 'plain', 'stars']),
    });
  }
  if (mode === 'eraser') Object.assign(cfg, {
    coreR: R.pick([125, 135, 145]), coreLine: R.pick([9, 11, 13]), firstGap: R.pick([14, 20, 26]), outerR: 1180, ringSpacing: R.pick([6, 7, 8]),
    ringFill: R.pick([0.42, 0.5, 0.58]), colorMode: 'gradient', colorCycles: R.pick([0.7, 1, 1, 1.5]), glowScale: 0.45,
    drift: R.range(0.01, 0.05) * (R() < 0.5 ? -1 : 1),
    heroPx: 9, centerY: 0.5, speed: R.range(0.9, 1.2), jitter: R.range(0.25, 0.5),
    blastSpeed: R.range(2200, 3400), blastWidth: R.range(0.12, 0.2), bandSpan: R.pick([1, 2]), beamBase: R.range(30, 55), beamGrow: R.range(240, 400), beamLife: R.range(0.35, 0.55),
    killFrac: R.pick([0.55, 0.65, 0.75]), preFinale: R.range(0.9, 0.97),
    background: R.pick(['plain', 'plain', 'stars']), shake: R.range(2, 6), punch: R.range(0.006, 0.014), flash: 0.25,
  });
  return cfg;
}

module.exports = { resolve };
