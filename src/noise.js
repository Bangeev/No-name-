// Seeded random + small value-noise helpers used for procedural generation.
export function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = t + Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hash3(x, y, z) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 1440670441)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}
const H = (x, y, z, s) => (hash3(x + s * 7919, y - s * 131, z) & 0xffffff) / 0xffffff;
const lerp = (a, b, t) => a + (b - a) * t;
export function noise3(x, y, z, s = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  return lerp(
    lerp(lerp(H(xi, yi, zi, s), H(xi + 1, yi, zi, s), u), lerp(H(xi, yi + 1, zi, s), H(xi + 1, yi + 1, zi, s), u), v),
    lerp(lerp(H(xi, yi, zi + 1, s), H(xi + 1, yi, zi + 1, s), u), lerp(H(xi, yi + 1, zi + 1, s), H(xi + 1, yi + 1, zi + 1, s), u), v),
    w);
}
export function fbm3(x, y, z, oct = 4, s = 0) {
  let v = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { v += a * noise3(x * f, y * f, z * f, s + i); n += a; a *= 0.5; f *= 2.03; }
  return v / n;
}
