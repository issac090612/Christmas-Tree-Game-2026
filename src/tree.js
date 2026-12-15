import * as THREE from 'three';
import { clamp, lerp, makeRNG, snowHeight } from './util.js';
import {
  createBarkMaps,
  createGlowTexture,
  createFlareTexture,
  createOrnamentMaps,
  createGrainMaps,
} from './textures.js';

const TAU = Math.PI * 2;
const TIER_COUNT = 17;
const TIER_BASE_Y = 2.75;
const TIER_STEP = 0.9;
const CROWN_TOP = 18.3;
const STAR_Y = 19.0;
const CAP_H = 0.072;
const BEND_H = 18.5;
const GLOW_CYCLE = 12.6;

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _pA = new THREE.Vector3();
const _pB = new THREE.Vector3();
const _pC = new THREE.Vector3();
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qC = new THREE.Quaternion();
const _qYaw = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();
const _axisX = new THREE.Vector3(1, 0, 0);
const _axisY = new THREE.Vector3(0, 1, 0);
const _axisZ = new THREE.Vector3(0, 0, 1);

/* ------------------------------------------------------------------ *
 *  small helpers
 * ------------------------------------------------------------------ */

const col = (hex) => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const normAngle = (a) => ((a % TAU) + TAU) % TAU;

const C_DEEP = col(0x1a3f37);
const C_MID = col(0x2d6457);
const C_LIGHT = col(0x5e937c);
const C_FROST = col(0xd2e6f5);

// A soft, rounded leaf silhouette: [distance along the leaf, half width].
// The tip is split into two points so it stays blunt rather than needle-sharp.
const LEAF_PROFILE = [
  [0.0, 0.0],
  [0.22, 0.82],
  [0.54, 1.0],
  [0.82, 0.78],
  [0.97, 0.32],
  [0.97, -0.32],
  [0.82, -0.78],
  [0.54, -1.0],
  [0.22, -0.82],
];

/** A rooted, root-free fir trunk: strong flare at the snow, slim at the crown. */
function trunkRadiusAt(y) {
  const h = Math.max(0, y);
  return 0.048 + 0.58 * Math.pow(Math.max(0, 1 - h / 18.6), 0.86) + 0.46 * Math.exp(-h * 1.12) + 0.07 * Math.exp(-h * 3.2);
}

class TubeBuilder {
  constructor() {
    this.pos = [];
    this.norm = [];
    this.uv = [];
    this.idx = [];
  }
  addTube(points, radii, radial = 4, { uRepeat = 1, vScale = 1 } = {}) {
    const n = points.length;
    if (n < 2) return;
    const base = this.pos.length / 3;
    let dist = 0;
    const tan = new THREE.Vector3();
    const side = new THREE.Vector3();
    const nrm = new THREE.Vector3();
    const off = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      if (i > 0) dist += points[i].distanceTo(points[i - 1]);
      const a = points[Math.max(0, i - 1)];
      const b = points[Math.min(n - 1, i + 1)];
      tan.subVectors(b, a).normalize();
      const refX = Math.abs(tan.y) > 0.9 ? 1 : 0;
      const refY = Math.abs(tan.y) > 0.9 ? 0 : 1;
      side.crossVectors(tan, _vA.set(refX, refY, 0)).normalize();
      nrm.crossVectors(side, tan).normalize();
      const rad = radii[Math.min(i, radii.length - 1)];
      for (let j = 0; j <= radial; j++) {
        const ang = (j / radial) * TAU;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        off.set(nrm.x * ca + side.x * sa, nrm.y * ca + side.y * sa, nrm.z * ca + side.z * sa);
        this.pos.push(points[i].x + off.x * rad, points[i].y + off.y * rad, points[i].z + off.z * rad);
        this.norm.push(off.x, off.y, off.z);
        this.uv.push((j / radial) * uRepeat, dist * vScale);
      }
    }
    const ring = radial + 1;
    for (let i = 0; i < n - 1; i++) {
      for (let j = 0; j < radial; j++) {
        const a = base + i * ring + j;
        const b = a + ring;
        const c = a + 1;
        const d = b + 1;
        this.idx.push(a, c, b, b, c, d);
      }
    }
  }
  build() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setIndex(this.idx);
    geo.computeBoundingSphere();
    return geo;
  }
}

/* ------------------------------------------------------------------ *
 *  bending + wind shaders
 * ------------------------------------------------------------------ */

function windFunctions(amp) {
  return /* glsl */ `
    float treeBendWeight(vec3 p) {
      float h = clamp(p.y / ${BEND_H.toFixed(2)}, 0.0, 1.0);
      return pow(h, 1.55);
    }
    vec3 treeBendOffset(vec3 p) {
      float h = clamp(p.y / ${BEND_H.toFixed(2)}, 0.0, 1.0);
      vec3 bend = vec3(uTreeBend.x, 0.0, uTreeBend.y) * pow(h, 1.55);
      float jw = pow(h, 1.18);
      bend.x += uTreeJiggleAmp * sin(p.y * 0.86 + 0.6) * jw;
      bend.z += uTreeJiggleAmp * 0.62 * cos(p.y * 0.72 - 0.3) * jw;
      return bend;
    }
    float treeWindWeight(vec3 p) {
      float h = smoothstep(1.7, 18.2, p.y);
      float r = smoothstep(0.5, 5.8, length(p.xz));
      return h * (0.34 + 0.66 * r);
    }
    vec3 treeWindOffset(vec3 p) {
      float w = treeWindWeight(p);
      float ph = uTreeTime * 1.05 + p.y * 0.24 + p.x * 0.17 + p.z * 0.14;
      float gust = 0.55 + 0.3 * sin(uTreeTime * 0.31 + 1.4) + 0.2 * sin(uTreeTime * 0.79 + p.y * 0.08);
      vec3 off = vec3(
        sin(ph) * 0.19 + sin(ph * 2.13 + 1.7) * 0.045,
        sin(ph * 1.6 + p.x * 0.3) * 0.024,
        cos(ph * 0.86 + 1.1) * 0.16 + sin(ph * 1.77 + 0.3) * 0.04
      );
      return off * w * uTreeWind * ${amp.toFixed(3)} * gust;
    }
  `;
}

function windCommon(amp) {
  return /* glsl */ `
    uniform float uTreeTime;
    uniform float uTreeWind;
    uniform vec2 uTreeBend;
    uniform float uTreeJiggleAmp;
    ${windFunctions(amp)}
  `;
}

function patchTreeMaterial(material, windUniforms, amp, key, { wind = true, bend = true } = {}) {
  const parts = [];
  if (wind) parts.push('treeWindOffset(transformed)');
  if (bend) parts.push('treeBendOffset(transformed)');
  const expr = parts.length ? parts.join(' + ') : 'vec3(0.0)';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTreeTime = windUniforms.uTreeTime;
    shader.uniforms.uTreeWind = windUniforms.uTreeWind;
    shader.uniforms.uTreeBend = windUniforms.uTreeBend;
    shader.uniforms.uTreeJiggleAmp = windUniforms.uTreeJiggleAmp;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${windCommon(amp)}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n  transformed += ${expr};`);
  };
  material.customProgramCacheKey = () => key;
  return material;
}

function makeDepthMaterial(windUniforms, amp, windOn) {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  const expr = windOn ? 'treeWindOffset(transformed) + treeBendOffset(transformed)' : 'treeBendOffset(transformed)';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTreeTime = windUniforms.uTreeTime;
    shader.uniforms.uTreeWind = windUniforms.uTreeWind;
    shader.uniforms.uTreeBend = windUniforms.uTreeBend;
    shader.uniforms.uTreeJiggleAmp = windUniforms.uTreeJiggleAmp;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${windCommon(amp)}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n  transformed += ${expr};`);
  };
  mat.customProgramCacheKey = () => `firDepth-${amp}-${windOn ? 'w' : 'b'}`;
  return mat;
}

/** Adds a per-instance glow channel to an ornament material. */
function patchOrnamentGlow(material, key) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aOrnGlow;\nvarying float vOrnGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vOrnGlow = aOrnGlow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vOrnGlow;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n  totalEmissiveRadiance += (diffuseColor.rgb * 1.18 + vec3(0.045, 0.032, 0.016)) * vOrnGlow;'
      );
  };
  material.customProgramCacheKey = () => key;
  material.needsUpdate = true;
  return material;
}

/* ------------------------------------------------------------------ *
 *  ORNAMENT SHAPES
 * ------------------------------------------------------------------ */

function makeLathe(points, segments = 36) {
  const geo = new THREE.LatheGeometry(points.map((p) => new THREE.Vector2(p[0], p[1])), segments);
  geo.computeBoundingSphere();
  return geo;
}

function makeOrnamentGeometries() {
  const round = new THREE.SphereGeometry(0.5, 36, 26);

  // hand-blown ribbed glass
  const ribbed = new THREE.SphereGeometry(0.5, 52, 32);
  {
    const pos = ribbed.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const th = Math.atan2(z, x);
      const rib = 1 + 0.05 * Math.cos(th * 12 + 0.4) * (0.55 + 0.45 * Math.cos(y * Math.PI));
      pos.setXYZ(i, x * rib, y, z * rib);
    }
    ribbed.computeVertexNormals();
  }

  const teardrop = makeLathe(
    [
      [0.0, -0.78],
      [0.11, -0.7],
      [0.25, -0.54],
      [0.39, -0.3],
      [0.47, -0.02],
      [0.43, 0.24],
      [0.31, 0.42],
      [0.18, 0.53],
      [0.115, 0.6],
      [0.065, 0.64],
    ],
    36
  );
  const onion = makeLathe(
    [
      [0.0, -0.64],
      [0.16, -0.56],
      [0.34, -0.4],
      [0.49, -0.14],
      [0.47, 0.12],
      [0.34, 0.36],
      [0.17, 0.52],
      [0.12, 0.58],
      [0.06, 0.62],
    ],
    36
  );
  const faceted = new THREE.IcosahedronGeometry(0.5, 1);
  faceted.scale(0.9, 1.14, 0.9);
  faceted.computeVertexNormals();
  return { round, ribbed, teardrop, onion, faceted };
}

/* ------------------------------------------------------------------ *
 *  THE TREE
 * ------------------------------------------------------------------ */

export function createTree() {
  const rng = makeRNG(20261225);
  const treeGroup = new THREE.Group();
  treeGroup.name = 'oldFir';
  const treeBaseY = snowHeight(0, 0) - 0.07;
  treeGroup.position.set(0, treeBaseY, 0);

  const bark = createBarkMaps();
  const windUniforms = {
    uTreeTime: { value: 0 },
    uTreeWind: { value: 0.9 },
    uTreeBend: { value: new THREE.Vector2(0, 0) },
    uTreeJiggleAmp: { value: 0 },
  };

  const trunkWood = new TubeBuilder();
  const branchWood = new TubeBuilder();

  /* ---------------- needles ---------------- */
  const nPos = [];
  const nNorm = [];
  const nCol = [];
  const nIdx = [];
  let needleVertex = 0;
  let needleCount = 0;

  function addNeedle(x, y, z, dx, dy, dz, length, frostBias = 0) {
    const inv = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);
    dx *= inv;
    dy *= inv;
    dz *= inv;
    const rx = (rng() - 0.5) * 0.9;
    const ry = 1.0;
    const rz = (rng() - 0.5) * 0.9;
    let sx = dy * rz - dz * ry;
    let sy = dz * rx - dx * rz;
    let sz = dx * ry - dy * rx;
    const sl = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
    sx /= sl;
    sy /= sl;
    sz /= sl;
    let nx = sy * dz - sz * dy;
    let ny = sz * dx - sx * dz;
    let nz = sx * dy - sy * dx;
    const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;

    const w = 0.024 + rng() * 0.015;

    const shade = rng();
    const baseC = mix3(C_DEEP, C_MID, shade * 0.85);
    let tipC = mix3(C_MID, C_LIGHT, 0.2 + rng() * 0.65);
    const frostChance = 0.1 + frostBias;
    if (rng() < frostChance) {
      const fa = 0.16 + rng() * 0.4;
      tipC = mix3(tipC, C_FROST, fa);
      const e = mix3(baseC, C_FROST, fa * 0.24);
      baseC[0] = e[0];
      baseC[1] = e[1];
      baseC[2] = e[2];
    }

    const b = needleVertex;
    nPos.push(x, y, z);
    nNorm.push(nx, ny, nz);
    nCol.push(baseC[0], baseC[1], baseC[2]);
    for (let s = 1; s < LEAF_PROFILE.length; s++) {
      const [f, side] = LEAF_PROFILE[s];
      nPos.push(
        x + dx * length * f + sx * w * side,
        y + dy * length * f + sy * w * side,
        z + dz * length * f + sz * w * side
      );
      nNorm.push(nx, ny, nz);
      const c = mix3(baseC, tipC, 0.18 + 0.82 * f);
      nCol.push(c[0], c[1], c[2]);
    }
    for (let s = 1; s < LEAF_PROFILE.length - 1; s++) {
      nIdx.push(b, b + s, b + s + 1);
    }
    needleVertex += LEAF_PROFILE.length;
    needleCount++;
  }

  function needleSegment(a, b, density, scale = 1, frostBias = 0) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1e-4) return;
    const count = Math.max(1, Math.round(len * density));
    const ax = dx / len;
    const ay = dy / len;
    const az = dz / len;
    for (let i = 0; i < count; i++) {
      const t = (i + rng()) / count;
      const px = a.x + dx * t;
      const py = a.y + dy * t;
      const pz = a.z + dz * t;
      const roll = rng() * TAU;
      for (let k = 0; k < 2; k++) {
        const ang = roll + k * Math.PI + (rng() - 0.5) * 0.7;
        let p1x = -az;
        let p1y = 0;
        let p1z = ax;
        const p1l = Math.sqrt(p1x * p1x + p1z * p1z) || 1;
        p1x /= p1l;
        p1z /= p1l;
        const p2x = ay * p1z - az * p1y;
        const p2y = az * p1x - ax * p1z;
        const p2z = ax * p1y - ay * p1x;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const rx = p1x * ca + p2x * sa;
        const ry = p1y * ca + p2y * sa;
        const rz = p1z * ca + p2z * sa;
        const fwd = 0.48 + rng() * 0.22;
        const out = 0.62 + rng() * 0.3;
        const ndx = ax * fwd + rx * out + (rng() - 0.5) * 0.3;
        const ndy = ay * fwd + ry * out + (k === 0 ? 0.1 : -0.14) + (rng() - 0.5) * 0.2;
        const ndz = az * fwd + rz * out + (rng() - 0.5) * 0.3;
        const nlen = (0.12 + rng() * 0.09) * scale;
        addNeedle(px, py, pz, ndx, ndy, ndz, nlen, frostBias);
      }
    }
    for (let k = 0; k < 2; k++) {
      const ndx = ax + (rng() - 0.5) * 0.7;
      const ndy = ay + 0.2 + (rng() - 0.5) * 0.4;
      const ndz = az + (rng() - 0.5) * 0.7;
      addNeedle(b.x, b.y, b.z, ndx, ndy, ndz, (0.12 + rng() * 0.06) * scale, frostBias + 0.1);
    }
  }

  /* ---------------- trunk: one continuous, deeply flared column ---------------- */
  const knots = [
    { y: 1.55, a: 4.35, amp: 0.12, ang: 0.34, len: 0.58 },
    { y: 3.1, a: 0.85, amp: 0.19, ang: 0.25, len: 0.48 },
    { y: 5.4, a: 2.65, amp: 0.15, ang: 0.26, len: 0.42 },
    { y: 8.2, a: 4.7, amp: 0.11, ang: 0.24, len: 0.36 },
    { y: 11.6, a: 1.9, amp: 0.09, ang: 0.22, len: 0.3 },
  ];
  const knotBump = (y, th) => {
    let b = 0;
    for (const k of knots) {
      const dy = (y - k.y) / k.len;
      if (dy < -2 || dy > 2) continue;
      const da = Math.atan2(Math.sin(th - k.a), Math.cos(th - k.a)) / k.ang;
      b += k.amp * Math.exp(-dy * dy - da * da);
    }
    return b;
  };
  {
    const rings = 84;
    const radial = 52;
    const yMin = -0.22;
    const yMax = CROWN_TOP - 0.35;
    for (let i = 0; i <= rings; i++) {
      const y = yMin + (i / rings) * (yMax - yMin);
      const yy = Math.max(0, y);
      const rBase = trunkRadiusAt(yy);
      const flare = Math.exp(-yy * 1.32);
      const slope = (trunkRadiusAt(yy + 0.2) - trunkRadiusAt(Math.max(0, yy - 0.2))) / 0.4;
      for (let j = 0; j <= radial; j++) {
        const th = (j / radial) * TAU;
        const lumps =
          0.032 * Math.sin(3 * th + yy * 0.75) +
          0.02 * Math.sin(7 * th - yy * 1.9 + 1.2) +
          0.012 * Math.sin(13 * th + yy * 3.2);
        // buttress-like fluting that melts away quickly with height
        const flutes =
          (0.17 * Math.sin(7 * th + 0.9 * Math.sin(yy * 0.62)) + 0.06 * Math.sin(3 * th - yy * 0.36)) * flare;
        const knot = knotBump(yy, th);
        const r = rBase * (1 + lumps + flutes + knot);
        const twist = th + yy * 0.028;
        trunkWood.pos.push(Math.cos(twist) * r, y, Math.sin(twist) * r);
        const n = _vA.set(Math.cos(twist), -slope * 0.55, Math.sin(twist)).normalize();
        trunkWood.norm.push(n.x, n.y, n.z);
        trunkWood.uv.push((j / radial) * 3.1, y * 0.46);
      }
    }
    const ring = radial + 1;
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < radial; j++) {
        const a = i * ring + j;
        const b = a + ring;
        const c = a + 1;
        const d = b + 1;
        trunkWood.idx.push(a, b, c, b, d, c);
      }
    }
  }

  /* ---------------- branches, twigs & needles ---------------- */
  const tiers = [];
  const canopyPoints = [];
  const lightCandidates = [];

  function branchPoint(theta, startR, L, tierY, droop, sweep, fs) {
    const rr = startR + L * Math.pow(fs, 0.92);
    const yy = tierY + 0.26 * Math.sin(fs * Math.PI * 0.92) - droop * Math.pow(fs, 1.7) + 0.14 * Math.pow(fs, 4);
    const th = theta + sweep * fs * fs;
    return new THREE.Vector3(Math.cos(th) * rr, yy, Math.sin(th) * rr);
  }

  for (let ti = 0; ti < TIER_COUNT; ti++) {
    const f = ti / (TIER_COUNT - 1);
    const tierY = TIER_BASE_Y + ti * TIER_STEP;
    const L = lerp(6.12, 0.5, Math.pow(f, 0.92)) * (0.94 + rng() * 0.12);
    const droop = lerp(1.02, 0.22, Math.pow(f, 0.8)) * (0.84 + rng() * 0.3);
    const phase = ti * 0.72 + 0.35;
    const branchCount = Math.max(8, Math.round(lerp(21, 9, Math.pow(f, 0.85))));
    const tier = {
      index: ti,
      f,
      y: tierY,
      L,
      droop,
      phase,
      branchCount,
      startR: trunkRadiusAt(tierY) * 0.93,
      hangCandidates: [],
    };
    tiers.push(tier);

    for (let bi = 0; bi < branchCount; bi++) {
      const theta = phase + (bi / branchCount) * TAU + (rng() - 0.5) * 0.22;
      const startR = tier.startR + (rng() - 0.5) * 0.08;
      const bl = L * (0.88 + rng() * 0.24) * (bi % 2 === 0 ? 1.03 : 0.96);
      const by = tierY + (rng() - 0.5) * 0.12;
      const droopB = droop * (0.86 + rng() * 0.26);
      const sweep = (rng() - 0.5) * 0.34;
      const segCount = 6;
      const pts = [];
      for (let s = 0; s <= segCount; s++) {
        pts.push(branchPoint(theta, startR, bl, by, droopB, sweep, s / segCount));
      }
      const radii = [];
      const rStart = 0.063 * (0.72 + 0.46 * (1 - f));
      for (let s = 0; s <= segCount; s++) {
        radii.push(lerp(rStart, 0.011, Math.pow(s / segCount, 0.8)));
      }
      branchWood.addTube(pts, radii, f < 0.4 ? 5 : 4, { uRepeat: 1, vScale: 0.8 });
      for (let s = 2; s < segCount; s++) {
        needleSegment(pts[s], pts[s + 1], 7.3, 1.0, 0.02);
      }
      for (const fs of [0.42, 0.62, 0.8, 0.94]) {
        const p = branchPoint(theta, startR, bl, by, droopB, sweep, fs);
        if (rng() < 0.82) lightCandidates.push(new THREE.Vector3(p.x, p.y + 0.07, p.z));
        if (rng() < 0.7) canopyPoints.push(new THREE.Vector3(p.x, p.y + 0.03, p.z));
      }
      // ornament hanger points on the real boughs
      for (const fs of [0.9]) {
        const p = branchPoint(theta, startR, bl, by, droopB, sweep, fs);
        tier.hangCandidates.push({ pos: new THREE.Vector3(p.x, p.y, p.z), angle: normAngle(Math.atan2(p.z, p.x)) });
      }

        // side twigs — denser now, so the fir reads as a full, heavy bough
      const twigCount = Math.max(3, Math.round(lerp(4.0, 9.4, clamp(bl / 6.0, 0, 1)) * (0.86 + rng() * 0.26)));
      for (let k = 0; k < twigCount; k++) {
        const fs = lerp(0.19, 0.955, (k + 0.5 + (rng() - 0.5) * 0.45) / twigCount);
        const b0 = branchPoint(theta, startR, bl, by, droopB, sweep, fs);
        const ahead = branchPoint(theta, startR, bl, by, droopB, sweep, Math.min(1, fs + 0.05));
        const behind = branchPoint(theta, startR, bl, by, droopB, sweep, Math.max(0, fs - 0.05));
        let ax = ahead.x - behind.x;
        let az = ahead.z - behind.z;
        const al = Math.hypot(ax, az) || 1;
        ax /= al;
        az /= al;
        const side = (k % 2 === 0 ? 1 : -1) * (rng() < 0.12 ? -1 : 1);
        const ang = side * (0.68 + rng() * 0.34);
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const dx = ax * ca - az * sa;
        const dz = ax * sa + az * ca;
        const twLen = (bl * 0.27 + 0.2) * (1 - 0.32 * fs) * (0.78 + rng() * 0.46);
        const twDroop = 0.16 + twLen * 0.16;
        const twPts = [];
        for (let s = 0; s <= 4; s++) {
          const t = s / 4;
          const reach = twLen * t;
          twPts.push(
            new THREE.Vector3(
              b0.x + dx * reach + ax * reach * 0.2,
              b0.y + 0.1 * Math.sin(t * Math.PI * 0.85) - twDroop * Math.pow(t, 1.75) + 0.04 * t,
              b0.z + dz * reach + az * reach * 0.2
            )
          );
        }
        const twRadii = [0.028, 0.021, 0.015, 0.01, 0.006].map((r) => r * (0.8 + 0.35 * (1 - fs)));
        branchWood.addTube(twPts, twRadii, 4, { uRepeat: 1, vScale: 1.1 });
        for (let s = 0; s < 4; s++) needleSegment(twPts[s], twPts[s + 1], 8.2, 0.97, 0.02);
        for (let q = 0; q < 3; q++) {
          addNeedle(
            twPts[4].x, twPts[4].y, twPts[4].z,
            dx + (rng() - 0.5) * 0.8, 0.12 + (rng() - 0.5) * 0.5, dz + (rng() - 0.5) * 0.8,
            0.12 + rng() * 0.07, 0.05
          );
        }
        canopyPoints.push(twPts[3].clone(), twPts[4].clone());
        if (rng() < 0.78) lightCandidates.push(twPts[2].clone().add(_vA.set(0, 0.06, 0)));
        if (rng() < 0.62) lightCandidates.push(twPts[3].clone().add(_vA.set(0, 0.05, 0)));

        if (twLen > 0.66) {
          const subCount = 1 + (rng() < 0.62 ? 1 : 0);
          for (let m = 0; m < subCount; m++) {
            const st = 0.34 + (m / Math.max(1, subCount - 1)) * 0.5 + (rng() - 0.5) * 0.08;
            const si = Math.min(3, Math.floor(st * 4));
            const sf = st * 4 - si;
            const sb = new THREE.Vector3().lerpVectors(twPts[si], twPts[si + 1], sf);
            const sside = (m % 2 === 0 ? 1 : -1) * (rng() < 0.3 ? -1 : 1);
            const sang = sside * (0.6 + rng() * 0.35);
            const sca = Math.cos(sang);
            const ssa = Math.sin(sang);
            const sdx = dx * sca - dz * ssa;
            const sdz = dx * ssa + dz * sca;
            const sLen = twLen * (0.36 + rng() * 0.18);
            const sPts = [];
            for (let s = 0; s <= 3; s++) {
              const t = s / 3;
              sPts.push(
                new THREE.Vector3(
                  sb.x + sdx * sLen * t,
                  sb.y + 0.07 * Math.sin(t * Math.PI * 0.8) - (0.08 + sLen * 0.16) * Math.pow(t, 1.7),
                  sb.z + sdz * sLen * t
                )
              );
            }
            const sRadii = [0.013, 0.010, 0.0075, 0.0045];
            branchWood.addTube(sPts, sRadii, 3, { uRepeat: 1, vScale: 1.2 });
            for (let s = 0; s < 3; s++) needleSegment(sPts[s], sPts[s + 1], 9.2, 0.92, 0.07);
            canopyPoints.push(sPts[2].clone(), sPts[3].clone());
          }
        }
      }
    }
  }

  // the leader: a slim spire reaching up to the star
  {
    const pts = [];
    for (let s = 0; s <= 8; s++) {
      const t = s / 8;
      pts.push(new THREE.Vector3(0, lerp(17.05, CROWN_TOP, t), 0));
    }
    const radii = pts.map((_, i) => lerp(0.055, 0.008, i / 8));
    trunkWood.addTube(pts, radii, 5, { uRepeat: 1, vScale: 0.7 });
    for (let s = 0; s < 8; s++) {
      const count = 7;
      for (let k = 0; k < count; k++) {
        const t = (k + 0.5) / count;
        const p = new THREE.Vector3().lerpVectors(pts[s], pts[s + 1], t);
        const a = rng() * TAU;
        addNeedle(
          p.x, p.y, p.z,
          Math.cos(a) * 0.9 + (rng() - 0.5) * 0.4,
          0.35 + (rng() - 0.5) * 0.3,
          Math.sin(a) * 0.9 + (rng() - 0.5) * 0.4,
          0.11 + rng() * 0.07,
          0.05
        );
      }
    }
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU + rng() * 0.4;
      const b0 = new THREE.Vector3(0, 17.55 + rng() * 0.35, 0);
      const dirx = Math.cos(a) * 0.55;
      const dirz = Math.sin(a) * 0.55;
      const pts2 = [];
      for (let s = 0; s <= 3; s++) {
        const t = s / 3;
        pts2.push(new THREE.Vector3(dirx * t * 0.75, b0.y + 0.08 * t - 0.14 * t * t, dirz * t * 0.75));
      }
      branchWood.addTube(pts2, [0.018, 0.013, 0.009, 0.004], 3, { uRepeat: 1, vScale: 1.2 });
      for (let s = 0; s < 3; s++) needleSegment(pts2[s], pts2[s + 1], 9.8, 0.84, 0.1);
      canopyPoints.push(pts2[2].clone(), pts2[3].clone());
    }
  }

  /* ---------------- geometry assembly & materials ---------------- */
  const trunkGeo = trunkWood.build();
  {
    // ambient occlusion baked into the bark toward the snow line
    const pos = trunkGeo.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const ao = 0.82 + 0.18 * Math.pow(clamp(y / 2.8, 0, 1), 0.62);
      const grain = 0.94 + 0.06 * Math.sin(x * 8.7 + z * 11.3 + y * 1.1);
      const v = clamp(ao * grain, 0, 1);
      cols[i * 3] = v;
      cols[i * 3 + 1] = v;
      cols[i * 3 + 2] = v;
    }
    trunkGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  }
  const branchGeo = branchWood.build();
  const needleGeo = new THREE.BufferGeometry();
  needleGeo.setAttribute('position', new THREE.Float32BufferAttribute(nPos, 3));
  needleGeo.setAttribute('normal', new THREE.Float32BufferAttribute(nNorm, 3));
  needleGeo.setAttribute('color', new THREE.Float32BufferAttribute(nCol, 3));
  needleGeo.setIndex(nIdx);
  needleGeo.computeBoundingSphere();

  const barkMatOptions = {
    map: bark.map,
    normalMap: bark.normalMap,
    roughnessMap: bark.roughnessMap,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.28,
  };
  const trunkMat = patchTreeMaterial(
    new THREE.MeshStandardMaterial({
      ...barkMatOptions,
      color: 0xffffff,
      vertexColors: true,
      normalScale: new THREE.Vector2(1.35, 1.35),
      envMapIntensity: 0.2,
    }),
    windUniforms,
    0.0,
    'firTrunkBend',
    { wind: false, bend: true }
  );
  const branchMat = patchTreeMaterial(
    new THREE.MeshStandardMaterial({ ...barkMatOptions, color: 0xaea395 }),
    windUniforms,
    0.82,
    'firBoughBend',
    { wind: true, bend: true }
  );
  const needleMat = patchTreeMaterial(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.56,
      metalness: 0.0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.42,
      emissive: 0x081b16,
      emissiveIntensity: 0.72,
      dithering: true,
    }),
    windUniforms,
    1.0,
    'firNeedlesBend',
    { wind: true, bend: true }
  );
  needleMat.shadowSide = THREE.DoubleSide;

  const trunkMesh = new THREE.Mesh(trunkGeo, trunkMat);
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;
  trunkMesh.frustumCulled = false;
  trunkMesh.customDepthMaterial = makeDepthMaterial(windUniforms, 0.0, false);
  const branchMesh = new THREE.Mesh(branchGeo, branchMat);
  branchMesh.castShadow = true;
  branchMesh.receiveShadow = true;
  branchMesh.frustumCulled = false;
  branchMesh.customDepthMaterial = makeDepthMaterial(windUniforms, 0.82, true);
  const needleMesh = new THREE.Mesh(needleGeo, needleMat);
  needleMesh.castShadow = true;
  needleMesh.receiveShadow = true;
  needleMesh.frustumCulled = false;
  needleMesh.customDepthMaterial = makeDepthMaterial(windUniforms, 1.0, true);
  needleMesh.customDepthMaterial.side = THREE.DoubleSide;
  treeGroup.add(trunkMesh, branchMesh, needleMesh);

  /* ---------------- fallen needles around the trunk ---------------- */
  {
    const d = new THREE.Object3D();
    // fallen needles, scattered like a real forest floor
    const blade = new THREE.BufferGeometry();
    blade.setAttribute('position', new THREE.Float32BufferAttribute([
      -0.085, 0, 0, 0, 0.008, 0.014, 0.085, 0, 0, 0, 0.008, -0.014,
    ], 3));
    blade.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    blade.setIndex([0, 1, 2, 0, 2, 3]);
    const litterMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.86,
      metalness: 0.0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.15,
    });
    const litterCount = 140;
    const litter = new THREE.InstancedMesh(blade, litterMat, litterCount);
    const sc = new THREE.Color();
    for (let i = 0; i < litterCount; i++) {
      const a = rng() * TAU;
      const r = 1.55 + Math.sqrt(rng()) * 3.7;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      d.position.set(x, snowHeight(x, z) - treeBaseY + 0.02, z);
      d.rotation.set((rng() - 0.5) * 0.1, rng() * TAU, (rng() - 0.5) * 0.1);
      const s = 0.8 + rng() * 0.7;
      d.scale.set(s, 1, s);
      d.updateMatrix();
      litter.setMatrixAt(i, d.matrix);
      const tone = rng();
      if (tone < 0.2) sc.setHex(0x6a5139);
      else if (tone < 0.55) sc.setHex(0x4c5c47);
      else sc.setHex(0x27483d);
      sc.multiplyScalar(0.62 + rng() * 0.45);
      litter.setColorAt(i, sc);
    }
    litter.instanceColor.needsUpdate = true;
    treeGroup.add(litter);
  }

  /* ---------------- ornament materials: hand-made, not plastic ---------------- */
  const ornMaps = {
    mercury: createOrnamentMaps('mercury'),
    ruby: createOrnamentMaps('ruby'),
    porcelain: createOrnamentMaps('frost'),
    midnight: createOrnamentMaps('azure'),
    emerald: createOrnamentMaps('emerald'),
  };
  const brassGrain = createGrainMaps(77, 34, 18, 0.78, 2.0);
  const ornGeos = makeOrnamentGeometries();
  const topOf = (geo) => {
    geo.computeBoundingBox();
    return geo.boundingBox.max.y;
  };
  const styleDefs = [
    {
      name: 'mercury',
      geo: ornGeos.ribbed,
      topY: topOf(ornGeos.ribbed),
      weight: 0.19,
      mat: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: ornMaps.mercury.map,
        normalMap: ornMaps.mercury.normalMap,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: ornMaps.mercury.roughnessMap,
        roughness: 1.0,
        metalness: 1.0,
        envMapIntensity: 1.18,
      }),
    },
    {
      name: 'velvet',
      geo: ornGeos.round,
      topY: topOf(ornGeos.round),
      weight: 0.18,
      mat: new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        map: ornMaps.ruby.map,
        normalMap: ornMaps.ruby.normalMap,
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughnessMap: ornMaps.ruby.roughnessMap,
        roughness: 1.0,
        metalness: 0.0,
        sheen: 1.0,
        sheenRoughness: 0.72,
        sheenColor: new THREE.Color(0xff9ea4),
        clearcoat: 0.0,
        envMapIntensity: 0.72,
      }),
    },
    {
      name: 'porcelain',
      geo: ornGeos.round,
      topY: topOf(ornGeos.round),
      weight: 0.17,
      mat: new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        map: ornMaps.porcelain.map,
        normalMap: ornMaps.porcelain.normalMap,
        normalScale: new THREE.Vector2(1.3, 1.3),
        roughnessMap: ornMaps.porcelain.roughnessMap,
        roughness: 1.0,
        metalness: 0.08,
        clearcoat: 0.14,
        clearcoatRoughness: 0.5,
        sheen: 0.35,
        sheenRoughness: 0.6,
        sheenColor: new THREE.Color(0xfff0d8),
        envMapIntensity: 0.9,
      }),
    },
    {
      name: 'midnight',
      geo: ornGeos.teardrop,
      topY: topOf(ornGeos.teardrop),
      weight: 0.16,
      mat: new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        map: ornMaps.midnight.map,
        normalMap: ornMaps.midnight.normalMap,
        normalScale: new THREE.Vector2(0.4, 0.4),
        roughnessMap: ornMaps.midnight.roughnessMap,
        roughness: 1.0,
        metalness: 0.1,
        clearcoat: 0.42,
        clearcoatRoughness: 0.18,
        transparent: true,
        opacity: 0.87,
        envMapIntensity: 1.45,
      }),
    },
    {
      name: 'brass',
      geo: ornGeos.onion,
      topY: topOf(ornGeos.onion),
      weight: 0.13,
      mat: new THREE.MeshStandardMaterial({
        color: 0xc8a064,
        normalMap: brassGrain.normalMap,
        normalScale: new THREE.Vector2(0.6, 0.6),
        roughness: 0.42,
        metalness: 1.0,
        envMapIntensity: 1.22,
      }),
    },
    {
      name: 'crystal',
      geo: ornGeos.faceted,
      topY: topOf(ornGeos.faceted),
      weight: 0.17,
      mat: new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        map: ornMaps.emerald.map,
        normalMap: ornMaps.emerald.normalMap,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughnessMap: ornMaps.emerald.roughnessMap,
        roughness: 1.0,
        metalness: 0.12,
        clearcoat: 0.5,
        clearcoatRoughness: 0.14,
        transparent: true,
        opacity: 0.9,
        flatShading: true,
        envMapIntensity: 1.5,
      }),
    },
  ];
  styleDefs.forEach((def) => patchOrnamentGlow(def.mat, `ornGlow-${def.name}`));
  const pickStyle = () => {
    let r = rng();
    for (let i = 0; i < styleDefs.length; i++) {
      r -= styleDefs[i].weight;
      if (r <= 0) return i;
    }
    return 0;
  };

  /* ---------------- ornaments hung on the real boughs ---------------- */
  const ornaments = [];
  for (const tier of tiers) {
    const cands = tier.hangCandidates.map((c) => ({ ...c, used: false }));
    const n = Math.round(clamp(3.7 + tier.L * 1.14, 4, 11));
    const picks = [];
    for (let k = 0; k < n; k++) {
      const target = tier.phase + (k / n) * TAU;
      let best = -1;
      let bestD = 1e9;
      for (let ci = 0; ci < cands.length; ci++) {
        const c = cands[ci];
        if (c.used) continue;
        let d = Math.abs(c.angle - normAngle(target));
        d = Math.min(d, TAU - d);
        if (d < bestD) {
          bestD = d;
          best = ci;
        }
      }
      if (best < 0) break;
      cands[best].used = true;
      picks.push({ target, pos: cands[best].pos });
    }
    picks.sort((a, b) => a.target - b.target);
    for (const pick of picks) {
      const style = pickStyle();
      const hero = rng() < 0.075;
      const scale = hero ? 0.49 + rng() * 0.085 : 0.3 + rng() * 0.115;
      const sLen = 0.3 + rng() * 0.32 + (hero ? 0.1 : 0);
      ornaments.push({
        style,
        anchor: pick.pos.clone(),
        angle: pick.target,
        tier: tier.index,
        L: sLen,
        scale,
        swingX: 0,
        swingZ: 0,
        velX: 0,
        velZ: 0,
        phase: rng() * TAU,
        yaw: rng() * TAU,
        hero,
        batch: 0,
        ord: 0,
      });
    }
  }
  ornaments.forEach((o, i) => {
    o.ord = (i + 0.5) / ornaments.length;
    o.gi = i;
  });

  const styleCounts = styleDefs.map(() => 0);
  ornaments.forEach((o) => {
    o.batch = styleCounts[o.style]++;
  });
  const glowArrays = styleCounts.map((c) => new Float32Array(Math.max(1, c)));
  const bodyMeshes = styleDefs.map((def, i) => {
    const geo = def.geo.clone();
    const attr = new THREE.InstancedBufferAttribute(glowArrays[i], 1);
    attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aOrnGlow', attr);
    const mesh = new THREE.InstancedMesh(geo, def.mat, Math.max(1, styleCounts[i]));
    mesh.count = styleCounts[i];
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    treeGroup.add(mesh);
    return mesh;
  });

  const goldCapMat = new THREE.MeshStandardMaterial({
    color: 0xc7a067,
    normalMap: brassGrain.normalMap,
    normalScale: new THREE.Vector2(0.5, 0.5),
    metalness: 1.0,
    roughness: 0.38,
    envMapIntensity: 1.2,
  });
  const capGeo = makeLathe(
    [
      [0.058, -0.04],
      [0.085, -0.022],
      [0.09, 0.008],
      [0.076, 0.034],
      [0.04, 0.045],
    ],
    14
  );
  const capMesh = new THREE.InstancedMesh(capGeo, goldCapMat, Math.max(1, ornaments.length));
  capMesh.count = ornaments.length;
  capMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  capMesh.castShadow = false;
  capMesh.frustumCulled = false;
  treeGroup.add(capMesh);

  const stringGeo = new THREE.BufferGeometry();
  const stringPos = new Float32Array(ornaments.length * 6);
  stringGeo.setAttribute('position', new THREE.BufferAttribute(stringPos, 3).setUsage(THREE.DynamicDrawUsage));
  const stringMesh = new THREE.LineSegments(
    stringGeo,
    new THREE.LineBasicMaterial({ color: 0xc7a36a, transparent: true, opacity: 0.62, fog: false })
  );
  stringMesh.frustumCulled = false;
  treeGroup.add(stringMesh);

  // a small glint that runs from bauble to bauble with the light wave
  const waveSpark = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: createGlowTexture(),
      color: new THREE.Color().setRGB(1.7, 1.14, 0.62),
      transparent: true,
      opacity: 0.6,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      fog: false,
    })
  );
  waveSpark.scale.setScalar(0.42);
  waveSpark.renderOrder = 4;
  treeGroup.add(waveSpark);

  /* ---------------- the evening star at the top ---------------- */
  const starGroup = new THREE.Group();
  starGroup.position.set(0, STAR_Y, 0);
  treeGroup.add(starGroup);
  {
    const shape = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * TAU + Math.PI / 2;
      const rad = i % 2 === 0 ? 0.82 : 0.33;
      if (i === 0) shape.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
      else shape.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
    }
    shape.closePath();
    const starGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.15, bevelEnabled: true, bevelThickness: 0.045, bevelSize: 0.045, bevelSegments: 2, steps: 1,
    });
    starGeo.translate(0, 0, -0.075);
    starGeo.scale(1.22, 1.22, 1.22);
    const starMat = new THREE.MeshStandardMaterial({
      color: 0xffd489, metalness: 0.82, roughness: 0.18,
      emissive: 0xffb44c, emissiveIntensity: 1.15, envMapIntensity: 1.5,
    });
    const starMesh = new THREE.Mesh(starGeo, starMat);
    starMesh.castShadow = false;
    starGroup.add(starMesh);

    const innerShape = new THREE.Shape();
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * TAU + Math.PI / 2;
      const rad = i % 2 === 0 ? 0.44 : 0.16;
      if (i === 0) innerShape.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
      else innerShape.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
    }
    innerShape.closePath();
    const innerGeo = new THREE.ExtrudeGeometry(innerShape, {
      depth: 0.2, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 1, steps: 1,
    });
    innerGeo.translate(0, 0, -0.1);
    innerGeo.scale(1.12, 1.12, 1.12);
    const innerMat = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(2.7, 1.75, 0.82), fog: false });
    const innerMesh = new THREE.Mesh(innerGeo, innerMat);
    innerMesh.rotation.z = Math.PI / 4;
    starGroup.add(innerMesh);
    starGroup.userData.starMat = starMat;
    starGroup.userData.starMesh = starMesh;
    starGroup.userData.innerMesh = innerMesh;

    const glowTex = createGlowTexture();
    const flareTex = createFlareTexture();
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex, color: new THREE.Color().setRGB(1.8, 1.0, 0.44), transparent: true,
        opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true, fog: false,
      })
    );
    halo.scale.setScalar(3.4);
    const flare = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: flareTex, color: new THREE.Color().setRGB(1.35, 1.0, 0.58), transparent: true,
        opacity: 0.46, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true, fog: false,
      })
    );
    flare.scale.setScalar(5.2);
    starGroup.add(halo, flare);
    starGroup.userData.halo = halo;
    starGroup.userData.flare = flare;
  }

  /* ---------------- snow resting on the boughs ---------------- */
  const clumpCount = 260;
  const clumpGeo = new THREE.IcosahedronGeometry(1, 1);
  const clumpMat = new THREE.MeshStandardMaterial({
    color: 0x8299b5, roughness: 0.96, metalness: 0.0, envMapIntensity: 0.1,
  });
  const clumpMesh = new THREE.InstancedMesh(clumpGeo, clumpMat, clumpCount);
  clumpMesh.castShadow = false;
  clumpMesh.receiveShadow = false;
  clumpMesh.frustumCulled = false;
  clumpMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  treeGroup.add(clumpMesh);
  const clumps = [];
  for (let i = 0; i < clumpCount; i++) {
    const src = canopyPoints[Math.floor(rng() * canopyPoints.length)];
    const scale = 0.05 + rng() * 0.085;
    const pos = new THREE.Vector3(
      src.x + (rng() - 0.5) * 0.35,
      src.y + 0.08 + rng() * 0.1,
      src.z + (rng() - 0.5) * 0.35
    );
    clumps.push({
      pos,
      rot: [rng() * 3, rng() * 3, rng() * 3],
      scale: [scale * (0.95 + rng() * 0.45), 0.022 + rng() * 0.024, scale * (0.82 + rng() * 0.42)],
      release: 1,
      target: 1,
      regrowAt: 0,
    });
  }

  /* ---------------- fairy lights & glow points ---------------- */
  const lightPos = [];
  {
    const r2 = makeRNG(5150);
    const target = 700;
    const step = Math.max(1, Math.floor(lightCandidates.length / target));
    for (let i = 0; i < lightCandidates.length && lightPos.length / 3 < target; i += step) {
      const p = lightCandidates[(i + Math.floor(r2() * step)) % lightCandidates.length];
      lightPos.push(p.x, p.y, p.z);
    }
    for (let i = 0; i < lightCandidates.length && lightPos.length / 3 < 800; i++) {
      const p = lightCandidates[i];
      if (p.y < 7.5 && r2() < 0.4) lightPos.push(p.x, p.y, p.z);
    }
  }
  {
    const spiralCount = 420;
    for (let i = 0; i < spiralCount; i++) {
      const t = (i + 0.5) / spiralCount;
      const y = lerp(3.0, 17.55, t);
      const ti = clamp((y - TIER_BASE_Y) / TIER_STEP, 0, TIER_COUNT - 1);
      const i0 = Math.floor(ti);
      const i1 = Math.min(TIER_COUNT - 1, i0 + 1);
      const Lg = lerp(tiers[i0].L, tiers[i1].L, ti - i0);
      const ang = t * TAU * 5.6 + 0.8 + Math.sin(t * 19.0) * 0.12;
      const rad = (tiers[0].startR + Lg * 0.93) * (0.9 + 0.08 * Math.sin(t * 30.0));
      lightPos.push(Math.cos(ang) * rad, y + 0.08 * Math.sin(t * 40.0), Math.sin(ang) * rad);
    }
  }
  const lightCol = [];
  const lightSize = [];
  const lightPhase = [];
  {
    const r3 = makeRNG(606);
    const count = lightPos.length / 3;
    for (let i = 0; i < count; i++) {
      const warm = r3() > 0.12;
      let c;
      if (warm) {
        if (r3() < 0.4) c = [3.1, 1.85, 0.86];
        else if (r3() < 0.6) c = [2.8, 1.5, 0.66];
        else c = [3.25, 2.1, 1.1];
      } else {
        c = [1.05, 1.4, 2.1];
      }
      const dim = 0.88 + r3() * 0.35;
      lightCol.push(c[0] * dim, c[1] * dim, c[2] * dim);
      lightSize.push(0.06 + Math.pow(r3(), 2) * 0.065 + (warm ? 0.008 : 0.0));
      lightPhase.push(r3());
    }
  }
  const treeLightGeo = new THREE.BufferGeometry();
  treeLightGeo.setAttribute('position', new THREE.Float32BufferAttribute(lightPos, 3));
  treeLightGeo.setAttribute('aColor', new THREE.Float32BufferAttribute(lightCol, 3));
  treeLightGeo.setAttribute('aSize', new THREE.Float32BufferAttribute(lightSize, 1));
  treeLightGeo.setAttribute('aPhase', new THREE.Float32BufferAttribute(lightPhase, 1));
  const treeLightUniforms = {
    uTime: { value: 0 },
    uScale: { value: 1000 },
    uTreeTime: windUniforms.uTreeTime,
    uTreeWind: windUniforms.uTreeWind,
    uTreeBend: windUniforms.uTreeBend,
    uTreeJiggleAmp: windUniforms.uTreeJiggleAmp,
    uAwake: { value: 0 },
  };
  const treeLightMat = new THREE.ShaderMaterial({
    uniforms: treeLightUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aPhase;
      attribute vec3 aColor;
      uniform float uTime;
      uniform float uScale;
      uniform float uTreeTime;
      uniform float uTreeWind;
      uniform vec2 uTreeBend;
      uniform float uTreeJiggleAmp;
      uniform float uAwake;
      varying vec3 vColor;
      varying float vGlow;
      ${windFunctions(1.0)}
      void main() {
        vec3 p = position;
        p += treeWindOffset(p);
        p += treeBendOffset(p);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float slow = 0.5 + 0.5 * sin(uTime * 1.2 + aPhase * 63.0);
        float fast = 0.5 + 0.5 * sin(uTime * 4.6 + aPhase * 137.0);
        float twinkle = 0.7 + slow * 0.24 + fast * 0.12;
        vColor = aColor;
        vGlow = twinkle * (1.0 + uAwake * 0.45);
        gl_PointSize = clamp(aSize * (1.0 + uAwake * 0.15) * uScale / max(0.35, -mv.z), 1.1, 68.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec3 vColor;
      varying float vGlow;
      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv) * 2.0;
        if (d > 1.0) discard;
        float core = smoothstep(0.25, 0.0, d);
        float inner = smoothstep(0.55, 0.0, d);
        float halo = pow(max(0.0, 1.0 - d), 2.8);
        gl_FragColor = vec4(vColor * (core * 2.6 + inner * 0.58 + halo * 0.26) * vGlow, 1.0);
      }
    `,
  });
  const treeLights = new THREE.Points(treeLightGeo, treeLightMat);
  treeLights.frustumCulled = false;
  treeLights.renderOrder = 2;
  treeGroup.add(treeLights);

  /* ---------------- warm lights living inside the canopy ---------------- */
  const starLight = new THREE.PointLight(0xffc785, 10, 16, 2);
  starLight.position.set(0, STAR_Y - 0.1, 0);
  treeGroup.add(starLight);
  const canopyBase = [
    { light: new THREE.PointLight(0xffb266, 15, 10, 2), pos: new THREE.Vector3(2.8, 5.8, 1.9) },
    { light: new THREE.PointLight(0xffb266, 14, 10, 2), pos: new THREE.Vector3(-2.6, 9.8, 1.5) },
    { light: new THREE.PointLight(0xffbb77, 13, 9.5, 2), pos: new THREE.Vector3(1.1, 13.8, -1.4) },
    { light: new THREE.PointLight(0xffb877, 11, 9.0, 2), pos: new THREE.Vector3(0.4, 3.2, 2.5) },
  ];
  canopyBase.forEach((c) => treeGroup.add(c.light));
  const heartLight = new THREE.PointLight(0xffc27c, 0, 16, 2);
  heartLight.position.set(0, 8.5, 0);
  treeGroup.add(heartLight);

  /* ---------------- spring state: displacement of the tree top ---------------- */
  const spring = {
    x: 0, z: 0,
    vx: 0, vz: 0,
    ax: 0, az: 0,
    k: 11.5,
    c: 1.95,
    max: 3.35,
  };
  // a faster, higher-order wobble — the "jelly" that ripples through the trunk
  const jiggle = { amp: 0, vel: 0, k: 44, c: 2.4, max: 0.44 };
  let shakeBoost = 0;
  let awake = 0;
  let awakeTarget = 0;
  let time = 0;
  let starWave = 0;
  let glowP = 0;

  const bendWeightAt = (y) => Math.pow(clamp(y / BEND_H, 0, 1), 1.55);

  function bendAt(y, out) {
    const h = clamp(y / BEND_H, 0, 1);
    const w = Math.pow(h, 1.55);
    const jw = Math.pow(h, 1.18);
    return out.set(
      spring.x * w + jiggle.amp * Math.sin(y * 0.86 + 0.6) * jw,
      0,
      spring.z * w + jiggle.amp * 0.62 * Math.cos(y * 0.72 - 0.3) * jw
    );
  }
  function applyBend(local, out) {
    out.copy(local);
    const h = clamp(local.y / BEND_H, 0, 1);
    const w = Math.pow(h, 1.55);
    const jw = Math.pow(h, 1.18);
    out.x += spring.x * w + jiggle.amp * Math.sin(local.y * 0.86 + 0.6) * jw;
    out.z += spring.z * w + jiggle.amp * 0.62 * Math.cos(local.y * 0.72 - 0.3) * jw;
    return out;
  }

  /* helpers for instanced updates */
  const updateGlow = (t) => {
    const cycle = GLOW_CYCLE - awake * 2.2;
    const p = (t % cycle) / cycle;
    glowP = p;
    const base = 0.4 + awake * 0.15;
    for (const o of ornaments) {
      const x = (p - o.ord) / 0.032;
      const head = Math.exp(-x * x) * (3.8 + awake * 1.0);
      const passed = p - o.ord;
      const tail = passed > 0 ? Math.exp(-passed / 0.05) * (0.85 + awake * 0.3) : 0;
      const shimmer = 0.035 * Math.sin(t * 2.2 + o.phase * 3.0);
      glowArrays[o.style][o.batch] = Math.max(0, base + head + tail + shimmer);
    }
    for (const mesh of bodyMeshes) mesh.geometry.attributes.aOrnGlow.needsUpdate = true;
    const sd = (p - 0.986) / 0.03;
    starWave = Math.exp(-sd * sd) + 0.28 * Math.exp(-Math.pow((p - 0.93) / 0.055, 2));
    // the travelling glint settles on the bauble nearest the wave head
    let target = ornaments[0];
    let bestD = 1e9;
    for (const o of ornaments) {
      const dd = Math.abs(o.ord - p);
      if (dd < bestD) {
        bestD = dd;
        target = o;
      }
    }
    bendAt(target.anchor.y, _pA);
    const aimY = target.anchor.y - target.L - 0.28;
    bendAt(aimY, _pB);
    waveSpark.position.set(
      target.anchor.x + _pB.x + Math.cos(t * 3.1 + target.phase) * 0.12,
      aimY,
      target.anchor.z + _pB.z + Math.sin(t * 3.1 + target.phase) * 0.12
    );
    waveSpark.scale.setScalar(0.36 + 0.07 * Math.sin(t * 7.0) + starWave * 0.05);
    waveSpark.material.opacity = 0.48 + 0.14 * Math.sin(t * 5.3 + 1.0);
  };

  const updateOrnaments = (dt) => {
    for (const o of ornaments) {
      const K = 12.4 + (o.style % 3) * 0.5;
      const C = 2.3;
      const lag = clamp(o.anchor.y / 11, 0.25, 1.5);
      o.velZ += (-K * o.swingZ - C * o.velZ - spring.ax * 0.022 * lag) * dt;
      o.velX += (-K * o.swingX - C * o.velX + spring.az * 0.022 * lag) * dt;
      o.swingZ += o.velZ * dt;
      o.swingX += o.velX * dt;
      const mag = Math.hypot(o.swingX, o.swingZ);
      if (mag > 0.58) {
        const s = 0.58 / mag;
        o.swingX *= s;
        o.swingZ *= s;
      }
      if (Math.abs(o.swingX) < 0.0016 && Math.abs(o.velX) < 0.006) {
        o.swingX = 0;
        o.velX = 0;
      }
      if (Math.abs(o.swingZ) < 0.0016 && Math.abs(o.velZ) < 0.006) {
        o.swingZ = 0;
        o.velZ = 0;
      }

      _qA.setFromAxisAngle(_axisX, o.swingX);
      _qB.setFromAxisAngle(_axisZ, o.swingZ);
      _qYaw.setFromAxisAngle(_axisY, o.yaw);
      _qC.copy(_qA).multiply(_qB).multiply(_qYaw);

      // where the bent bough holds this ornament
      bendAt(o.anchor.y, _pA);
      _pA.add(o.anchor);

      const def = styleDefs[o.style];
      const bodyDist = o.L + CAP_H * o.scale + def.topY * o.scale;
      _pB.set(0, -bodyDist, 0).applyQuaternion(_qC).add(_pA);
      _s.setScalar(o.scale);
      _m.compose(_pB, _qC, _s);
      bodyMeshes[o.style].setMatrixAt(o.batch, _m);

      _pB.set(0, -(o.L + CAP_H * o.scale * 0.5), 0).applyQuaternion(_qC).add(_pA);
      _m.compose(_pB, _qC, _s);
      capMesh.setMatrixAt(o.gi, _m);

      const lineIdx = o.gi * 6;
      stringPos[lineIdx] = _pA.x;
      stringPos[lineIdx + 1] = _pA.y;
      stringPos[lineIdx + 2] = _pA.z;
      _pB.set(0, -o.L, 0).applyQuaternion(_qC).add(_pA);
      stringPos[lineIdx + 3] = _pB.x;
      stringPos[lineIdx + 4] = _pB.y;
      stringPos[lineIdx + 5] = _pB.z;
    }
    for (const mesh of bodyMeshes) mesh.instanceMatrix.needsUpdate = true;
    capMesh.instanceMatrix.needsUpdate = true;
    stringGeo.attributes.position.needsUpdate = true;
  };

  const updateClumps = (dt) => {
    for (let i = 0; i < clumps.length; i++) {
      const c = clumps[i];
      if (c.target < 1 && time > c.regrowAt) c.target = Math.min(1, c.target + 0.035 * dt);
      if (Math.abs(c.release - c.target) > 0.0005) {
        c.release += (c.target - c.release) * (1 - Math.exp(-7.5 * dt));
      } else {
        c.release = c.target;
      }
      _e.set(c.rot[0], c.rot[1], c.rot[2]);
      _qC.setFromEuler(_e);
      const s = Math.max(0.0001, c.release);
      _s.set(c.scale[0] * s, c.scale[1] * s, c.scale[2] * s);
      applyBend(c.pos, _pA);
      _m.compose(_pA, _qC, _s);
      clumpMesh.setMatrixAt(i, _m);
    }
    clumpMesh.instanceMatrix.needsUpdate = true;
  };

  /* ---------------- public API ---------------- */
  const tree = {
    group: treeGroup,
    baseY: treeBaseY,
    tiers,
    ornaments,
    canopyPoints,
    clumps,
    star: starGroup,
    windUniforms,
    state: spring,
    jiggle,
    lights: { starLight, canopy: canopyBase, heartLight },
    needleCount,
    lowCanopyPoints: canopyPoints.filter((p) => p.y < 9.2),

    bendAt,
    applyBend,
    bendWeightAt,

    triggerPush(dx, dz, power = 1) {
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
      const p = clamp(power, 0.35, 1.6);
      spring.vx += dx * 9.2 * p;
      spring.vz += dz * 9.2 * p;
      const vmag = Math.hypot(spring.vx, spring.vz);
      if (vmag > 14.0) {
        spring.vx *= 14.0 / vmag;
        spring.vz *= 14.0 / vmag;
      }
      jiggle.vel += (2.4 + rng() * 0.6) * p;
      shakeBoost = Math.min(2.2, shakeBoost + 1.0 * p);
      for (const o of ornaments) {
        const outer = clamp(Math.hypot(o.anchor.x, o.anchor.z) / 5, 0.3, 1.2);
        o.velZ += ((rng() - 0.5) * 2.4 + dx * 1.3) * p * outer;
        o.velX += ((rng() - 0.5) * 2.4 + dz * 1.3) * p * outer;
      }
    },

    releaseClumps(count) {
      const out = [];
      const picks = [];
      for (let tries = 0; tries < count * 6 && picks.length < count; tries++) {
        const i = Math.floor(rng() * clumps.length);
        if (clumps[i].release > 0.45 && clumps[i].target > 0.55) {
          picks.push(i);
          clumps[i].target = Math.max(0.05, clumps[i].release - (0.38 + rng() * 0.5));
          clumps[i].regrowAt = time + 4 + rng() * 9;
          out.push({ pos: clumps[i].pos.clone(), size: clumps[i].scale[0] * clumps[i].release });
        }
      }
      return out;
    },

    awaken() {
      awakeTarget = 1;
    },

    update(dt, t) {
      time = t;

      // displacement spring for the tree top; the base never moves
      const ampBefore = Math.hypot(spring.x, spring.z);
      const settleDamp = ampBefore < 0.34 ? 2.6 : 0;
      spring.ax = -spring.k * spring.x - (spring.c + settleDamp) * spring.vx;
      spring.az = -spring.k * spring.z - (spring.c + settleDamp) * spring.vz;
      spring.vx += spring.ax * dt;
      spring.vz += spring.az * dt;
      spring.x += spring.vx * dt;
      spring.z += spring.vz * dt;
      const bendMag = Math.hypot(spring.x, spring.z);
      if (bendMag > spring.max) {
        spring.x *= spring.max / bendMag;
        spring.z *= spring.max / bendMag;
        spring.vx *= 0.65;
        spring.vz *= 0.65;
      }
      // come to a true rest instead of shivering forever
      if (Math.hypot(spring.x, spring.z) < 0.012 && Math.hypot(spring.vx, spring.vz) < 0.06) {
        spring.x = 0;
        spring.z = 0;
        spring.vx = 0;
        spring.vz = 0;
      }
      windUniforms.uTreeBend.value.set(spring.x, spring.z);

      // higher-order flex: the trunk ripples like soft wood jelly
      const jAcc = -jiggle.k * jiggle.amp - jiggle.c * jiggle.vel;
      jiggle.vel += jAcc * dt;
      jiggle.amp += jiggle.vel * dt;
      if (Math.abs(jiggle.amp) > jiggle.max) {
        jiggle.amp = Math.sign(jiggle.amp) * jiggle.max;
        jiggle.vel *= 0.7;
      }
      if (Math.abs(jiggle.amp) < 0.002 && Math.abs(jiggle.vel) < 0.012) {
        jiggle.amp = 0;
        jiggle.vel = 0;
      }
      windUniforms.uTreeJiggleAmp.value = jiggle.amp;

      // branch flutter responds to the movement, then calms down
      shakeBoost = Math.max(0, shakeBoost - dt * 2.0);
      const speed = Math.hypot(spring.vx, spring.vz) + Math.abs(jiggle.vel) * 0.5;
      windUniforms.uTreeTime.value = t;
      windUniforms.uTreeWind.value = 0.84 + clamp(speed * 0.55, 0, 2.0) * 0.5 + shakeBoost * 0.38;

      awake += (awakeTarget - awake) * (1 - Math.exp(-1.4 * dt));
      updateGlow(t);
      updateOrnaments(dt);
      updateClumps(dt);

      // canopy lights follow the bent trunk
      bendAt(STAR_Y, _pA);
      starLight.position.set(_pA.x, STAR_Y - 0.1, _pA.z);
      for (const c of canopyBase) {
        bendAt(c.pos.y, _pA);
        c.light.position.set(c.pos.x + _pA.x, c.pos.y, c.pos.z + _pA.z);
      }
      bendAt(8.5, _pA);
      heartLight.position.set(_pA.x, 8.5 + Math.sin(t * 0.3) * 0.4, _pA.z);

      treeLightUniforms.uTime.value = t;
      treeLightUniforms.uAwake.value = awake;

      // star — lit by the arriving decoration wave
      bendAt(STAR_Y, _pA);
      starGroup.position.set(_pA.x, STAR_Y, _pA.z);
      const pulse = 1 + Math.sin(t * 1.7) * 0.035 + Math.sin(t * 4.3) * 0.018;
      starGroup.rotation.y = Math.sin(t * 0.45) * 0.55;
      starGroup.rotation.z = Math.sin(t * 0.61 + 1.1) * 0.06;
      const flash = starWave * (1.0 + awake * 0.5);
      starGroup.scale.setScalar(pulse * (1 + awake * 0.1 + flash * 0.06));
      starGroup.userData.flare.material.rotation = t * 0.12;
      starGroup.userData.flare.scale.setScalar(5.2 * (1 + 0.06 * Math.sin(t * 1.3)) * (1 + awake * 0.28 + flash * 0.16));
      starGroup.userData.halo.scale.setScalar(3.4 * (1 + awake * 0.4 + flash * 0.1));
      starGroup.userData.starMat.emissiveIntensity = 1.1 + awake * 1.1 + flash * 0.5 + 0.1 * Math.sin(t * 2.1);
      starGroup.userData.innerMesh.material.color.setRGB(2.7 + awake * 1.4 + flash * 0.6, 1.75 + awake * 0.95 + flash * 0.4, 0.82 + awake * 0.3 + flash * 0.18);
      starLight.intensity = 10 + awake * 12 + flash * 8;

      for (const c of canopyBase) c.light.intensity = c.light.userData.baseIntensity ?? (c.light.userData.baseIntensity = c.light.intensity);
      heartLight.intensity = awake * 18;
    },

    setScales(pointScale) {
      treeLightUniforms.uScale.value = pointScale;
    },

    getAwake() {
      return awake;
    },
  };

  // initialise matrices before the first update
  tree.update(0.016, 0);
  return tree;
}
