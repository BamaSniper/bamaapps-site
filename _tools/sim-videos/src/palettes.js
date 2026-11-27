// Color moods. Each palette:
//   bg      [inner, outer] radial background
//   rings   color stops the rings cycle through
//   ball    core color of the balls
//   glow    bloom strength (0..1.2). Neon is high, ASMR is soft.
//   light   true for light backgrounds (bloom is blended softly instead of added)
//   drop    palette it flips to when the drop hits (can be overridden on the CLI)

const P = {
  // ---------- NEON ----------
  'neon-rainbow':   { mood: 'neon', bg: ['#0b0b12', '#000000'], rings: ['#ff2d55', '#ff9f0a', '#ffd60a', '#32d74b', '#00e5ff', '#5e5ce6', '#bf5af2'], ball: '#ffffff', glow: 1.0, drop: 'neon-ice' },
  'neon-synthwave': { mood: 'neon', bg: ['#1a0b2e', '#05010d'], rings: ['#ff2a6d', '#d300c5', '#7a04eb', '#05d9e8', '#ff6c11'], ball: '#ffffff', glow: 1.1, drop: 'neon-sunset' },
  'neon-toxic':     { mood: 'neon', bg: ['#06140a', '#000000'], rings: ['#b6ff00', '#39ff14', '#00ffa3', '#00e1ff', '#d4ff3a'], ball: '#f4fff0', glow: 1.1, drop: 'neon-synthwave' },
  'neon-sunset':    { mood: 'neon', bg: ['#1c0612', '#050003'], rings: ['#ff006e', '#fb5607', '#ffbe0b', '#ff4d6d', '#c9184a'], ball: '#fff4e0', glow: 1.0, drop: 'neon-ice' },
  'neon-ice':       { mood: 'neon', bg: ['#04101c', '#000208'], rings: ['#e0fbff', '#7df9ff', '#00b4ff', '#4361ee', '#a0c4ff'], ball: '#ffffff', glow: 1.15, drop: 'neon-sunset' },
  'neon-lava':      { mood: 'neon', bg: ['#170300', '#000000'], rings: ['#ff1e00', '#ff5e00', '#ffae00', '#ff0054', '#ffd000'], ball: '#fff1d6', glow: 1.1, drop: 'neon-ice' },
  'neon-galaxy':    { mood: 'neon', bg: ['#0d0620', '#010004'], rings: ['#7b2ff7', '#f107a3', '#00c2ff', '#9d4edd', '#ff4ecd'], ball: '#ffffff', glow: 1.05, drop: 'neon-toxic' },
  'neon-magenta':   { mood: 'neon', bg: ['#190514', '#020002'], rings: ['#ff2fa8', '#ff5fbf', '#ffc23a', '#ff8a3d', '#e8178a'], ball: '#ffffff', glow: 1.0, drop: 'neon-toxic' },

  // ---------- ASMR (soft, calm, pastel) ----------
  'asmr-pastel':       { mood: 'asmr', bg: ['#1d1a2e', '#0e0c18'], rings: ['#ffc8dd', '#ffd6a5', '#fdffb6', '#caffbf', '#9bf6ff', '#a0c4ff', '#bdb2ff'], ball: '#fffaf5', glow: 0.55, drop: 'neon-rainbow' },
  'asmr-cotton-candy': { mood: 'asmr', bg: ['#1f1830', '#0f0b1a'], rings: ['#ffafcc', '#ffc8dd', '#cdb4db', '#bde0fe', '#a2d2ff'], ball: '#ffffff', glow: 0.6, drop: 'neon-synthwave' },
  'asmr-matcha':       { mood: 'asmr', bg: ['#132119', '#08110c'], rings: ['#cfe1b9', '#b5c99a', '#e9f5db', '#97a97c', '#dde5b6'], ball: '#fbfff5', glow: 0.45, drop: 'neon-toxic' },
  'asmr-peach':        { mood: 'asmr', bg: ['#2a1a1a', '#140c0c'], rings: ['#ffcdb2', '#ffb4a2', '#e5989b', '#fde2e4', '#ffd7ba'], ball: '#fff8f2', glow: 0.5, drop: 'neon-sunset' },
  'asmr-lavender':     { mood: 'asmr', bg: ['#1c1730', '#0c0a17'], rings: ['#e0c3fc', '#c8b6ff', '#b8c0ff', '#ffd6ff', '#bbd0ff'], ball: '#ffffff', glow: 0.55, drop: 'neon-galaxy' },
  'asmr-ocean':        { mood: 'asmr', bg: ['#0d1f26', '#050e12'], rings: ['#a8e6cf', '#88d8c0', '#b8f2e6', '#aed9e0', '#cdeac0'], ball: '#f7fffd', glow: 0.5, drop: 'neon-ice' },
  'asmr-cream':        { mood: 'asmr', light: true, bg: ['#fbf6ef', '#efe4d6'], rings: ['#f4acb7', '#ffcad4', '#9d8189', '#d8e2dc', '#ffe5d9', '#b5c7d3'], ball: '#5a4a52', glow: 0.25, text: '#3b2f35', drop: 'neon-magenta' },
  'asmr-sorbet':       { mood: 'asmr', light: true, bg: ['#fff7f9', '#f6e6ee'], rings: ['#ff99c8', '#fcf6bd', '#d0f4de', '#a9def9', '#e4c1f9'], ball: '#4a3f55', glow: 0.25, text: '#3a3046', drop: 'neon-rainbow' },

  // ---------- LUXE / OTHER ----------
  'mono-pearl': { mood: 'luxe', bg: ['#111114', '#000000'], rings: ['#ffffff', '#d9d9e3', '#f2e9ff', '#e3fbff', '#c8c8d4'], ball: '#ffffff', glow: 0.9, drop: 'neon-rainbow' },
  'gold-luxe':  { mood: 'luxe', bg: ['#14100a', '#000000'], rings: ['#ffd97d', '#f5b841', '#fff1c1', '#c9a227', '#ffe8a3'], ball: '#fffaf0', glow: 0.9, drop: 'neon-lava' },
  'holo':       { mood: 'luxe', bg: ['#101018', '#030306'], rings: ['#ffd1ff', '#c2f0ff', '#d6ffd6', '#fff3c2', '#e0d1ff', '#c2fff4'], ball: '#ffffff', glow: 0.85, drop: 'neon-galaxy' },
};

function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function prepare(p) {
  return {
    ...p,
    ringsRgb: p.rings.map(hexToRgb),
    ballRgb: hexToRgb(p.ball),
    textColor: p.text || '#ffffff',
  };
}

const PALETTES = Object.fromEntries(Object.entries(P).map(([k, v]) => [k, prepare({ name: k, ...v })]));

function byMood(mood) {
  return Object.values(PALETTES).filter((p) => p.mood === mood).map((p) => p.name);
}

module.exports = { PALETTES, byMood, hexToRgb };
