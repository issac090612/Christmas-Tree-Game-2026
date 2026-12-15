import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WORLD, clamp, lerp, smoothstep, snowHeight, makeRNG, fbm } from './util.js';
import {
  createSnowMaps,
  createWoodMaps,
  createStoneMaps,
  createGlowTexture,
  createPlaqueTexture,
  createGalaxyTexture,
} from './textures.js';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

/* ================================================================== *
 *  IMAGE-BASED LIGHTING — a bespoke midnight "studio" baked to PMREM
 * ================================================================== */

export function createEnvironmentMap(renderer) {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x03070f);

  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {},
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 zenith = vec3(0.012, 0.032, 0.075);
        vec3 horizon = vec3(0.055, 0.11, 0.18);
        vec3 ground = vec3(0.008, 0.012, 0.022);
        vec3 col = mix(horizon, zenith, smoothstep(0.0, 0.7, d.y));
        col = mix(ground, col, smoothstep(-0.35, 0.05, d.y));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(60, 32, 20), skyMat));

  const addPanel = (x, y, z, w, h, r, g, b) => {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(r, g, b) });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.3), mat);
    mesh.position.set(x, y, z);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
  };
  // cool moonlit canopy overhead
  addPanel(-6, 24, -6, 16, 9, 1.1, 2.0, 3.6);
  addPanel(10, 16, -14, 13, 8, 0.55, 1.15, 2.3);
  // warm lantern windows around the horizon
  addPanel(18, 1, 12, 9, 5, 6.5, 3.6, 1.45);
  addPanel(-17, 3, 9, 8, 5, 5.2, 2.8, 1.15);
  addPanel(5, 1.5, 20, 6, 4, 4.0, 2.1, 0.8);
  addPanel(-10, 8, 18, 5, 5, 2.7, 2.2, 1.7);
  // bright star glints for crisp reflections on baubles
  const glintMat = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(9, 10, 12) });
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * TAU + 0.31;
    const h = 0.25 + ((i * 37) % 100) / 100 * 0.62;
    const rr = Math.sqrt(1 - h * h);
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.22, 6, 4), glintMat);
    m.position.set(Math.cos(a) * rr * 27, h * 27, Math.sin(a) * rr * 27);
    envScene.add(m);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileCubemapShader();
  const rt = pmrem.fromScene(envScene, 0.035, 0.1, 100);
  envScene.traverse((o) => {
    if (o.isMesh) {
      o.geometry.dispose();
      o.material.dispose();
    }
  });
  pmrem.dispose();
  return rt.texture;
}

/* ================================================================== *
 *  SKY, STARS, MOON
 * ================================================================== */

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vDir;
  uniform vec3 uMoonDir;
  uniform vec3 uGalaxyNormal;
  uniform vec3 uGalaxyCore;
  uniform float uTime;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x),
                  mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y);
    float b = mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
                  mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y);
    return mix(a, b, f.z);
  }
  float fbm3(vec3 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      s += a * noise3(p);
      p = p * 2.03 + 11.7;
      a *= 0.5;
    }
    return s;
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 zenith = vec3(0.0020, 0.006, 0.017);
    vec3 mid = vec3(0.0065, 0.018, 0.040);
    vec3 horizon = vec3(0.016, 0.033, 0.062);
    vec3 col = mix(horizon, mid, smoothstep(-0.03, 0.22, h));
    col = mix(col, zenith, smoothstep(0.16, 0.70, h));

    // the Milky Way — a bright river of star dust with dark rifts
    vec3 gn = normalize(uGalaxyNormal);
    float lat = dot(d, gn);
    float bandWide = exp(-pow(lat * 1.95, 2.0));
    float bandTight = exp(-pow(lat * 4.6, 2.0));
    float clouds = fbm3(d * 3.2 + vec3(4.0, 2.0, 9.0));
    float clouds2 = fbm3(d * 7.2 + vec3(1.0, 7.0, 3.0));
    float dust = smoothstep(0.46, 0.78, fbm3(d * 5.2 + vec3(7.0, 1.0, 4.0)));
    float coreGlow = pow(max(dot(d, normalize(uGalaxyCore)), 0.0), 5.0);
    vec3 bandCol = mix(vec3(0.022, 0.034, 0.070), vec3(0.084, 0.082, 0.110), smoothstep(0.2, 0.85, clouds + coreGlow * 0.5));
    bandCol = mix(bandCol, vec3(0.165, 0.104, 0.076), coreGlow * 0.55);
    col += bandCol * bandWide * (0.34 + clouds * 1.2 + coreGlow * 0.5) * (1.0 - dust * 0.58);
    col += vec3(0.040, 0.052, 0.086) * bandTight * (0.32 + clouds2 * 0.9) * (1.0 - dust * 0.7);

    // broad, cool galactic glow spilling into the rest of the sky
    col += vec3(0.010, 0.014, 0.028) * exp(-pow(lat * 0.8, 2.0)) * (0.6 + clouds);

    // moon halo
    float md = max(dot(d, uMoonDir), 0.0);
    col += vec3(0.20, 0.31, 0.52) * pow(md, 36.0) * 0.10;
    col += vec3(0.45, 0.60, 0.88) * pow(md, 220.0) * 0.15;

    // a breath of low aurora, barely there
    float veil = smoothstep(0.0, 0.22, h) * smoothstep(0.55, 0.20, h);
    float an = fbm3(vec3(d.x * 2.2 + uTime * 0.008, d.y * 6.0, d.z * 2.2 - uTime * 0.006));
    col += vec3(0.010, 0.048, 0.062) * veil * smoothstep(0.5, 0.86, an) * 0.55;

    // horizon haze
    col += vec3(0.010, 0.020, 0.036) * pow(1.0 - max(h, 0.0), 9.0);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const STAR_VERT = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aPhase;
  attribute float aSpike;
  uniform float uTime;
  uniform float uPixelRatio;
  varying vec3 vColor;
  varying float vTw;
  varying float vSpike;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float tw = 0.74 + 0.26 * sin(uTime * (0.7 + fract(aPhase * 7.0) * 1.3) + aPhase * 30.0);
    tw = mix(tw, 1.0, 0.25);
    vColor = aColor;
    vTw = tw;
    vSpike = aSpike;
    gl_PointSize = aSize * uPixelRatio * (0.85 + 0.25 * tw) * (1.0 + aSpike * 0.22);
    gl_Position = projectionMatrix * mv;
  }
`;

const STAR_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vTw;
  varying float vSpike;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv) * 2.0;
    if (d > 1.0) discard;
    float core = smoothstep(0.42, 0.0, d);
    float halo = pow(max(0.0, 1.0 - d), 3.0) * 0.28;
    vec2 p = gl_PointCoord - 0.5;
    float spikes = (exp(-abs(p.y) * 80.0) * exp(-abs(p.x) * 4.5) + exp(-abs(p.x) * 80.0) * exp(-abs(p.y) * 4.5)) * 0.55;
    gl_FragColor = vec4(vColor * (core * 1.7 + halo + spikes * vSpike) * vTw, 1.0);
  }
`;

const gauss = (riso) => Math.sqrt(-2 * Math.log(Math.max(1e-6, riso()))) * Math.cos(TAU * riso());

function createStarfield(galaxyNormal) {
  const riso = makeRNG(8812);
  const count = 6800;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const phase = new Float32Array(count);
  const spike = new Float32Array(count);
  const c = new THREE.Color();
  const R = 430;
  const n = galaxyNormal.clone().normalize();
  const u = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), n).normalize();
  const v = new THREE.Vector3().crossVectors(n, u).normalize();
  const dir = new THREE.Vector3();
  const palette = [
    [0.78, 0.88, 1.16],
    [0.90, 0.95, 1.10],
    [1.00, 0.98, 1.02],
    [1.22, 0.98, 0.72],
    [1.14, 0.86, 0.94],
    [0.76, 1.02, 1.06],
  ];
  const pickColor = (band) => {
    const r = riso();
    if (band) {
      if (r < 0.42) return palette[0];
      if (r < 0.72) return palette[1];
      if (r < 0.9) return palette[2];
      return r < 0.96 ? palette[3] : palette[4];
    }
    if (r < 0.32) return palette[0];
    if (r < 0.58) return palette[1];
    if (r < 0.76) return palette[2];
    if (r < 0.87) return palette[3];
    if (r < 0.94) return palette[4];
    return palette[5];
  };
  const bandCount = Math.floor(count * 0.56);
  const fieldCount = Math.floor(count * 0.34);
  let i = 0;
  // 1) the Milky Way's star dust — a dense river hugging the galactic plane
  while (i < bandCount) {
    const a = riso() * TAU;
    const wide = riso() < 0.24;
    const off = gauss(riso) * (wide ? 0.24 : 0.085);
    dir.copy(u).multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a)).addScaledVector(n, off).normalize();
    if (dir.y < -0.015) continue;
    pos[i * 3] = dir.x * R;
    pos[i * 3 + 1] = dir.y * R;
    pos[i * 3 + 2] = dir.z * R;
    let s, inten;
    if (riso() < 0.028) {
      s = 1.8 + riso() * 0.9;
      inten = 1.15 + riso() * 0.65;
    } else {
      s = 0.72 + Math.pow(riso(), 2.0) * 1.25;
      inten = 0.34 + riso() * 0.75 + (wide ? 0.0 : 0.12);
    }
    const pc = pickColor(true);
    col[i * 3] = pc[0] * inten;
    col[i * 3 + 1] = pc[1] * inten;
    col[i * 3 + 2] = pc[2] * inten;
    size[i] = s;
    phase[i] = riso();
    spike[i] = 0;
    i++;
  }
  // 2) field stars, everywhere above the horizon
  while (i < bandCount + fieldCount) {
    const y = riso() * 1.03 - 0.02;
    const a = riso() * TAU;
    const rr = Math.sqrt(Math.max(0, 1 - y * y));
    pos[i * 3] = Math.cos(a) * rr * R;
    pos[i * 3 + 1] = y * R;
    pos[i * 3 + 2] = Math.sin(a) * rr * R;
    const s = 1.05 + Math.pow(riso(), 1.6) * 1.85;
    const inten = 0.5 + riso() * 1.15;
    const pc = pickColor(false);
    col[i * 3] = pc[0] * inten;
    col[i * 3 + 1] = pc[1] * inten;
    col[i * 3 + 2] = pc[2] * inten;
    size[i] = s;
    phase[i] = riso();
    spike[i] = 0;
    i++;
  }
  // 3) feature stars — bright, coloured, some with tiny diffraction spikes
  while (i < count) {
    const y = riso() * 1.02 - 0.01;
    const a = riso() * TAU;
    const rr = Math.sqrt(Math.max(0, 1 - y * y));
    pos[i * 3] = Math.cos(a) * rr * R;
    pos[i * 3 + 1] = y * R;
    pos[i * 3 + 2] = Math.sin(a) * rr * R;
    const s = 2.5 + Math.pow(riso(), 1.5) * 4.2;
    const inten = 1.55 + Math.pow(riso(), 1.3) * 2.9;
    const pc = pickColor(false);
    col[i * 3] = pc[0] * inten;
    col[i * 3 + 1] = pc[1] * inten;
    col[i * 3 + 2] = pc[2] * inten;
    size[i] = s;
    phase[i] = riso();
    spike[i] = riso() < 0.62 ? 1 : 0.35;
    i++;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  geo.setAttribute('aSpike', new THREE.BufferAttribute(spike, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: STAR_VERT,
    fragmentShader: STAR_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = -5;
  return { points: pts, uniforms: mat.uniforms };
}

/* ================================================================== *
 *  EXTERIOR — outer snowfield, stone dais, firs, horizon ridges
 * ================================================================== */

function outerGroundHeight(x, z) {
  const r = Math.hypot(x, z);
  let h = -5.6;
  const t = smoothstep(17, 52, r);
  const hills = fbm(x * 0.03 + 3.1, (z * 0.03 + 1.7), 12, 4, 0.5) - 0.5;
  const rolling = Math.sin(x * 0.07 + 1.0) * Math.cos(z * 0.065) * 0.22 + Math.sin((x + z) * 0.04) * 0.18;
  h += t * (0.12 + hills * 0.9 + rolling);
  h += smoothstep(80, 190, r) * (hills * 1.1 + 0.15);
  return h;
}

function createPolarTerrain({ radius, rings, segments, height, uvScale, colorFn, fromRadius = 0 }) {
  const positions = [];
  const colors = [];
  const uvs = [];
  const indices = [];
  const col = new THREE.Color();
  const radii = [];
  for (let i = 1; i <= rings; i++) {
    const t = i / rings;
    radii.push(fromRadius + (radius - fromRadius) * Math.pow(t, 0.94));
  }
  // centre vertex
  {
    const h = height(0, 0);
    positions.push(0, h, 0);
    uvs.push(0, 0);
    colorFn(0, 0, h, col);
    colors.push(col.r, col.g, col.b);
  }
  for (let i = 0; i < rings; i++) {
    const r = radii[i];
    for (let j = 0; j < segments; j++) {
      const a = (j / segments) * TAU;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const h = height(x, z);
      positions.push(x, h, z);
      uvs.push(x * uvScale, z * uvScale);
      colorFn(x, z, h, col);
      colors.push(col.r, col.g, col.b);
    }
  }
  for (let j = 0; j < segments; j++) {
    const a = 1 + j;
    const b = 1 + ((j + 1) % segments);
    indices.push(0, b, a);
  }
  for (let i = 0; i < rings - 1; i++) {
    const rowA = 1 + i * segments;
    const rowB = rowA + segments;
    for (let j = 0; j < segments; j++) {
      const j2 = (j + 1) % segments;
      const a = rowA + j;
      const b = rowA + j2;
      const c = rowB + j;
      const d = rowB + j2;
      indices.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createPineGeometry() {
  const parts = [];
  const tiers = [
    { y: 1.25, h: 2.3, r: 1.55 },
    { y: 2.45, h: 2.1, r: 1.24 },
    { y: 3.55, h: 1.9, r: 0.94 },
    { y: 4.55, h: 1.7, r: 0.62 },
  ];
  for (const t of tiers) {
    const g = new THREE.ConeGeometry(t.r, t.h, 9, 1, true);
    g.translate(0, t.y, 0);
    parts.push(g);
  }
  const trunk = new THREE.CylinderGeometry(0.2, 0.28, 1.6, 6);
  trunk.translate(0, 0.8, 0);
  parts.push(trunk);
  const foliage = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());

  const snowParts = [];
  for (const t of tiers) {
    const g = new THREE.ConeGeometry(t.r * 0.72, t.h * 0.48, 9, 1, true);
    g.translate(0, t.y + t.h * 0.3, 0);
    snowParts.push(g);
  }
  const snow = mergeGeometries(snowParts, false);
  snowParts.forEach((p) => p.dispose());
  return { foliage, snow };
}

function createPineInstances(snowMaterial, snowMaps) {
  const { foliage, snow } = createPineGeometry();
  const riso = makeRNG(5103);
  const trees = [];
  // trees on the far side of the dais and out into the snowfield
  for (let i = 0; i < 34; i++) {
    const a = riso() * TAU;
    const r = 20 + Math.pow(riso(), 0.7) * 15;
    const s = 0.55 + riso() * 0.95;
    trees.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, s, rot: riso() * TAU });
  }
  for (let i = 0; i < 64; i++) {
    const a = riso() * TAU;
    const r = 54 + riso() * 75;
    const s = 1.2 + riso() * 1.9;
    trees.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, s, rot: riso() * TAU });
  }
  const foliMat = new THREE.MeshStandardMaterial({
    color: 0x040f19,
    roughness: 0.92,
    metalness: 0,
    flatShading: true,
    side: THREE.DoubleSide,
    envMapIntensity: 0.25,
  });
  const snowMat = new THREE.MeshStandardMaterial({
    color: 0x3f587b,
    roughness: 0.92,
    metalness: 0,
    side: THREE.DoubleSide,
    envMapIntensity: 0.25,
    normalMap: snowMaps.normalMap,
    normalScale: new THREE.Vector2(0.5, 0.5),
  });
  const fol = new THREE.InstancedMesh(foliage, foliMat, trees.length);
  const sn = new THREE.InstancedMesh(snow, snowMat, trees.length);
  const dummy = new THREE.Object3D();
  trees.forEach((t, i) => {
    const y = outerGroundHeight(t.x, t.z);
    dummy.position.set(t.x, y - 0.15, t.z);
    dummy.rotation.set(0, t.rot, 0);
    dummy.scale.setScalar(t.s);
    dummy.updateMatrix();
    fol.setMatrixAt(i, dummy.matrix);
    sn.setMatrixAt(i, dummy.matrix);
  });
  fol.instanceMatrix.needsUpdate = true;
  sn.instanceMatrix.needsUpdate = true;
  fol.frustumCulled = false;
  sn.frustumCulled = false;
  return { fol, sn, foliage, snow };
}

/* ================================================================== *
 *  GLOBE GLASS
 * ================================================================== */

const GLASS_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uShake;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vLocal;
  void main() {
    vec3 p = position;
    vec3 n = normalize(normal);
    float ripple = sin(p.y * 1.15 + uTime * 26.0) * sin(p.x * 0.85 + p.z * 0.7 + uTime * 21.0);
    p += n * ripple * uShake * 0.075;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * n);
    vLocal = normalize(p);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const GLASS_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform vec3 uFrost;
  uniform vec3 uWarm;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vLocal;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float fbm2(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      s += a * vnoise(p);
      p = p * 2.03 + 7.1;
      a *= 0.5;
    }
    return s;
  }

  void main() {
    vec3 N = normalize(vWorldNormal);
    if (!gl_FrontFacing) N = -N;
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float fres = pow(1.0 - ndv, 3.0);
    vec3 R = reflect(-V, N);

    // reflected night: gradient + a pair of soft lights + warm streetlamp glows
    float skyT = smoothstep(-0.25, 0.85, R.y);
    vec3 refl = mix(vec3(0.012, 0.026, 0.055), vec3(0.07, 0.14, 0.27), skyT);
    refl += vec3(0.55, 0.72, 1.0) * pow(max(dot(R, normalize(vec3(-0.42, 0.58, -0.70))), 0.0), 46.0) * 0.9;
    // warm reflections of the LED strands
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      vec3 ldir = normalize(vec3(sin(fi * 2.1 + 0.6), 0.15 + fi * 0.22, cos(fi * 2.1 + 0.6)));
      refl += uWarm * pow(max(dot(R, ldir), 0.0), 18.0) * 0.34;
    }

    // faint frost creeping up from the rim of the glass
    float n1 = fbm2(vLocal.xz * 3.2 + vLocal.y * 1.7);
    float n2 = fbm2(vLocal.xz * 7.0 - vLocal.y * 2.0 + 4.0);
    float low = smoothstep(0.15, -0.82, vLocal.y);
    float frost = smoothstep(0.42, 0.86, low + (n1 - 0.5) * 0.5) * (0.45 + n2 * 0.55);
    // icy scintilla
    vec2 gp = vLocal.xy * 70.0 + vLocal.z * 26.0;
    vec2 cell = floor(gp);
    vec2 cellIn = fract(gp) - 0.5;
    float sparkle = step(0.975, hash21(cell)) * pow(0.5 + 0.5 * sin(uTime * 2.2 + hash21(cell + 4.0) * 30.0), 6.0) * smoothstep(0.36, 0.04, length(cellIn));

    vec3 col = refl * (0.2 + 0.88 * fres);
    col += vec3(0.26, 0.42, 0.68) * fres * 0.27;
    col = mix(col, uFrost * (0.4 + n2 * 0.36), frost * 0.48);
    col += vec3(0.65, 0.8, 1.0) * sparkle * (0.25 + fres) * 0.65;

    // slow curved reflection streak
    float streak = pow(0.5 + 0.5 * sin(vLocal.y * 4.3 + vLocal.x * 2.2 - vLocal.z * 1.3 + 0.4), 24.0);
    col += vec3(0.22, 0.36, 0.58) * streak * 0.045;

    float alpha = clamp(0.014 + fres * 0.5 + frost * 0.17 + sparkle * 0.16, 0.0, 0.87);
    gl_FragColor = vec4(col, alpha);
  }
`;

/* ================================================================== *
 *  LED SHADER (shared look for wrap lights, tree lights etc. live here
 *  for the globe wrap; tree.js has its own wind-aware variant)
 * ================================================================== */

const LED_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uScale;
  uniform float uFlicker;
  uniform float uSurge;
  varying vec3 vColor;
  varying float vGlow;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float slow = 0.5 + 0.5 * sin(uTime * 1.35 + aPhase * 41.0);
    float fast = 0.5 + 0.5 * sin(uTime * 6.3 + aPhase * 123.0);
    float rnd = fract(sin(floor(uTime * 13.0 + aPhase * 53.0) * 12.9898) * 43758.5453);
    float tick = step(0.955, rnd) * (0.35 + 0.65 * rnd);
    float twinkle = mix(0.82 + slow * 0.18, 0.58 + slow * 0.3 + fast * 0.2 - tick * 0.35, uFlicker);
    twinkle = max(twinkle, 0.18) * (1.0 + uSurge * (0.4 + 0.5 * fast));
    vColor = aColor;
    vGlow = twinkle;
    gl_PointSize = clamp(aSize * uScale / max(0.4, -mv.z), 1.2, 96.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const SOFT_POINT_FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vColor;
  varying float vGlow;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv) * 2.0;
    if (d > 1.0) discard;
    float core = smoothstep(0.26, 0.0, d);
    float inner = smoothstep(0.55, 0.0, d);
    float halo = pow(max(0.0, 1.0 - d), 2.8);
    vec3 col = vColor * (core * 2.7 + inner * 0.6 + halo * 0.28) * vGlow;
    gl_FragColor = vec4(col, 1.0);
  }
`;

const GLINT_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  uniform float uTime;
  uniform float uScale;
  varying float vTw;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float p = 0.5 + 0.5 * sin(uTime * 1.4 + aPhase * 37.0);
    vTw = pow(p, 7.0);
    gl_PointSize = clamp(aSize * uScale / max(0.5, -mv.z), 1.0, 16.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const GLINT_FRAG = /* glsl */ `
  varying float vTw;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv) * 2.0;
    if (d > 1.0) discard;
    float a = smoothstep(0.8, 0.0, d);
    gl_FragColor = vec4(vec3(0.72, 0.86, 1.12) * a * (0.25 + vTw * 1.8), 1.0);
  }
`;

function createLedWrap() {
  const riso = makeRNG(9281);
  const positions = [];
  const colors = [];
  const sizes = [];
  const phases = [];
  const wireGroup = new THREE.Group();
  const R = WORLD.GLOBE_R;
  const warmPalette = [
    [1.35, 0.8, 0.36],
    [1.2, 0.65, 0.27],
    [1.5, 0.92, 0.46],
    [1.15, 0.57, 0.23],
    [1.3, 0.73, 0.34],
  ];
  const wireMat = new THREE.MeshStandardMaterial({
    color: 0x3b2e21,
    emissive: 0x23140a,
    emissiveIntensity: 0.28,
    roughness: 0.46,
    metalness: 0.82,
    envMapIntensity: 0.8,
  });
  const strands = [
    { turns: 2.2, phase: 0.4, count: 146, lat0: -0.86, lat1: 1.44 },
    { turns: 2.9, phase: 2.7, count: 166, lat0: -0.8, lat1: 1.42 },
    { turns: 3.4, phase: 4.7, count: 184, lat0: -0.9, lat1: 1.4 },
  ];
  strands.forEach((s, si) => {
    const pts = [];
    const steps = 260;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      // ease the spiral toward the pole
      const lat = lerp(s.lat0, s.lat1, Math.pow(t, 0.92));
      const a = s.phase + t * s.turns * TAU;
      pts.push(new THREE.Vector3(Math.cos(lat) * Math.cos(a) * (R + 0.12), Math.sin(lat) * (R + 0.12), Math.cos(lat) * Math.sin(a) * (R + 0.12)));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const wireGeo = new THREE.TubeGeometry(curve, 260, 0.021, 5, false);
    const wire = new THREE.Mesh(wireGeo, wireMat);
    wire.frustumCulled = false;
    wireGroup.add(wire);
    for (let i = 0; i < s.count; i++) {
      const t = (i + 0.3 + riso() * 0.4) / s.count;
      const p = curve.getPoint(t);
      // nudge outward from the wire so bulbs sit visibly on top of it
      const out = p.clone().normalize().multiplyScalar(0.02);
      positions.push(p.x + out.x, p.y + out.y, p.z + out.z);
      const base = warmPalette[Math.floor(riso() * warmPalette.length)];
      const dim = 0.82 + riso() * 0.34;
      colors.push(base[0] * dim, base[1] * dim, base[2] * dim);
      sizes.push(0.21 + riso() * 0.13);
      phases.push(riso());
    }
  });
  // a bracelet of LEDs around the collar of the base
  for (let i = 0; i < 68; i++) {
    const a = (i / 68) * TAU;
    const r = 8.25;
    const y = -2.32 + Math.sin(a * 3.0) * 0.02;
    positions.push(Math.cos(a) * r, y, Math.sin(a) * r);
    const base = warmPalette[i % warmPalette.length];
    colors.push(base[0] * 0.62, base[1] * 0.62, base[2] * 0.62);
    sizes.push(0.13 + (i % 3) * 0.014);
    phases.push(riso());
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aSize', new THREE.Float32BufferAttribute(sizes, 1));
  geo.setAttribute('aPhase', new THREE.Float32BufferAttribute(phases, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uScale: { value: 1000 },
      uFlicker: { value: 0.5 },
      uSurge: { value: 0 },
    },
    vertexShader: LED_VERT,
    fragmentShader: SOFT_POINT_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 12;
  wireGroup.add(points);
  return { group: wireGroup, points, uniforms: mat.uniforms };
}

/* ================================================================== *
 *  PEDESTAL & BASE
 * ================================================================== */

function createBase(woodMaps) {
  const group = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({
    map: woodMaps.map,
    normalMap: woodMaps.normalMap,
    roughnessMap: woodMaps.roughnessMap,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.55,
  });
  woodMat.map = woodMaps.map.clone();
  woodMat.map.repeat.set(2, 1);
  woodMat.map.needsUpdate = true;
  woodMat.normalMap = woodMaps.normalMap.clone();
  woodMat.normalMap.repeat.set(2, 1);
  woodMat.normalMap.needsUpdate = true;
  woodMat.roughnessMap = woodMaps.roughnessMap.clone();
  woodMat.roughnessMap.repeat.set(2, 1);
  woodMat.roughnessMap.needsUpdate = true;

  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc69a56,
    roughness: 0.28,
    metalness: 1.0,
    envMapIntensity: 1.25,
  });

  // turned ogee profile from foot to lip
  const ctrl = [
    [6.25, -4.72],
    [7.4, -4.72],
    [8.08, -4.65],
    [8.46, -4.45],
    [8.57, -4.2],
    [8.5, -3.96],
    [8.2, -3.72],
    [8.02, -3.38],
    [7.99, -3.02],
    [8.08, -2.7],
    [8.27, -2.38],
    [8.5, -2.04],
    [8.72, -1.72],
    [8.86, -1.45],
    [8.92, -1.22],
    [8.94, -1.06],
  ];
  const curve = new THREE.SplineCurve(ctrl.map((p) => new THREE.Vector2(p[0], p[1])));
  const profile = curve.getPoints(96);
  const lathe = new THREE.LatheGeometry(profile, 144);
  const body = new THREE.Mesh(lathe, woodMat);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // bottom plug (so the pedestal reads as closed from low angles)
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(6.3, 6.3, 0.06, 72), woodMat);
  foot.position.y = -4.74;
  foot.receiveShadow = true;
  group.add(foot);

  const addTorus = (radius, tube, y, mat = brassMat) => {
    const m = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 16, 160), mat);
    m.rotation.x = Math.PI / 2;
    m.position.y = y;
    m.castShadow = true;
    group.add(m);
    return m;
  };
  addTorus(8.94, 0.12, -1.06);
  addTorus(8.0, 0.04, -3.02);
  addTorus(8.52, 0.085, -4.17);
  addTorus(6.32, 0.08, -4.69);

  // a row of brass studs
  const studGeo = new THREE.SphereGeometry(0.085, 12, 8);
  const studs = new THREE.InstancedMesh(studGeo, brassMat, 36);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * TAU;
    const r = 8.08;
    dummy.position.set(Math.cos(a) * r, -2.06, Math.sin(a) * r);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    studs.setMatrixAt(i, dummy.matrix);
  }
  group.add(studs);

  // snow dusted along the collar
  const snowMat = new THREE.MeshStandardMaterial({
    color: 0x8ea5c0,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.14,
  });
  const snowRing = new THREE.Mesh(new THREE.TorusGeometry(8.88, 0.24, 14, 144), snowMat);
  snowRing.rotation.x = Math.PI / 2;
  snowRing.scale.y = 0.62;
  snowRing.position.y = -1.0;
  group.add(snowRing);
  const lumpGeo = new THREE.IcosahedronGeometry(1, 2);
  const lumps = new THREE.InstancedMesh(lumpGeo, snowMat, 30);
  const lr = makeRNG(441);
  for (let i = 0; i < 30; i++) {
    const a = lr() * TAU;
    const r = 8.82 + lr() * 0.14;
    dummy.position.set(Math.cos(a) * r, -0.96 + lr() * 0.04, Math.sin(a) * r);
    dummy.rotation.set(lr() * 3, lr() * 3, lr() * 3);
    dummy.scale.set(0.22 + lr() * 0.3, 0.07 + lr() * 0.08, 0.18 + lr() * 0.26);
    dummy.updateMatrix();
    lumps.setMatrixAt(i, dummy.matrix);
  }
  lumps.castShadow = true;
  group.add(lumps);

  // engraved plaque
  const plaqueTex = createPlaqueTexture();
  const plaque = new THREE.Mesh(
    new THREE.PlaneGeometry(2.25, 0.65),
    new THREE.MeshStandardMaterial({
      map: plaqueTex,
      roughness: 0.42,
      metalness: 0.55,
      envMapIntensity: 0.8,
      emissive: 0x2b1d0e,
      emissiveMap: plaqueTex,
      emissiveIntensity: 0.35,
    })
  );
  plaque.position.set(0, -2.76, 8.26);
  plaque.rotation.x = -0.05;
  group.add(plaque);
  // slim brass frame bars around the plaque
  const frameMat = brassMat;
  for (const [x, y, w, h] of [
    [0, 0.34, 2.32, 0.035],
    [0, -0.34, 2.32, 0.035],
  ]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.04), frameMat);
    bar.position.set(x, -2.76 + y, 8.27);
    group.add(bar);
  }

  // top finial where the LED strands gather
  const cap = new THREE.Group();
  const capProfile = [
    new THREE.Vector2(0.02, 0.0),
    new THREE.Vector2(0.3, 0.03),
    new THREE.Vector2(0.4, 0.12),
    new THREE.Vector2(0.3, 0.2),
    new THREE.Vector2(0.14, 0.24),
    new THREE.Vector2(0.1, 0.36),
    new THREE.Vector2(0.16, 0.44),
    new THREE.Vector2(0.17, 0.52),
    new THREE.Vector2(0.08, 0.62),
    new THREE.Vector2(0.02, 0.66),
  ];
  const capMesh = new THREE.Mesh(new THREE.LatheGeometry(capProfile, 32), brassMat);
  cap.add(capMesh);
  const loop = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.045, 10, 28), brassMat);
  loop.position.y = 0.82;
  cap.add(loop);
  cap.position.set(0, WORLD.GLOBE_R + 0.02, 0);
  group.add(cap);

  return { group, materials: { woodMat, brassMat, snowMat } };
}

function createDais(snowMaps) {
  const group = new THREE.Group();
  const stoneMaps = createStoneMaps();
  const stoneMat = new THREE.MeshStandardMaterial({
    map: stoneMaps.map,
    normalMap: stoneMaps.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughness: 0.9,
    metalness: 0.02,
    envMapIntensity: 0.3,
  });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(13.6, 14.4, 1.7, 96, 2, false), stoneMat);
  body.position.y = -5.38;
  body.receiveShadow = true;
  body.castShadow = false;
  group.add(body);
  // stone rim ring
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x4a566b,
    roughness: 0.85,
    metalness: 0.04,
    envMapIntensity: 0.35,
  });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(13.62, 0.22, 10, 144), rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = -4.56;
  group.add(rim);

  const snowMat = new THREE.MeshStandardMaterial({
    color: 0x5d7898,
    roughness: 0.92,
    metalness: 0.0,
    normalMap: snowMaps.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    envMapIntensity: 0.12,
  });
  const capCtrl = [
    [0.02, 0.14],
    [4, 0.13],
    [8, 0.108],
    [11, 0.085],
    [12.9, 0.03],
    [13.7, -0.12],
    [14.0, -0.46],
    [13.85, -0.74],
  ];
  const capCurve = new THREE.SplineCurve(capCtrl.map((p) => new THREE.Vector2(p[0], p[1])));
  const capProfile = capCurve.getPoints(50);
  const cap = new THREE.Mesh(new THREE.LatheGeometry(capProfile, 144), snowMat);
  cap.position.y = -4.54;
  cap.receiveShadow = true;
  group.add(cap);

  // snow clumps & stones nestled around the rim
  const riso = makeRNG(7001);
  const rockGeo = new THREE.DodecahedronGeometry(1, 1);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x39465c, roughness: 0.95, metalness: 0.03, envMapIntensity: 0.25 });
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, 16);
  const snowLumps = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), snowMat, 26);
  const d = new THREE.Object3D();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU + riso() * 0.25;
    const r = 13.92 + riso() * 0.35;
    d.position.set(Math.cos(a) * r, -4.82 + riso() * 0.08, Math.sin(a) * r);
    d.rotation.set(riso() * 3, riso() * 3, riso() * 3);
    d.scale.set(0.45 + riso() * 0.55, 0.32 + riso() * 0.3, 0.5 + riso() * 0.5);
    d.updateMatrix();
    rocks.setMatrixAt(i, d.matrix);
  }
  for (let i = 0; i < 26; i++) {
    const a = riso() * TAU;
    const r = 13.2 + riso() * 1.1;
    d.position.set(Math.cos(a) * r, -4.45 + riso() * 0.07, Math.sin(a) * r);
    d.rotation.set(riso() * 3, riso() * 3, riso() * 3);
    d.scale.set(0.55 + riso() * 0.65, 0.12 + riso() * 0.1, 0.5 + riso() * 0.55);
    d.updateMatrix();
    snowLumps.setMatrixAt(i, d.matrix);
  }
  group.add(rocks, snowLumps);
  return { group, cap };
}

/* ================================================================== *
 *  INTERIOR SNOWFIELD
 * ================================================================== */

function createSnowField(snowMaps) {
  const colorFn = (x, z, h, col) => {
    const r = Math.hypot(x, z);
    const n = fbm(x * 0.28 + 5.1, z * 0.28 + 2.6, 44, 3, 0.55);
    const fine = fbm(x * 1.3 + 1.2, z * 1.3 - 0.4, 17, 2, 0.5);
    const crest = smoothstep(0.25, 0.65, h) * 0.06;
    const shaded = smoothstep(8.5, 11.8, r) * 0.025;
    col.setRGB(
      0.062 + n * 0.04 + crest * 0.22 + fine * 0.018 - shaded,
      0.082 + n * 0.038 + crest * 0.21 + fine * 0.014 - shaded,
      0.128 + n * 0.036 + crest * 0.16 + fine * 0.01 - shaded * 0.4
    );
  };
  const geo = createPolarTerrain({
    radius: WORLD.SNOW_R,
    rings: 88,
    segments: 220,
    height: snowHeight,
    uvScale: 0.15,
    colorFn,
  });
  const normalMap = snowMaps.normalMap.clone();
  normalMap.needsUpdate = true;
  const roughnessMap = snowMaps.roughnessMap.clone();
  roughnessMap.needsUpdate = true;
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.0,
    normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap,
    envMapIntensity: 0.11,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'snowfield';
  return mesh;
}

function createSnowSparkles() {
  const riso = makeRNG(1212);
  const count = 1150;
  const pos = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const phase = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const a = riso() * TAU;
    const r = Math.sqrt(riso()) * 11.3;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    pos[i * 3] = x;
    pos[i * 3 + 1] = snowHeight(x, z) + 0.025 + riso() * 0.025;
    pos[i * 3 + 2] = z;
    size[i] = 0.022 + Math.pow(riso(), 3) * 0.075;
    phase[i] = riso() * 100;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uScale: { value: 1000 } },
    vertexShader: GLINT_VERT,
    fragmentShader: GLINT_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 1;
  return { points: pts, uniforms: mat.uniforms };
}

/* ================================================================== *
 *  LIGHTS
 * ================================================================== */

function createLights(scene) {
  const hemi = new THREE.HemisphereLight(0x6c90cc, 0x0a1322, 0.22);
  scene.add(hemi);

  const moon = new THREE.DirectionalLight(0xb7d1ff, 0.72);
  moon.position.set(-11, 23, 9);
  moon.target.position.set(0, 4.5, 0);
  moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  moon.shadow.camera.left = -12.5;
  moon.shadow.camera.right = 12.5;
  moon.shadow.camera.top = 15;
  moon.shadow.camera.bottom = -12;
  moon.shadow.camera.near = 2;
  moon.shadow.camera.far = 50;
  moon.shadow.bias = -0.00035;
  moon.shadow.normalBias = 0.035;
  moon.shadow.radius = 2.2;
  scene.add(moon);
  scene.add(moon.target);

// a cool shaft from above: its soft disc of light makes the fir cast a
  // circular shadow in the middle of the snowfield
  const crownSpot = new THREE.SpotLight(0xbdd8ff, 220, 64, 0.67, 0.82, 2);
  crownSpot.position.set(0.6, 25.5, 3.4);
  crownSpot.target.position.set(0, 0.2, 0);
  crownSpot.castShadow = true;
  crownSpot.shadow.mapSize.set(1536, 1536);
  crownSpot.shadow.camera.near = 4;
  crownSpot.shadow.camera.far = 36;
  crownSpot.shadow.bias = -0.0003;
  crownSpot.shadow.normalBias = 0.04;
  crownSpot.shadow.radius = 3.5;
  scene.add(crownSpot);
  scene.add(crownSpot.target);

  // warm spill from the illuminated globe exterior
  const warmLights = [
    { pos: [12.5, 4.0, 12.5], color: 0xffb469, intensity: 18, dist: 34 },
    { pos: [-13, 11.5, 7.5], color: 0xffbd7a, intensity: 14, dist: 34 },
    { pos: [4, 17.5, -12.5], color: 0xffa95c, intensity: 16, dist: 34 },
  ];
  for (const w of warmLights) {
    const l = new THREE.PointLight(w.color, w.intensity, w.dist, 2);
    l.position.set(...w.pos);
    scene.add(l);
  }

  return { hemi, moon, crownSpot };
}

/* ================================================================== *
 *  WORLD ASSEMBLY
 * ================================================================== */

export function createWorld(scene, renderer) {
  scene.fog = new THREE.FogExp2(0x081321, 0.0028);
  const envTexture = createEnvironmentMap(renderer);
  scene.environment = envTexture;

  const snowMaps = createSnowMaps();
  const woodMaps = createWoodMaps();
  const glow = createGlowTexture();

  /* ---------- interior container ---------- */
  const tiltRoot = new THREE.Group();
  tiltRoot.name = 'globeTiltRoot';
  tiltRoot.position.set(0, WORLD.GLOBE_Y, 0);
  scene.add(tiltRoot);
  const contentRoot = new THREE.Group();
  contentRoot.name = 'interior';
  contentRoot.position.set(0, -WORLD.GLOBE_Y, 0);
  tiltRoot.add(contentRoot);

  const snowfield = createSnowField(snowMaps);
  contentRoot.add(snowfield);
  const sparkles = createSnowSparkles();
  contentRoot.add(sparkles.points);

  // circular pooling shadow under the canopy, baked as a soft contact disc
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 256;
  shadowCanvas.height = 256;
  {
    const ctx = shadowCanvas.getContext('2d');
    const g = ctx.createRadialGradient(128, 128, 4, 128, 128, 124);
    g.addColorStop(0, 'rgba(3,10,24,0.92)');
    g.addColorStop(0.42, 'rgba(3,10,24,0.78)');
    g.addColorStop(0.7, 'rgba(4,12,27,0.46)');
    g.addColorStop(0.88, 'rgba(4,12,27,0.14)');
    g.addColorStop(1, 'rgba(4,12,27,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  }
  const shadowTex = new THREE.CanvasTexture(shadowCanvas);
  shadowTex.needsUpdate = true;
  // …draped over the snowfield so the round shadow hugs every drift
  const shadowGeo = (() => {
    const radius = 7.7;
    const rings = 22;
    const segs = 72;
    const pos = [0, snowHeight(0, 0) + 0.035, 0];
    const uv = [0.5, 0.5];
    const idx = [];
    for (let i = 1; i <= rings; i++) {
      const r = radius * (i / rings);
      for (let j = 0; j < segs; j++) {
        const a = (j / segs) * TAU;
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        pos.push(x, snowHeight(x, z) + 0.035, z);
        uv.push(0.5 + (x / radius) * 0.5, 0.5 + (z / radius) * 0.5);
      }
    }
    for (let j = 0; j < segs; j++) {
      idx.push(0, 1 + ((j + 1) % segs), 1 + j);
    }
    for (let i = 0; i < rings - 1; i++) {
      const rowA = 1 + i * segs;
      const rowB = rowA + segs;
      for (let j = 0; j < segs; j++) {
        const j2 = (j + 1) % segs;
        const a = rowA + j;
        const b = rowA + j2;
        const c = rowB + j;
        const d = rowB + j2;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  })();
  const contactShadow = new THREE.Mesh(
    shadowGeo,
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      color: 0xffffff,
      opacity: 0.68,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      fog: false,
      side: THREE.DoubleSide,
    })
  );
  contactShadow.renderOrder = 1;
  contentRoot.add(contactShadow);

  /* ---------- glass shell ---------- */
  const glassUniforms = {
    uTime: { value: 0 },
    uShake: { value: 0 },
    uFrost: { value: new THREE.Color().setRGB(0.42, 0.58, 0.8) },
    uWarm: { value: new THREE.Color().setRGB(1.0, 0.6, 0.26) },
  };
  const glassMat = new THREE.ShaderMaterial({
    uniforms: glassUniforms,
    vertexShader: GLASS_VERT,
    fragmentShader: GLASS_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    fog: false,
  });
  const glass = new THREE.Mesh(new THREE.SphereGeometry(WORLD.GLOBE_R, 128, 96), glassMat);
  glass.renderOrder = 10;
  glass.frustumCulled = false;
  tiltRoot.add(glass);

  /* ---------- LED wraps around the glass ---------- */
  const led = createLedWrap();
  led.group.position.set(0, 0, 0);
  tiltRoot.add(led.group);

  /* ---------- pedestal & dais ---------- */
  const base = createBase(woodMaps);
  scene.add(base.group);
  const dais = createDais(snowMaps);
  scene.add(dais.group);

  /* ---------- sky, stars, galaxy, moon ---------- */
  const galaxyNormal = new THREE.Vector3(0.42, 0.34, 0.84).normalize();
  const galaxyCore = new THREE.Vector3(-0.74, 0.14, 0.31).normalize();
  const galaxySpiralDir = new THREE.Vector3(-0.58, 0.14, -0.8).normalize();
  const moonDir = new THREE.Vector3(0.42, 0.28, -0.86).normalize();
  const skyUniforms = {
    uMoonDir: { value: moonDir },
    uGalaxyNormal: { value: galaxyNormal },
    uGalaxyCore: { value: galaxyCore },
    uTime: { value: 0 },
  };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(480, 48, 32),
    new THREE.ShaderMaterial({
      uniforms: skyUniforms,
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    })
  );
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  scene.add(sky);
  const stars = createStarfield(galaxyNormal);
  scene.add(stars.points);

  // a real spiral galaxy of star dust hanging far beyond the glass
  const galaxyTexture = createGalaxyTexture(768);
  const galaxy = new THREE.Mesh(
    new THREE.PlaneGeometry(170, 170),
    new THREE.MeshBasicMaterial({
      map: galaxyTexture,
      color: new THREE.Color().setRGB(1.38, 1.2, 1.56),
      transparent: true,
      opacity: 0.86,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      fog: false,
    })
  );
  galaxy.position.copy(galaxySpiralDir).multiplyScalar(428);
  galaxy.lookAt(0, 0, 0);
  galaxy.rotateZ(0.58);
  galaxy.renderOrder = -6;
  galaxy.frustumCulled = false;
  scene.add(galaxy);

  const moonGroup = new THREE.Group();
  const moonCore = new THREE.Mesh(
    new THREE.SphereGeometry(2.6, 32, 20),
    new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(1.1, 1.35, 1.95), fog: false })
  );
  moonCore.position.copy(moonDir).multiplyScalar(418);
  const moonGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glow,
      color: new THREE.Color().setRGB(0.2, 0.3, 0.54),
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    })
  );
  moonGlow.position.copy(moonDir).multiplyScalar(416);
  moonGlow.scale.setScalar(24);
  moonGroup.add(moonGlow, moonCore);
  moonGroup.renderOrder = -8;
  scene.add(moonGroup);

  /* ---------- outer snowfield and far firs ---------- */
  const outerColorFn = (x, z, h, col) => {
    const r = Math.hypot(x, z);
    const n = fbm(x * 0.035 + 5.0, z * 0.035 - 2.0, 14, 3, 0.5);
    const t = clamp((h + 5.4) / 5.5, 0, 1);
    const warmNear = smoothstep(30, 15, r) * 0.012;
    col.setRGB(
      lerp(0.012, 0.032, t) + n * 0.010 + warmNear,
      lerp(0.018, 0.042, t) + n * 0.012 + warmNear * 0.7,
      lerp(0.038, 0.078, t) + n * 0.018 + warmNear * 0.25
    );
  };
  const outerSnowMaps = createSnowMaps();
  const outerGeo = createPolarTerrain({
    radius: 240,
    rings: 56,
    segments: 128,
    height: outerGroundHeight,
    uvScale: 0.032,
    colorFn: outerColorFn,
  });
  const outerMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.93,
    metalness: 0.0,
    normalMap: outerSnowMaps.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    envMapIntensity: 0.1,
  });
  const outerGround = new THREE.Mesh(outerGeo, outerMat);
  outerGround.receiveShadow = true;
  scene.add(outerGround);

  const pines = createPineInstances(outerMat, snowMaps);
  scene.add(pines.fol, pines.sn);

  /* ---------- lights ---------- */
  const lights = createLights(scene);

  const uniformsList = [led.uniforms, sparkles.uniforms, glassUniforms, stars.uniforms, skyUniforms];
  const _glassBase = new THREE.Color();

  const world = {
    scene,
    envTexture,
    snowMaps,
    glow,
    tiltRoot,
    contentRoot,
    snowfield,
    glass,
    glassUniforms,
    led,
    ledUniforms: led.uniforms,
    base,
    dais,
    sky,
    skyUniforms,
    stars,
    starUniforms: stars.uniforms,
    moonGroup,
    outerGround,
    pines,
    galaxy,
    galaxyTexture,
    lights,
    sparkles,
    sparkleUniforms: sparkles.uniforms,
    contactShadow,

    update(time) {
      skyUniforms.uTime.value = time;
      stars.uniforms.uTime.value = time;
      glassUniforms.uTime.value = time;
      led.uniforms.uTime.value = time;
      sparkles.uniforms.uTime.value = time;
    },
    setPointScale(scale) {
      led.uniforms.uScale.value = scale;
      sparkles.uniforms.uScale.value = scale;
      stars.uniforms.uPixelRatio.value = Math.min(window.devicePixelRatio || 1, 2);
    },
  };
  return world;
}
