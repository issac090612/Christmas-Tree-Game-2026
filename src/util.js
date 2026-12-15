import * as THREE from 'three';

/* ------------------------------------------------------------------ *
 *  Shared world constants — everything is authored in "globe units".
 *  The character is roughly 1 unit tall, the tree ~17, the globe 30.
 * ------------------------------------------------------------------ */
export const WORLD = {
  GLOBE_R: 15,
  GLOBE_Y: 11,
  SNOW_R: 11.86,
  WALK_LIMIT: 11.2,
  TRUNK_COLLISION: 1.65,
  EMBER_COUNT: 6,
  SPAWN: { x: 1.35, z: 8.25 },
};

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const easeInOutCubic = (t) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
export const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
export const damp = (current, target, lambda, dt) =>
  current + (target - current) * (1 - Math.exp(-lambda * dt));

/** Shortest-arc interpolation for angles. */
export function dampAngle(current, target, lambda, dt) {
  let delta = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return current + delta * (1 - Math.exp(-lambda * dt));
}

/** Deterministic, fast PRNG. */
export function makeRNG(seed = 1337) {
  let s = seed >>> 0;
  return function rng() {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(ix, iy, seed = 0) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const mod = (n, m) => ((n % m) + m) % m;
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** Value noise with optional integer period so textures tile seamlessly. */
export function pnoise(x, y, px = 0, py = 0, seed = 0) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const x0 = px ? mod(xi, px) : xi;
  const x1 = px ? mod(xi + 1, px) : xi + 1;
  const y0 = py ? mod(yi, py) : yi;
  const y1 = py ? mod(yi + 1, py) : yi + 1;
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  const u = fade(xf);
  const v = fade(yf);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

/** Tile-able fractal noise. fx / fy are integer lattice periods. */
export function tileFbm(u, v, fx, fy, seed = 0, octaves = 4, gain = 0.5) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let px = fx;
  let py = fy;
  let f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * pnoise(u * fx * f, v * fy * f, px, py, seed + o * 131);
    norm += amp;
    amp *= gain;
    f *= 2;
    px *= 2;
    py *= 2;
  }
  return sum / norm;
}

export function fbm(x, y, seed = 0, octaves = 4, gain = 0.5) {
  return tileFbm(x, y, 64, 64, seed, octaves, gain);
}

/** Height of the snow surface (also the walkable ground) in globe-local space. */
export function snowHeight(x, z) {
  const r = Math.hypot(x, z);
  const theta = Math.atan2(z, x);
  let h =
    0.075 * Math.sin(x * 0.85 + 0.4) * Math.cos(z * 0.95 - 0.2) +
    0.045 * Math.sin((x + z) * 1.6 + 1.2) +
    0.03 * Math.cos((x - z) * 2.3);
// soft drift around the foot of the fir
  h += 0.34 * Math.exp(-(r * r) / (2.7 * 2.7));
  // the snow climbs the inside of the glass at the edges
  const t = clamp((r - 8.4) / (WORLD.SNOW_R - 8.4), 0, 1);
  h += Math.pow(t, 2.2) * (1.78 + 0.07 * Math.sin(theta * 6 + 1.3) + 0.04 * Math.sin(theta * 11 + 0.4));
  return h;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();

/** Smooth-minimum corner normal of the snow field (approximate, cheap). */
export function snowNormal(x, z, out = new THREE.Vector3()) {
  const e = 0.12;
  const hL = snowHeight(x - e, z);
  const hR = snowHeight(x + e, z);
  const hD = snowHeight(x, z - e);
  const hU = snowHeight(x, z + e);
  return out.set(hL - hR, 2 * e, hD - hU).normalize();
}

export { _v1, _v2, _v3 };
