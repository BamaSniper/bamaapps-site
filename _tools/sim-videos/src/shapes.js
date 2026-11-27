// Arena shapes as polar lookup tables: r(phi), normalized so max radius = 1.
// Every shape is star-shaped around the origin, so a ray from inside hits the wall exactly once.

const TAU = Math.PI * 2;
const LUT_N = 1024;

function rayPolygon(verts, phi) {
  // distance from origin along angle phi to the polygon edge
  const dx = Math.cos(phi), dy = Math.sin(phi);
  let best = Infinity;
  for (let i = 0; i < verts.length; i++) {
    const [ax, ay] = verts[i];
    const [bx, by] = verts[(i + 1) % verts.length];
    const ex = bx - ax, ey = by - ay;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = (ax * ey - ay * ex) / den;
    const u = (ax * dy - ay * dx) / den;
    if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9 && t < best) best = t;
  }
  return best;
}

function lutFromPolygon(verts) {
  const lut = new Float64Array(LUT_N);
  for (let i = 0; i < LUT_N; i++) lut[i] = rayPolygon(verts, (i / LUT_N) * TAU);
  return lut;
}

function lutFromFn(fn) {
  const lut = new Float64Array(LUT_N);
  for (let i = 0; i < LUT_N; i++) lut[i] = fn((i / LUT_N) * TAU);
  return lut;
}

function smooth(lut, win) {
  if (win <= 0) return lut;
  const out = new Float64Array(LUT_N);
  for (let i = 0; i < LUT_N; i++) {
    let s = 0, w = 0;
    for (let j = -win; j <= win; j++) {
      const k = 1 - Math.abs(j) / (win + 1);
      s += lut[(i + j + LUT_N) % LUT_N] * k;
      w += k;
    }
    out[i] = s / w;
  }
  return out;
}

function normalize(lut) {
  let m = 0;
  for (const v of lut) m = Math.max(m, v);
  let mn = Infinity;
  for (let i = 0; i < LUT_N; i++) { lut[i] /= m; mn = Math.min(mn, lut[i]); }
  return { lut, min: mn };
}

function regular(n, rot = -Math.PI / 2) {
  const v = [];
  for (let i = 0; i < n; i++) { const a = rot + (i / n) * TAU; v.push([Math.cos(a), Math.sin(a)]); }
  return v;
}

function star(n, inner) {
  const v = [];
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i / (n * 2)) * TAU;
    const r = i % 2 ? inner : 1;
    v.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return v;
}

function heart() {
  const v = [];
  for (let i = 0; i < 400; i++) {
    const t = (i / 400) * TAU;
    const x = 16 * Math.pow(Math.sin(t), 3);
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    v.push([x, -(y - 1.5)]); // canvas y points down; shift so the origin sits mid-heart
  }
  return v;
}

const SHAPES = {
  circle:   () => lutFromFn(() => 1),
  triangle: () => smooth(lutFromPolygon(regular(3)), 6),
  square:   () => smooth(lutFromPolygon(regular(4, -Math.PI / 4)), 5),
  diamond:  () => smooth(lutFromPolygon(regular(4)), 5),
  pentagon: () => smooth(lutFromPolygon(regular(5)), 4),
  hexagon:  () => smooth(lutFromPolygon(regular(6)), 4),
  octagon:  () => smooth(lutFromPolygon(regular(8)), 3),
  star:     () => smooth(lutFromPolygon(star(5, 0.55)), 4),
  star6:    () => smooth(lutFromPolygon(star(6, 0.62)), 4),
  heart:    () => smooth(lutFromPolygon(heart()), 3),
  flower:   () => lutFromFn((p) => 1 - 0.16 * (0.5 - 0.5 * Math.cos(6 * p))),
  squircle: () => lutFromFn((p) => Math.pow(Math.pow(Math.abs(Math.cos(p)), 4) + Math.pow(Math.abs(Math.sin(p)), 4), -1 / 4)),
  gear:     () => smooth(lutFromFn((p) => 1 - 0.09 * (Math.cos(14 * p) > 0 ? 0 : 1)), 4),
  blob:     () => lutFromFn((p) => 1 + 0.07 * Math.sin(3 * p + 0.4) + 0.05 * Math.sin(5 * p + 1.3) + 0.03 * Math.sin(7 * p + 2.1)),
};

function makeShape(name) {
  const f = SHAPES[name];
  if (!f) throw new Error(`Unknown shape "${name}". Options: ${Object.keys(SHAPES).join(', ')}`);
  const { lut, min } = normalize(f());
  const shape = {
    name, lut, min,
    // radius at local angle phi (radians)
    r(phi) {
      let u = (phi / TAU) % 1; if (u < 0) u += 1;
      const x = u * LUT_N, i = Math.floor(x), fr = x - i;
      return lut[i % LUT_N] * (1 - fr) + lut[(i + 1) % LUT_N] * fr;
    },
  };
  return shape;
}

module.exports = { makeShape, SHAPES: Object.keys(SHAPES), TAU, LUT_N };
