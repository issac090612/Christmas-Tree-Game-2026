import '@fontsource/cormorant-garamond/400.css';
import '@fontsource/cormorant-garamond/500.css';
import '@fontsource/cormorant-garamond/600.css';
import '@fontsource/cormorant-garamond/400-italic.css';
import '@fontsource/manrope/300.css';
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import './style.css';

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

import { createWorld } from './world.js';
import { createTree } from './tree.js';
import { Snowfall, SnowBurst, SparkleBurst, Footprints } from './snow.js';
import { createFootprintTexture } from './textures.js';
import { Soundscape } from './audio.js';
import { LensSnow } from './lensSnow.js';
import {
  WORLD,
  clamp,
  lerp,
  damp,
  dampAngle,
  easeInOutCubic,
  snowHeight,
  makeRNG,
} from './util.js';

const TAU = Math.PI * 2;
const DPR_CAP = 1.6;
const EYE_HEIGHT = 0.77;
const FP_PITCH_MIN = -0.88;
const FP_PITCH_MAX = 1.32;
const ORBIT_PITCH_MIN = -0.02;
const ORBIT_PITCH_MAX = 0.6;
const AWAKEN_ORBIT_HOLD = 7.0;
const SNOW_DRAIN_TIME = 15.0;
const TOUR_DURATION = 26.0;

const EMBER_SPOTS = [
  { angle: 0.24, radius: 6.7 },
  { angle: 2.24, radius: 5.35 },
  { angle: 2.98, radius: 7.2 },
  { angle: 3.86, radius: 9.75 },
  { angle: 4.92, radius: 6.85 },
  { angle: 5.82, radius: 10.2 },
];

const SPARK_COLORS = [
  [2.8, 1.75, 0.75],
  [2.35, 2.0, 1.15],
  [1.1, 1.5, 2.35],
  [2.3, 1.15, 0.95],
  [2.6, 1.45, 0.55],
];

/* ------------------------------------------------------------------ *
 *  FILM GRADE — vignette, grain, split tone + anamorphic / halation glow
 * ------------------------------------------------------------------ */

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVignette: { value: 0.4 },
    uGrain: { value: 0.022 },
    uAberration: { value: 0.0011 },
    uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
    uStreak: { value: 0.16 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uAberration;
    uniform float uStreak;
    uniform vec2 uTexel;
    varying vec2 vUv;
    float hash(vec2 p) {
      p = fract(p * vec2(443.897, 441.423));
      p += dot(p, p.yx + 19.19);
      return fract((p.x + p.y) * p.x);
    }
    void main() {
      vec2 uv = vUv;
      vec2 d = uv - 0.5;
      float r2 = dot(d, d);
      vec2 off = d * (r2 * uAberration * 2.0);
      vec3 col;
      col.r = texture2D(tDiffuse, uv + off).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - off).b;

      // film halation — a soft, warm bleed around bright lamps
      vec3 halo = vec3(0.0);
      halo += texture2D(tDiffuse, uv + vec2(2.4, 1.8) * uTexel).rgb;
      halo += texture2D(tDiffuse, uv + vec2(-2.4, 1.5) * uTexel).rgb;
      halo += texture2D(tDiffuse, uv + vec2(1.5, -2.2) * uTexel).rgb;
      halo += texture2D(tDiffuse, uv + vec2(-1.7, -1.9) * uTexel).rgb;
      halo *= 0.25;
      float hm = smoothstep(0.72, 2.0, max(halo.r, max(halo.g, halo.b)));
      col += halo * hm * vec3(0.36, 0.2, 0.09) * 0.42;

      // anamorphic horizontal flare off very bright cores
      vec3 streak = vec3(0.0);
      float wsum = 0.0;
      for (int i = 1; i <= 6; i++) {
        float fi = float(i);
        vec2 so = vec2(fi * fi * 1.45 * uTexel.x, 0.0);
        vec3 a = texture2D(tDiffuse, uv + so).rgb;
        vec3 b = texture2D(tDiffuse, uv - so).rgb;
        float wa = 1.0 / fi;
        float ma = smoothstep(0.95, 2.6, max(a.r, max(a.g, a.b)));
        float mb = smoothstep(0.95, 2.6, max(b.r, max(b.g, b.b)));
        streak += (a * ma + b * mb) * wa;
        wsum += 2.0 * wa;
      }
      streak /= max(wsum, 0.0001);
      float sm = smoothstep(0.75, 2.2, max(streak.r, max(streak.g, streak.b)));
      col += streak * sm * uStreak * vec3(0.34, 0.52, 1.05);

      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      // teal night in the shadows, lamplight in the highlights
      vec3 cool = col * vec3(0.86, 0.975, 1.11);
      vec3 warm = col * vec3(1.075, 1.0, 0.905);
      col = mix(cool, warm, smoothstep(0.025, 0.78, l));
      // a touch more saturation for a cinematic, filmic palette
      float l2 = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l2), col, 1.1);

      // vignette
      float vig = smoothstep(0.86, 0.28, length(uv - 0.5));
      col *= mix(1.0 - uVignette, 1.0, vig);

      // fine animated grain
      float g = hash(uv * vec2(1920.0, 1080.0) + fract(uTime) * 74.31) - 0.5;
      col += g * uGrain * (0.35 + 0.65 * (1.0 - l2));
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};

/* ------------------------------------------------------------------ *
 *  DEPTH OF FIELD — far-field bokeh driven by the scene depth texture
 * ------------------------------------------------------------------ */

class DepthOfFieldPass extends Pass {
  constructor() {
    super();
    this.needsSwap = true;
    this.camera = null;
    this.focusFar = 22;
    this.range = 38;
    this.maxBlur = 3.2;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: null },
        uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
        uFocusFar: { value: 22 },
        uRange: { value: 38 },
        uMaxBlur: { value: 3.2 },
        uNear: { value: 0.05 },
        uFar: { value: 1400 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        #include <packing>
        uniform sampler2D tDiffuse;
        uniform sampler2D tDepth;
        uniform vec2 uTexel;
        uniform float uFocusFar;
        uniform float uRange;
        uniform float uMaxBlur;
        uniform float uNear;
        uniform float uFar;
        varying vec2 vUv;

        float viewDistance(vec2 uv) {
          float d = texture2D(tDepth, uv).x;
          return -perspectiveDepthToViewZ(d, uNear, uFar);
        }

        void main() {
          vec3 center = texture2D(tDiffuse, vUv).rgb;
          float depth = viewDistance(vUv);
          float blur = smoothstep(uFocusFar, uFocusFar + uRange, depth) * uMaxBlur;
          if (blur < 0.35) {
            gl_FragColor = vec4(center, 1.0);
            return;
          }
          vec2 texel = uTexel * blur;
          vec3 acc = center;
          float weight = 1.0;
          for (int i = 0; i < 12; i++) {
            float fi = float(i);
            float a = fi * 2.39996323;
            float rr = sqrt((fi + 0.5) / 12.0);
            vec2 offset = vec2(cos(a), sin(a)) * rr * texel;
            vec2 uv = clamp(vUv + offset, vec2(0.001), vec2(0.999));
            float sd = viewDistance(uv);
            // Keep sharp foreground from smearing across the blurred far field.
            float w = mix(0.16, 1.0, smoothstep(uFocusFar - 2.0, uFocusFar + 2.0, sd));
            acc += texture2D(tDiffuse, uv).rgb * w;
            weight += w;
          }
          gl_FragColor = vec4(acc / weight, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  render(renderer, writeBuffer, readBuffer) {
    const u = this.material.uniforms;
    const depthTex = readBuffer.depthTexture;
    if (!depthTex) return;
    u.tDiffuse.value = readBuffer.texture;
    u.tDepth.value = depthTex;
    u.uTexel.value.set(1 / Math.max(1, readBuffer.width), 1 / Math.max(1, readBuffer.height));
    u.uFocusFar.value = this.focusFar;
    u.uRange.value = this.range;
    u.uMaxBlur.value = this.maxBlur * renderer.getPixelRatio();
    u.uNear.value = this.camera ? this.camera.near : 0.05;
    u.uFar.value = this.camera ? this.camera.far : 1400;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }

  dispose() {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

/* ------------------------------------------------------------------ *
 *  DOM CACHE
 * ------------------------------------------------------------------ */

const $ = (id) => document.getElementById(id);
const dom = {};
function cacheDom() {
  [
    'scene', 'lens-fx', 'loader', 'loader-fill', 'loader-status', 'fatal', 'fatal-text', 'letterbox',
    'top-tools', 'sound-btn', 'help-btn', 'cinematic-btn', 'tour-btn', 'hud', 'ember-count', 'ember-pips',
    'prompt', 'prompt-text', 'prompt-key', 'controls-hint', 'touch-ui', 'joystick', 'joystick-knob',
    'touch-push', 'touch-jump', 'cinematic-chip', 'tour-chip', 'snow-meter', 'snow-meter-fill',
    'banner', 'banner-overline', 'banner-title',
    'banner-sub', 'completion', 'continue-btn', 'completion-cinematic', 'help', 'help-close', 'help-ok',
  ].forEach((id) => {
    dom[id.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = $(id);
  });
}

/* ------------------------------------------------------------------ *
 *  GLOBALS
 * ------------------------------------------------------------------ */

let renderer, scene, camera, composer, bloomPass, dofPass, gradePass, outputPass, fxaaPass;
let world, tree, snowfall, snowBurst, sparkleBurst, footprints, audio, lensSnow;
let cameraFill;
let mainRng;
let clock;
let elapsed = 0;
let embers = [];
let started = false;
let bannerTimer = 0;
let hintTimer = 0;
let promptShown = false;
let frameCount = 0;
let fpsAccum = 0;
let fpsFrames = 0;
let qualityReduced = false;
let audioUnlocked = false;

const keys = new Set();
const coarsePointer = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
const isTouch = coarsePointer || (navigator.maxTouchPoints > 0 && window.innerWidth < 900);

const stick = { x: 0, y: 0, mag: 0, active: false, pointerId: null };
let touchPushHeld = false;
const canvasPointers = new Map();
let pinchState = null;

const cam = {
  mode: 'play',
  fpYaw: 0,
  fpPitch: 0.2,
  eyeBaseY: null,
  bobPhase: 0,
  moveBlend: 0,
  orbitYaw: 0.38,
  orbitPitch: 0.115,
  orbitZoom: 1,
  orbitAutoPause: 0,
  tourTime: 0,
  trauma: 0,
  transition: null,
  dragging: false,
  pointerId: null,
  lastX: 0,
  lastY: 0,
  fov: 72,
};

const player = {
  x: WORLD.SPAWN.x,
  z: WORLD.SPAWN.z,
  yOff: 0,
  vy: 0,
  grounded: true,
  heading: Math.atan2(-WORLD.SPAWN.x, -WORLD.SPAWN.z),
  vx: 0,
  vz: 0,
  speed: 0,
  pushCooldown: 0,
  bumpCooldown: 0,
  bumpArmed: true,
  footAcc: 0,
  footSide: 1,
};

const state = {
  phase: 'boot',
  phaseTime: 0,
  embers: 0,
  total: WORLD.EMBER_COUNT,
  awakened: false,
  awakenPending: 0,
  completionOpen: false,
  helpOpen: false,
  awakenFountain: 0,
  fountainAccum: 0,
  dustAccum: 0,
  snowRise: 0,
  snowRiseAcc: 0,
  nearTree: false,
  pendingBursts: [],
  cinematicPush: false,
  snowLevel: 1,
  snowPct: -1,
};

const wobble = { x: 0, z: 0, vx: 0, vz: 0 };
const fx = { surge: 0, glassShake: 0, shakeT: 0, shakeDur: 2.05, shakePower: 0 };

const _look = new THREE.Vector3();
const _posePos = new THREE.Vector3();
const _poseQuat = new THREE.Quaternion();
const _fpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _mat4 = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);
const _tmp = new THREE.Vector3();
const _pushDir = new THREE.Vector3();
const _globeLook = new THREE.Vector3(0, 10.1, 0);

/* ------------------------------------------------------------------ *
 *  LOADER & FATAL
 * ------------------------------------------------------------------ */

function setLoader(pct, text) {
  if (dom.loaderFill) dom.loaderFill.style.width = `${clamp(pct, 0, 100)}%`;
  if (text && dom.loaderStatus) dom.loaderStatus.textContent = text;
}

function showFatal(message) {
  console.error('[Christmas Tree]', message);
  if (dom.loader) dom.loader.classList.add('is-hidden');
  if (dom.fatal) {
    dom.fatal.classList.add('is-visible');
    if (dom.fatalText) dom.fatalText.textContent = message;
  }
}

const nextFrame = () =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

/* ------------------------------------------------------------------ *
 *  RENDERER & POST
 * ------------------------------------------------------------------ */

function initRenderer() {
  const canvas = dom.scene;
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    stencil: false,
    powerPreference: 'high-performance',
  });
  if (!renderer.capabilities.isWebGL2) {
    throw new Error('Christmas Tree needs WebGL 2. Please open this page in a current version of Chrome, Edge, Firefox or Safari.');
  }
  const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = true;

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x02050c);

  camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.05, 1400);
  camera.rotation.order = 'YXZ';
  camera.position.set(0, 16, 44);
  scene.add(camera);
  // An unseen patch of warmth at the keeper's feet — the hand lantern is gone.
  cameraFill = new THREE.PointLight(0xffc58e, 0.5, 3.4, 2);
  cameraFill.position.set(0.0, -0.22, -0.18);
  cameraFill.castShadow = false;
  camera.add(cameraFill);

  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  const depthTexture = new THREE.DepthTexture(Math.floor(w * dpr), Math.floor(h * dpr));
  depthTexture.format = THREE.DepthFormat;
  depthTexture.type = THREE.UnsignedIntType;
  depthTexture.minFilter = THREE.NearestFilter;
  depthTexture.magFilter = THREE.NearestFilter;
  const rt = new THREE.WebGLRenderTarget(Math.floor(w * dpr), Math.floor(h * dpr), {
    type: THREE.HalfFloatType,
    depthBuffer: true,
    // No MSAA on the HalfFloat target (unreliable on some ANGLE/D3D11 drivers).
    // FXAA below handles edge smoothing; additional glow comes from the grade.
    samples: 0,
    depthTexture,
  });
  composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  dofPass = new DepthOfFieldPass();
  dofPass.camera = camera;
  composer.addPass(dofPass);
  bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.7, 0.68, 0.86);
  composer.addPass(bloomPass);
  gradePass = new ShaderPass(GradeShader);
  composer.addPass(gradePass);
  outputPass = new OutputPass();
  composer.addPass(outputPass);
  fxaaPass = new ShaderPass(FXAAShader);
  composer.addPass(fxaaPass);
  composer.setPixelRatio(dpr);
  composer.setSize(w, h);
  separateComposerDepths();
  updatePassResolutions();
}

/**
 * EffectComposer clones its second render target from the first. Three shares
 * the depth texture's Source across that clone, which makes ANGLE reject a
 * depth-sampling pass with a framebuffer feedback loop. Give each target its
 * own depth texture and force both framebuffers to rebuild.
 */
function separateComposerDepths() {
  if (!composer) return;
  for (const rt of [composer.renderTarget1, composer.renderTarget2]) {
    if (!rt) continue;
    const old = rt.depthTexture;
    const dt = new THREE.DepthTexture(rt.width, rt.height);
    dt.format = THREE.DepthFormat;
    dt.type = THREE.UnsignedIntType;
    dt.minFilter = THREE.NearestFilter;
    dt.magFilter = THREE.NearestFilter;
    dt.needsUpdate = true;
    rt.depthTexture = dt;
    if (old) old.dispose();
    rt.dispose();
  }
}

function updatePassResolutions() {
  if (!renderer) return;
  const pr = renderer.getPixelRatio();
  const w = Math.max(1, window.innerWidth) * pr;
  const h = Math.max(1, window.innerHeight) * pr;
  if (fxaaPass) fxaaPass.material.uniforms.resolution.value.set(1 / w, 1 / h);
  if (gradePass) gradePass.uniforms.uTexel.value.set(1 / w, 1 / h);
}

function handleResize() {
  if (!renderer) return;
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  separateComposerDepths();
  updatePassResolutions();
}

/* ------------------------------------------------------------------ *
 *  CAMERA — first person on foot, external orbit in cinematic view
 * ------------------------------------------------------------------ */

function lookQuaternion(pos, target, out) {
  _mat4.lookAt(pos, target, _up);
  return out.setFromRotationMatrix(_mat4);
}

function orbitBaseDistance() {
  return 51.5;
}

function fitAspectFov(baseFov, dist) {
  const aspect = camera.aspect;
  if (aspect >= 1.0) return baseFov;
  const halfH = Math.atan(16.2 / Math.max(12, dist));
  const vfov = (2 * Math.atan(Math.tan(halfH) / Math.max(0.3, aspect)) * 180) / Math.PI;
  return clamp(Math.max(baseFov, vfov), baseFov, 82);
}

function computeOrbitPose(pos, quat) {
  const dist = orbitBaseDistance() * cam.orbitZoom;
  const cp = Math.cos(cam.orbitPitch);
  const sp = Math.sin(cam.orbitPitch);
  const cx = 0;
  const cy = 10.1;
  const cz = 0;
  pos.set(cx + Math.sin(cam.orbitYaw) * cp * dist, cy + sp * dist, cz + Math.cos(cam.orbitYaw) * cp * dist);
  _look.set(cx, cy, cz);
  lookQuaternion(pos, _look, quat);
  return fitAspectFov(40, dist);
}

/* ------------------------------------------------------------------ *
 *  GLOBE TOUR — a closed, evolving flight around the snowglobe
 * ------------------------------------------------------------------ */

let tourCurve = null;
const _tourRoll = new THREE.Quaternion();
const _tourAxis = new THREE.Vector3(0, 0, 1);

function ensureTourCurve() {
  if (tourCurve) return;
  const points = [
    [30, 6.5, 34],
    [8, 3.4, 45],
    [-20, 4.4, 42],
    [-42, 12, 22],
    [-45, 24, -4],
    [-28, 36, -24],
    [2, 40, -34],
    [30, 34, -24],
    [47, 21, -4],
    [45, 9, 20],
  ].map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  tourCurve = new THREE.CatmullRomCurve3(points, true, 'centripetal');
}

function computeTourPose(pos, quat) {
  ensureTourCurve();
  const loop = ((cam.tourTime / TOUR_DURATION) % 1 + 1) % 1;
  tourCurve.getPointAt(loop, pos);
  const t = loop * TAU;
  _look.set(1.8 * Math.sin(t * 2 + 0.5), 9.7 + 1.8 * Math.sin(t * 2 + 1.0), 1.8 * Math.cos(t * 2 + 0.2));
  lookQuaternion(pos, _look, quat);
  const roll = 0.016 * Math.sin(t * 2 + 0.45) + 0.005 * Math.sin(t * 3 + 1.1);
  quat.multiply(_tourRoll.setFromAxisAngle(_tourAxis, roll));
  const dist = pos.distanceTo(_look);
  const baseFov = 38 + 2.8 * Math.sin(t * 2 + 0.9);
  return fitAspectFov(baseFov, dist);
}

function computePlayPose(pos, quat, dt) {
  const ground = snowHeight(player.x, player.z);
  if (cam.eyeBaseY === null) cam.eyeBaseY = ground;
  cam.eyeBaseY = dt > 0 ? damp(cam.eyeBaseY, ground, 18, dt) : ground;
  const bob = Math.sin(cam.bobPhase * 2.0) * 0.02 * cam.moveBlend;
  const roll = Math.sin(cam.bobPhase) * 0.0065 * cam.moveBlend;
  pos.set(player.x, cam.eyeBaseY + EYE_HEIGHT + player.yOff + bob, player.z);
  _fpEuler.set(cam.fpPitch, cam.fpYaw, roll, 'YXZ');
  quat.setFromEuler(_fpEuler);
  return 72 + 2.2 * clamp(player.speed / 3.9, 0, 1);
}

function snapPlayCamera() {
  cam.eyeBaseY = snowHeight(player.x, player.z);
  cam.moveBlend = 0;
}

function startTransition(duration, onDone) {
  cam.transition = {
    t: 0,
    dur: duration,
    startWall: performance.now(),
    fromPos: camera.position.clone(),
    fromQuat: camera.quaternion.clone(),
    fromFov: camera.fov,
    onDone: onDone || null,
  };
}

function updateOrbitAuto(dt) {
  if (cam.orbitAutoPause > 0) cam.orbitAutoPause = Math.max(0, cam.orbitAutoPause - dt);
  if (cam.mode === 'orbit' && !cam.dragging && cam.orbitAutoPause <= 0 && !state.helpOpen) {
    let speed = 0.018;
    if (state.phase === 'awakening') speed = 0.05;
    cam.orbitYaw += speed * dt;
  }
}

function updateTourTime(dt) {
  if (cam.mode === 'tour' && !state.helpOpen) cam.tourTime += dt;
}

function pushFromView(power) {
  _pushDir.set(1, 0, 0).applyQuaternion(camera.quaternion);
  const len = Math.hypot(_pushDir.x, _pushDir.z) || 1;
  doPush(_pushDir.x / len, _pushDir.z / len, power, 'view');
}

function shakeEnvelope() {
  if (fx.shakeT <= 0) return 0;
  const elapsed = fx.shakeDur - fx.shakeT;
  return fx.shakePower * Math.pow(clamp(fx.shakeT / fx.shakeDur, 0, 1), 0.85) * (1 - Math.exp(-elapsed * 26));
}

function updateCamera(dt, time) {
  let fov;
  if (cam.mode === 'orbit') fov = computeOrbitPose(_posePos, _poseQuat);
  else if (cam.mode === 'tour') fov = computeTourPose(_posePos, _poseQuat);
  else fov = computePlayPose(_posePos, _poseQuat, dt);

  if (cam.transition) {
    const tr = cam.transition;
    // follow both simulation time and the wall clock so pulled-back views
    // always finish on schedule even if a frame runs long
    tr.t = clamp(Math.max(tr.t + dt / tr.dur, (performance.now() - tr.startWall) / (tr.dur * 1000)), 0, 1);
    const p = tr.t;
    const e = easeInOutCubic(p);
    camera.position.lerpVectors(tr.fromPos, _posePos, e);
    camera.quaternion.slerpQuaternions(tr.fromQuat, _poseQuat, e);
    camera.fov = lerp(tr.fromFov, fov, e);
    camera.updateProjectionMatrix();
    if (p >= 1) {
      const done = tr.onDone;
      cam.transition = null;
      if (done) done();
    }
  } else {
    camera.position.copy(_posePos);
    camera.quaternion.copy(_poseQuat);
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }

  cam.trauma = Math.max(0, cam.trauma - dt * 1.25);
  if (cam.trauma < 0.0015) cam.trauma = 0;
  const jolt = cam.trauma * cam.trauma;
  const env = shakeEnvelope();
  if (jolt > 0.0001 || env > 0.001) {
    const t = time * 23.0;
    const n1 = Math.sin(t * 1.0 + 1.3) * 0.6 + Math.sin(t * 2.17 + 0.4) * 0.4;
    const n2 = Math.sin(t * 1.37 + 4.1) * 0.6 + Math.sin(t * 2.71 + 2.2) * 0.4;
    const n3 = Math.sin(t * 0.93 + 3.3) * 0.7 + Math.sin(t * 1.87 + 0.7) * 0.3;
    // A snowglobe shake is a slow, heavy rock with a fine glassy flutter on top.
    const lowA = Math.sin(time * 7.9 + 0.7) * 0.68 + Math.sin(time * 12.9 + 1.9) * 0.32;
    const lowB = Math.sin(time * 6.4 + 1.3) * 0.68 + Math.sin(time * 10.6 + 0.4) * 0.32;
    const lowC = Math.sin(time * 4.9 + 0.2) * 0.68 + Math.sin(time * 8.4 + 2.1) * 0.32;
    camera.translateX(n1 * jolt * 0.12 + lowA * env * 0.08);
    camera.translateY(n2 * jolt * 0.095 + lowB * env * 0.05);
    camera.rotateZ(n3 * jolt * 0.024 + lowC * env * 0.032);
    camera.rotateX(n2 * jolt * 0.010 + lowB * env * 0.018);
    camera.rotateY(n1 * jolt * 0.008 + lowA * env * 0.014);
  }
  cam.fov = camera.fov;
  if (cameraFill) cameraFill.visible = state.phase === 'play' && cam.mode === 'play';
}

/* ------------------------------------------------------------------ *
 *  UI — embers, prompt, banners, modals
 * ------------------------------------------------------------------ */

function buildPips() {
  dom.emberPips.innerHTML = '';
  for (let i = 0; i < state.total; i++) {
    const pip = document.createElement('span');
    pip.className = 'pip';
    dom.emberPips.appendChild(pip);
  }
  dom.pips = Array.from(dom.emberPips.children);
}

function updateHud() {
  if (dom.emberCount) dom.emberCount.textContent = String(state.embers);
  if (dom.pips) dom.pips.forEach((pip, i) => pip.classList.toggle('is-lit', i < state.embers));
  const tracker = dom.emberPips ? dom.emberPips.closest('.ember-tracker') : null;
  if (tracker) {
    tracker.classList.toggle('is-complete', state.embers >= state.total);
    tracker.setAttribute('aria-label', `${state.embers} of ${state.total} embers found`);
  }
}

function refillSnow(swirl = true) {
  state.snowLevel = 1;
  state.snowPct = -1;
  if (swirl && snowfall) snowfall.swirl();
  if (lensSnow && state.phase === 'play') lensSnow.burst(6);
}

function addSnowLevel(amount) {
  state.snowLevel = Math.min(1, state.snowLevel + amount);
  state.snowPct = -1;
}

function updateSnowMeter() {
  if (!dom.snowMeterFill) return;
  dom.snowMeterFill.style.transform = `scaleX(${state.snowLevel.toFixed(4)})`;
  const pct = Math.round(state.snowLevel * 100);
  if (pct !== state.snowPct) {
    state.snowPct = pct;
    if (dom.snowMeter) {
      dom.snowMeter.setAttribute('aria-valuenow', String(pct));
      dom.snowMeter.classList.toggle('is-empty', pct === 0);
    }
  }
}

function showBanner(overline, title, sub, duration = 4500) {
  if (!dom.banner) return;
  if (dom.bannerOverline) dom.bannerOverline.textContent = overline || '';
  if (dom.bannerTitle) dom.bannerTitle.textContent = title || '';
  if (dom.bannerSub) dom.bannerSub.textContent = sub || '';
  dom.banner.classList.add('is-visible');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => dom.banner.classList.remove('is-visible'), duration);
}

function hideBanner() {
  clearTimeout(bannerTimer);
  if (dom.banner) dom.banner.classList.remove('is-visible');
}

function hideControlsHint() {
  clearTimeout(hintTimer);
  if (dom.controlsHint) dom.controlsHint.classList.remove('is-visible');
}

function openCompletion() {
  if (state.completionOpen) return;
  state.completionOpen = true;
  keys.clear();
  resetStick();
  touchPushHeld = false;
  hideControlsHint();
  dom.completion.classList.add('is-open');
  dom.completion.setAttribute('aria-hidden', 'false');
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
}

function closeCompletion() {
  if (!state.completionOpen) return;
  state.completionOpen = false;
  dom.completion.classList.remove('is-open');
  dom.completion.setAttribute('aria-hidden', 'true');
  if (dom.continueBtn) dom.continueBtn.blur();
  if (dom.completionCinematic) dom.completionCinematic.blur();
}

function openHelp() {
  if (state.helpOpen || state.completionOpen) return;
  if (['boot', 'awakening', 'awaken-return', 'returning'].includes(state.phase)) return;
  state.helpOpen = true;
  keys.clear();
  resetStick();
  touchPushHeld = false;
  hideControlsHint();
  dom.help.classList.add('is-open');
  dom.help.setAttribute('aria-hidden', 'false');
  if (audio) audio.ui();
}

function closeHelp() {
  if (!state.helpOpen) return;
  state.helpOpen = false;
  dom.help.classList.remove('is-open');
  dom.help.setAttribute('aria-hidden', 'true');
  if (dom.helpClose) dom.helpClose.blur();
  if (dom.helpOk) dom.helpOk.blur();
}

function toggleHelp() {
  if (state.helpOpen) closeHelp();
  else openHelp();
}

function updateSoundUI() {
  const on = audio ? audio.enabled : true;
  dom.soundBtn.classList.toggle('is-muted', !on);
  dom.soundBtn.setAttribute('aria-label', on ? 'Mute sound' : 'Turn sound on');
  dom.soundBtn.setAttribute('aria-pressed', String(on));
}

function unlockAudio() {
  if (audioUnlocked) return;
  audioUnlocked = true;
  if (audio && audio.enabled) audio.start().catch(() => {});
}

function toggleSound() {
  if (!audio) return;
  const next = !audio.enabled;
  audio.setEnabled(next);
  if (next) {
    unlockAudio();
    audio.start().catch(() => {});
  }
  audio.ui();
  updateSoundUI();
}

function bindClick(el, fn) {
  if (!el) return;
  el.addEventListener('click', (e) => {
    fn(e);
    if (document.activeElement === el) el.blur();
  });
}

function setupUI() {
  buildPips();
  updateHud();
  updateSoundUI();

  bindClick(dom.soundBtn, () => toggleSound());
  bindClick(dom.helpBtn, () => toggleHelp());
  bindClick(dom.cinematicBtn, () => toggleCinematic());
  bindClick(dom.tourBtn, () => toggleTour());
  bindClick(dom.helpClose, () => closeHelp());
  bindClick(dom.helpOk, () => closeHelp());
  bindClick(dom.continueBtn, () => closeCompletion());
  bindClick(dom.completionCinematic, () => {
    closeCompletion();
    if (state.phase === 'play') enterCinematic();
  });

  dom.help.addEventListener('pointerdown', (e) => {
    if (e.target === dom.help) closeHelp();
  });
  dom.completion.addEventListener('pointerdown', (e) => {
    if (e.target === dom.completion) closeCompletion();
  });

  if (isTouch) {
    if (dom.promptKey) dom.promptKey.style.display = 'none';
    if (dom.promptText) dom.promptText.textContent = 'Push to shake the old fir';
  }

  // canvas look controls
  const canvas = dom.scene;
  canvas.addEventListener('pointerdown', onCanvasPointerDown);
  window.addEventListener('pointermove', onCanvasPointerMove, { passive: true });
  window.addEventListener('pointerup', onCanvasPointerUp);
  window.addEventListener('pointercancel', onCanvasPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => {
    keys.clear();
    endDrag();
    resetStick();
    touchPushHeld = false;
    if (dom.touchPush) dom.touchPush.classList.remove('is-pressed');
  });
  window.addEventListener('resize', handleResize);
  window.addEventListener('orientationchange', () => setTimeout(handleResize, 200));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      keys.clear();
      resetStick();
    }
  });

  window.addEventListener('pointerdown', unlockAudio, { capture: true, passive: true });
  window.addEventListener('keydown', unlockAudio, { capture: true });

  setupTouchControls();
}

/* ------------------------------------------------------------------ *
 *  INPUT
 * ------------------------------------------------------------------ */

function onCanvasPointerDown(e) {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (!['play', 'cinematic', 'tour'].includes(state.phase)) return;
  if (state.helpOpen || state.completionOpen) return;
  canvasPointers.set(e.pointerId, {
    x: e.clientX,
    y: e.clientY,
    startX: e.clientX,
    startY: e.clientY,
    t: performance.now(),
    moved: false,
  });
  try {
    dom.scene.setPointerCapture(e.pointerId);
  } catch (err) {
    /* noop */
  }
  if (canvasPointers.size === 1) {
    cam.dragging = true;
    cam.pointerId = e.pointerId;
    cam.lastX = e.clientX;
    cam.lastY = e.clientY;
    dom.scene.classList.add('is-dragging');
  } else {
    cam.dragging = false;
    const pts = Array.from(canvasPointers.values());
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
    pinchState = { dist, orbitZoom: cam.orbitZoom };
  }
}

function onCanvasPointerMove(e) {
  const entry = canvasPointers.get(e.pointerId);
  if (entry) {
    entry.x = e.clientX;
    entry.y = e.clientY;
    if (Math.hypot(e.clientX - entry.startX, e.clientY - entry.startY) > 6) entry.moved = true;
  }
  if (pinchState) {
    if (canvasPointers.size >= 2) {
      const pts = Array.from(canvasPointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      const factor = clamp(pinchState.dist / dist, 0.55, 1.8);
      if (cam.mode === 'orbit') {
        cam.orbitZoom = clamp(pinchState.orbitZoom * factor, 0.72, 1.45);
        cam.orbitAutoPause = 4.5;
      }
    }
    return;
  }
  if (!cam.dragging || e.pointerId !== cam.pointerId) return;
  const dx = e.clientX - cam.lastX;
  const dy = e.clientY - cam.lastY;
  cam.lastX = e.clientX;
  cam.lastY = e.clientY;
  if (dx === 0 && dy === 0) return;
  if (cam.mode === 'orbit') {
    if (state.phase !== 'cinematic') return;
    cam.orbitYaw -= dx * 0.0036;
    cam.orbitPitch = clamp(cam.orbitPitch + dy * 0.0027, ORBIT_PITCH_MIN, ORBIT_PITCH_MAX);
    cam.orbitAutoPause = 4.5;
  } else if (state.phase === 'play') {
    cam.fpYaw -= dx * 0.0032;
    cam.fpPitch = clamp(cam.fpPitch - dy * 0.0027, FP_PITCH_MIN, FP_PITCH_MAX);
  }
}

function endDrag() {
  cam.dragging = false;
  cam.pointerId = null;
  pinchState = null;
  canvasPointers.clear();
  if (dom.scene) dom.scene.classList.remove('is-dragging');
}

function onCanvasPointerUp(e) {
  const entry = canvasPointers.get(e.pointerId);
  if (entry && (state.phase === 'cinematic' || state.phase === 'tour') && !entry.moved) {
    if (performance.now() - entry.t < 450) state.cinematicPush = true;
  }
  if (e.pointerId !== undefined) canvasPointers.delete(e.pointerId);
  pinchState = null;
  if (canvasPointers.size === 1) {
    const next = canvasPointers.entries().next().value;
    if (next) {
      cam.pointerId = next[0];
      cam.lastX = next[1].x;
      cam.lastY = next[1].y;
      cam.dragging = true;
    }
  } else if (canvasPointers.size === 0) {
    endDrag();
  }
}

function onWheel(e) {
  if (state.phase !== 'cinematic' || state.helpOpen || state.completionOpen) return;
  e.preventDefault();
  cam.orbitZoom = clamp(cam.orbitZoom * Math.exp(e.deltaY * 0.0007), 0.72, 1.45);
  cam.orbitAutoPause = 3.0;
}

function onKeyDown(e) {
  const code = e.code;
  if (code === 'Tab') return;
  const scrollKeys = ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
  if (scrollKeys.includes(code) && state.phase !== 'boot' && !state.completionOpen && !state.helpOpen) {
    e.preventDefault();
  }
  if (e.repeat) return;
  keys.add(code);

  if (code === 'KeyM') {
    toggleSound();
    return;
  }
  if (code === 'KeyH') {
    toggleHelp();
    return;
  }
  if (code === 'Escape') {
    if (state.helpOpen) closeHelp();
    else if (state.completionOpen) closeCompletion();
    else if (state.phase === 'cinematic') leaveCinematic();
    else if (state.phase === 'tour') leaveTour();
    return;
  }
  if (code === 'Enter') {
    if (state.helpOpen) closeHelp();
    else if (state.completionOpen) closeCompletion();
    return;
  }
  if (code === 'KeyC') {
    toggleCinematic();
    return;
  }
  if (code === 'KeyT') {
    toggleTour();
    return;
  }
  if (code === 'Space') {
    if (state.helpOpen || state.completionOpen) return;
    if (state.phase === 'play') attemptJump();
    else if (state.phase === 'cinematic' || state.phase === 'tour') triggerGlobeShiver();
  }
}

function setupTouchControls() {
  const joy = dom.joystick;
  const knob = dom.joystickKnob;
  if (!joy) return;
  const maxR = 44;
  const updateFromEvent = (e) => {
    const rect = joy.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const len = Math.hypot(dx, dy);
    const k = len > maxR ? maxR / len : 1;
    dx *= k;
    dy *= k;
    knob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    stick.x = dx / maxR;
    stick.y = -dy / maxR;
    stick.mag = Math.min(1, len / maxR);
  };
  joy.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    stick.pointerId = e.pointerId;
    stick.active = true;
    try {
      joy.setPointerCapture(e.pointerId);
    } catch (err) {
      /* noop */
    }
    updateFromEvent(e);
  });
  joy.addEventListener('pointermove', (e) => {
    if (!stick.active || e.pointerId !== stick.pointerId) return;
    e.preventDefault();
    updateFromEvent(e);
  });
  const endJoy = (e) => {
    if (e && e.pointerId !== undefined && e.pointerId !== stick.pointerId) return;
    resetStick();
  };
  joy.addEventListener('pointerup', endJoy);
  joy.addEventListener('pointercancel', endJoy);
  joy.addEventListener('lostpointercapture', endJoy);

  dom.touchJump.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    attemptJump();
  });
  dom.touchPush.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    touchPushHeld = true;
    dom.touchPush.classList.add('is-pressed');
    try {
      dom.touchPush.setPointerCapture(e.pointerId);
    } catch (err) {
      /* noop */
    }
  });
  const endPush = () => {
    touchPushHeld = false;
    dom.touchPush.classList.remove('is-pressed');
  };
  dom.touchPush.addEventListener('pointerup', endPush);
  dom.touchPush.addEventListener('pointercancel', endPush);
  dom.touchPush.addEventListener('lostpointercapture', endPush);
}

function resetStick() {
  stick.active = false;
  stick.pointerId = null;
  stick.x = 0;
  stick.y = 0;
  stick.mag = 0;
  if (dom.joystickKnob) dom.joystickKnob.style.transform = 'translate(0px, 0px)';
}

/* ------------------------------------------------------------------ *
 *  PHASE / FLOW
 * ------------------------------------------------------------------ */

function setPhase(phase) {
  state.phase = phase;
  state.phaseTime = 0;
  document.body.dataset.phase = phase;
  if (dom.cinematicBtn) {
    const label = phase === 'cinematic' ? 'Return from cinematic view (C)' : 'Cinematic view (C)';
    dom.cinematicBtn.setAttribute('aria-label', label);
    dom.cinematicBtn.setAttribute('title', label);
  }
  if (dom.tourBtn) {
    const label = phase === 'tour' ? 'End globe tour (T)' : 'Globe tour (T)';
    dom.tourBtn.setAttribute('aria-label', label);
    dom.tourBtn.setAttribute('title', label);
  }
}

function enterCinematic() {
  if (state.phase !== 'play' || cam.transition) return;
  audio.ui();
  hideControlsHint();
  hidePrompt();
  setPhase('cinematic');
  cam.mode = 'orbit';
  cam.orbitYaw = 0.36;
  cam.orbitPitch = 0.11;
  cam.orbitZoom = 1;
  cam.orbitAutoPause = 0;
  startTransition(2.15, null);
}

function leaveCinematic() {
  if (state.phase !== 'cinematic') return;
  audio.ui();
  setPhase('returning');
  cam.mode = 'play';
  snapPlayCamera();
  startTransition(1.75, () => {
    setPhase('play');
  });
}

function toggleCinematic() {
  if (state.completionOpen || state.helpOpen) return;
  if (state.phase === 'play') {
    if (state.awakenPending > 0) return;
    enterCinematic();
  } else if (state.phase === 'cinematic') {
    leaveCinematic();
  }
}

function enterTour() {
  if (!['play', 'cinematic'].includes(state.phase) || cam.transition) return;
  if (state.completionOpen || state.helpOpen) return;
  if (state.phase === 'play' && state.awakenPending > 0) return;
  audio.ui();
  if (typeof audio.tour === 'function') audio.tour();
  hideControlsHint();
  hidePrompt();
  refillSnow(true);
  setPhase('tour');
  cam.mode = 'tour';
  cam.tourTime = 0;
  startTransition(2.1, null);
}

function leaveTour() {
  if (state.phase !== 'tour') return;
  audio.ui();
  setPhase('returning');
  cam.mode = 'play';
  snapPlayCamera();
  startTransition(1.75, () => {
    setPhase('play');
  });
}

function toggleTour() {
  if (state.completionOpen || state.helpOpen) return;
  if (state.phase === 'tour') leaveTour();
  else if (state.phase === 'play' || state.phase === 'cinematic') {
    enterTour();
  }
}

function startAwakening() {
  if (state.phase !== 'play' || state.awakened) return;
  state.awakened = true;
  state.awakenPending = 0;
  state.awakenFountain = 6.2;
  tree.awaken();
  audio.awaken();
  audio.snowWhoosh();
  refillSnow(true);
  shakeGlobe(0.95);
  emitFountainBurst(130);
  hidePrompt();
  hideControlsHint();
  setPhase('awakening');
  cam.mode = 'orbit';
  cam.orbitYaw = 0.3;
  cam.orbitPitch = 0.11;
  cam.orbitZoom = 1;
  cam.orbitAutoPause = 0;
  startTransition(2.9, null);
  showBanner('The Heartwood Wakes', 'Every ember has found its way home', 'It glows with all the winters it remembers', 6500);
}

function startAwakenReturn() {
  if (state.phase !== 'awakening') return;
  hideBanner();
  setPhase('awaken-return');
  cam.mode = 'play';
  snapPlayCamera();
  startTransition(2.0, () => {
    setPhase('play');
    openCompletion();
  });
}

function updateStateMachine(dt) {
  state.phaseTime += dt;
  if (state.phase === 'play' && state.awakenPending > 0 && !state.helpOpen && !state.completionOpen) {
    state.awakenPending -= dt;
    if (state.awakenPending <= 0) startAwakening();
  }
  if (state.phase === 'awakening' && !cam.transition && state.phaseTime > AWAKEN_ORBIT_HOLD) {
    startAwakenReturn();
  }
}

/* ------------------------------------------------------------------ *
 *  PLAYER & INTERACTION
 * ------------------------------------------------------------------ */

function emitUpdraftWhirl(cx, cz, count, radiusMin = 1.0, radiusMax = 6.0) {
  for (let i = 0; i < count; i++) {
    const a = mainRng() * TAU;
    const r = radiusMin + Math.sqrt(mainRng()) * (radiusMax - radiusMin);
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    snowBurst.emit(
      x,
      snowHeight(x, z) + 0.05,
      z,
      -Math.sin(a) * (0.25 + mainRng() * 0.9),
      3.1 + mainRng() * 3.9,
      Math.cos(a) * (0.25 + mainRng() * 0.9),
      0.026 + Math.pow(mainRng(), 1.5) * 0.05,
      1.5 + mainRng() * 1.1
    );
  }
}

function attemptJump() {
  if (state.phase !== 'play' || state.completionOpen || state.helpOpen) return;
  if (!player.grounded) return;
  player.grounded = false;
  player.vy = 5.25;
  player.yOff = 0.002;
  cam.trauma = Math.min(1, cam.trauma + 0.06);
  refillSnow(true);
  state.snowRise = 0.95;
  state.snowRiseAcc = 0;
  shakeGlobe(0.92);
  audio.jump();
  audio.snowWhoosh();
  emitGroundRing(player.x, player.z, 32, 1.1);
  emitUpdraftWhirl(player.x, player.z, 150, 1.0, 5.8);
}

function triggerGlobeShiver() {
  if (!['cinematic', 'tour'].includes(state.phase) || state.completionOpen || state.helpOpen) return;
  refillSnow(true);
  state.snowRise = 0.95;
  state.snowRiseAcc = 0;
  shakeGlobe(0.92);
  audio.jump();
  audio.snowWhoosh();
  emitUpdraftWhirl(0, 0, 140, 1.2, 7.2);
}

function onLand(impact) {
  const power = clamp(impact / 6.5, 0.45, 1.25);
  audio.land(power);
  cam.trauma = Math.min(1, cam.trauma + 0.18 * power);
  emitGroundRing(player.x, player.z, Math.round(26 * power), 0.9 * power);
  footprints.place(player.x, player.z, player.heading, -1, 1);
  footprints.place(player.x, player.z, player.heading, 1, 1);
}

function doPush(dx, dz, power, source) {
  tree.triggerPush(dx, dz, power);
  state.pendingBursts.push({ dx, dz, power, clumps: Math.round(11 + 17 * power) });
  audio.push(power);
  cam.trauma = Math.min(1, cam.trauma + 0.14 * power);
  addSnowLevel(0.16 + 0.16 * power);
}

function updatePlayer(dt, time) {
  const overlay = state.completionOpen || state.helpOpen;
  const active = state.phase === 'play' && !overlay;
  let ix = 0;
  let iz = 0;
  if (active) {
    if (keys.has('KeyW') || keys.has('ArrowUp')) iz += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) iz -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) ix += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) ix -= 1;
    if (isTouch) {
      ix += stick.x;
      iz += stick.y;
    }
    const l = Math.hypot(ix, iz);
    if (l > 1) {
      ix /= l;
      iz /= l;
    }
  }
  const mag = Math.min(1, Math.hypot(ix, iz));
  const sprint = active && (keys.has('ShiftLeft') || keys.has('ShiftRight'));
  const maxSpeed = sprint ? 3.9 : 2.8;
  const cy = Math.cos(cam.fpYaw);
  const sy = Math.sin(cam.fpYaw);
  const fwdX = -sy;
  const fwdZ = -cy;
  const rightX = cy;
  const rightZ = -sy;
  const wishX = (fwdX * iz + rightX * ix) * maxSpeed;
  const wishZ = (fwdZ * iz + rightZ * ix) * maxSpeed;
  const rate = mag > 0.05 ? (player.grounded ? 13 : 6.5) : (player.grounded ? 10 : 2.5);
  player.vx = damp(player.vx, wishX, rate, dt);
  player.vz = damp(player.vz, wishZ, rate, dt);
  if (Math.abs(player.vx) < 0.008) player.vx = 0;
  if (Math.abs(player.vz) < 0.008) player.vz = 0;

  // horizontal movement with the round trunk and the climbing snow bank
  let nx = player.x + player.vx * dt;
  let nz = player.z + player.vz * dt;
  let hitTrunk = false;
  const rmin = WORLD.TRUNK_COLLISION;
  let rr = Math.hypot(nx, nz);
  if (rr < rmin) {
    nx = (nx / (rr || 1)) * rmin;
    nz = (nz / (rr || 1)) * rmin;
    rr = rmin;
    const nxu = nx / rmin;
    const nzu = nz / rmin;
    const vn = player.vx * nxu + player.vz * nzu;
    if (vn < 0) {
      const into = -vn;
      player.vx -= vn * nxu;
      player.vz -= vn * nzu;
      if (into > 0.35) hitTrunk = true;
    }
  }
  const r2 = Math.hypot(nx, nz);
  if (r2 > WORLD.WALK_LIMIT) {
    nx *= WORLD.WALK_LIMIT / r2;
    nz *= WORLD.WALK_LIMIT / r2;
    const nxu = nx / WORLD.WALK_LIMIT;
    const nzu = nz / WORLD.WALK_LIMIT;
    const vn = player.vx * nxu + player.vz * nzu;
    if (vn > 0) {
      player.vx -= vn * nxu;
      player.vz -= vn * nzu;
    }
  }
  const moved = Math.hypot(nx - player.x, nz - player.z);
  player.x = nx;
  player.z = nz;
  const actual = moved / Math.max(dt, 1e-4);
  player.speed = damp(player.speed, Math.min(actual, maxSpeed * 1.2), 14, dt);

  // vertical
  if (!player.grounded) {
    player.vy -= 15.5 * dt;
    player.yOff += player.vy * dt;
    if (player.yOff <= 0) {
      const impact = -player.vy;
      player.yOff = 0;
      player.vy = 0;
      player.grounded = true;
      onLand(impact);
    }
  }

  // pushing the old fir
  player.pushCooldown = Math.max(0, player.pushCooldown - dt);
  player.bumpCooldown = Math.max(0, player.bumpCooldown - dt);
  const rc = Math.hypot(player.x, player.z);
  const nearTree = rc < 5.9;
  const fHeld = active && (keys.has('KeyF') || (isTouch && touchPushHeld));
  let pushing = false;
  if (fHeld && nearTree && player.grounded) {
    pushing = true;
    if (player.pushCooldown <= 0) {
      doPush(-player.x / rc, -player.z / rc, 1.0, 'key');
      player.pushCooldown = 0.5;
    }
  }
  if (rc > rmin + 0.55) player.bumpArmed = true;
  if (hitTrunk && active && player.grounded && player.bumpCooldown <= 0 && player.bumpArmed && player.speed > 0.5) {
    doPush(-player.x / rc, -player.z / rc, 0.62, 'bump');
    player.bumpCooldown = 0.9;
    player.bumpArmed = false;
    pushing = true;
  }

  // heading, for footprints and snow puffs
  let headingTarget = player.heading;
  if (pushing) headingTarget = Math.atan2(-player.x, -player.z);
  else if (Math.hypot(player.vx, player.vz) > 0.25) headingTarget = Math.atan2(player.vx, player.vz);
  player.heading = dampAngle(player.heading, headingTarget, 12, dt);

  // camera bob
  const moveBlendTarget = active && player.grounded ? clamp(player.speed / 2.8, 0, 1) : 0;
  cam.moveBlend = damp(cam.moveBlend, moveBlendTarget, 8, dt);
  if (player.grounded && player.speed > 0.1) {
    cam.bobPhase += dt * (4.2 + player.speed * 2.35);
  }

  // footprints and puffs of snow
  if (player.grounded && moved > 0.0004) {
    player.footAcc += moved;
    if (player.footAcc > 0.36) {
      player.footAcc = 0;
      player.footSide *= -1;
      footprints.place(player.x, player.z, player.heading, player.footSide, 1);
      audio.step(player.speed);
      if (mainRng() < 0.82) {
        const g = snowHeight(player.x, player.z);
        snowBurst.emit(
          player.x + (mainRng() - 0.5) * 0.15,
          g + 0.03,
          player.z + (mainRng() - 0.5) * 0.15,
          (mainRng() - 0.5) * 0.4,
          0.25 + mainRng() * 0.35,
          (mainRng() - 0.5) * 0.4,
          0.022 + mainRng() * 0.03,
          0.3 + mainRng() * 0.3
        );
      }
    }
  }

  state.nearTree = nearTree;
  state.pushing = pushing;
}

function updateCinematicShake() {
  if (!['cinematic', 'tour'].includes(state.phase) || state.helpOpen || state.completionOpen) {
    state.cinematicPush = false;
    return;
  }
  const wantPush = keys.has('KeyF') || state.cinematicPush;
  if (wantPush && player.pushCooldown <= 0) {
    // push across the view so the great sway is unmistakable from orbit or tour
    pushFromView(0.95);
    player.pushCooldown = keys.has('KeyF') ? 0.52 : 0.36;
  }
  state.cinematicPush = false;
}

/* ------------------------------------------------------------------ *
 *  SNOW & TREE FX
 * ------------------------------------------------------------------ */

function shakeGlobe(strength) {
  wobble.vx += (0.095 + (mainRng() - 0.5) * 0.05) * strength;
  wobble.vz += (mainRng() - 0.5) * 0.08 * strength;
  fx.surge = Math.min(1.7, fx.surge + 1.15 * strength);
  fx.glassShake = Math.min(1, fx.glassShake + 0.9 * strength);
  // the globe answers with a real, two-second shiver rather than a quick kick
  fx.shakeT = fx.shakeDur;
  fx.shakePower = clamp(0.86 + 0.22 * strength, 0.8, 1.2);
  cam.trauma = Math.min(1, cam.trauma + 0.08 * strength);
  if (audio && typeof audio.globeShake === 'function') audio.globeShake(strength);
  if (lensSnow && state.phase === 'play') lensSnow.burst(Math.round(3 + 5 * strength));
}

function emitGroundRing(x, z, count, power) {
  const g = snowHeight(x, z);
  for (let i = 0; i < count; i++) {
    const a = mainRng() * TAU;
    const rad = 0.12 + mainRng() * 0.34;
    const sp = (0.3 + mainRng() * 0.85) * power;
    snowBurst.emit(
      x + Math.cos(a) * rad,
      g + 0.04,
      z + Math.sin(a) * rad,
      Math.cos(a) * sp,
      (0.28 + mainRng() * 0.85) * power,
      Math.sin(a) * sp,
      0.035 + Math.pow(mainRng(), 1.6) * 0.075,
      0.5 + mainRng() * 0.65
    );
  }
}

function prepareTreeWorld() {
  tree.group.updateWorldMatrix(true, false);
  world.contentRoot.updateWorldMatrix(true, false);
}

function canopyToInterior(local, out) {
  tree.applyBend(local, out);
  tree.group.localToWorld(out);
  world.contentRoot.worldToLocal(out);
  return out;
}

function flushCanopyBursts() {
  if (!state.pendingBursts.length) return;
  prepareTreeWorld();
  const rng = mainRng;
  for (const burst of state.pendingBursts) {
    const count = Math.round(112 + 88 * burst.power);
    for (let i = 0; i < count; i++) {
      const low = tree.lowCanopyPoints;
      const p =
        low && low.length && rng() < 0.58
          ? low[Math.floor(rng() * low.length)]
          : tree.canopyPoints[Math.floor(rng() * tree.canopyPoints.length)];
      canopyToInterior(p, _tmp);
      const rl = Math.hypot(_tmp.x, _tmp.z) || 1;
      const rx = _tmp.x / rl;
      const rz = _tmp.z / rl;
      const sp = 0.35 + rng() * 1.15;
      const vx = rx * sp * burst.power + burst.dx * (0.25 + rng() * 0.8) + (rng() - 0.5) * 0.8;
      const vy = -0.18 + rng() * 1.05 * burst.power;
      const vz = rz * sp * burst.power + burst.dz * (0.25 + rng() * 0.8) + (rng() - 0.5) * 0.8;
      const size = 0.04 + Math.pow(rng(), 1.7) * 0.14;
      const life = 1.15 + rng() * 1.75;
      snowBurst.emit(_tmp.x + (rng() - 0.5) * 0.25, _tmp.y + 0.02, _tmp.z + (rng() - 0.5) * 0.25, vx, vy, vz, size, life);
    }
    if (burst.clumps) {
      const released = tree.releaseClumps(burst.clumps);
      for (const c of released) {
        canopyToInterior(c.pos, _tmp);
        const rl = Math.hypot(_tmp.x, _tmp.z) || 1;
        const v = 0.15 + rng() * 0.65;
        snowBurst.emit(
          _tmp.x,
          _tmp.y + 0.05,
          _tmp.z,
          (_tmp.x / rl) * v + burst.dx * 0.35,
          0.12 + rng() * 0.4,
          (_tmp.z / rl) * v + burst.dz * 0.35,
          c.size * (0.58 + rng() * 0.4),
          1.3 + rng() * 1.1
        );
      }
    }
  }
  state.pendingBursts.length = 0;
}

function updateLeafDust(dt) {
  const speed = Math.hypot(tree.state.vx, tree.state.vz);
  const excess = Math.max(0, speed - 1.1) * 0.55 + Math.max(0, tree.windUniforms.uTreeWind.value - 1.25) * 0.6;
  state.dustAccum += dt * excess * 7.0;
  if (state.dustAccum < 1) return;
  const n = Math.min(8, Math.floor(state.dustAccum));
  state.dustAccum -= n;
  prepareTreeWorld();
  const rng = mainRng;
  for (let i = 0; i < n; i++) {
    const p = tree.canopyPoints[Math.floor(rng() * tree.canopyPoints.length)];
    canopyToInterior(p, _tmp);
    const rl = Math.hypot(_tmp.x, _tmp.z) || 1;
    snowBurst.emit(
      _tmp.x + (rng() - 0.5) * 0.2,
      _tmp.y + 0.02,
      _tmp.z + (rng() - 0.5) * 0.2,
      (_tmp.x / rl) * (0.1 + rng() * 0.28),
      -0.05 + rng() * 0.18,
      (_tmp.z / rl) * (0.1 + rng() * 0.28),
      0.028 + rng() * 0.055,
      1.0 + rng() * 1.3
    );
  }
}

function emitFountainBurst(count) {
  prepareTreeWorld();
  const rng = mainRng;
  for (let i = 0; i < count; i++) {
    const p = tree.canopyPoints[Math.floor(rng() * tree.canopyPoints.length)];
    canopyToInterior(p, _tmp);
    const rl = Math.hypot(_tmp.x, _tmp.z) || 1;
    const out = 0.4 + rng() * 1.9;
    sparkleBurst.emit(
      _tmp.x,
      _tmp.y + 0.05,
      _tmp.z,
      (_tmp.x / rl) * out + (rng() - 0.5) * 0.6,
      0.7 + rng() * 2.1,
      (_tmp.z / rl) * out + (rng() - 0.5) * 0.6,
      0.045 + rng() * 0.12,
      1.8 + rng() * 2.1,
      SPARK_COLORS[Math.floor(rng() * SPARK_COLORS.length)],
      0.12
    );
  }
  for (let i = 0; i < Math.round(count * 0.3); i++) {
    const p = tree.canopyPoints[Math.floor(rng() * tree.canopyPoints.length)];
    canopyToInterior(p, _tmp);
    const rl = Math.hypot(_tmp.x, _tmp.z) || 1;
    snowBurst.emit(
      _tmp.x,
      _tmp.y + 0.05,
      _tmp.z,
      (_tmp.x / rl) * (0.2 + rng() * 0.7),
      0.2 + rng() * 0.9,
      (_tmp.z / rl) * (0.2 + rng() * 0.7),
      0.035 + rng() * 0.075,
      1.4 + rng() * 1.5
    );
  }
}

function updateFountain(dt, time) {
  if (state.awakenFountain <= 0) return;
  if (state.phase !== 'awakening') return;
  state.awakenFountain -= dt;
  state.fountainAccum += dt * 88;
  const n = Math.floor(state.fountainAccum);
  if (n > 0) {
    state.fountainAccum -= n;
    emitFountainBurst(n);
  }
}

/* ------------------------------------------------------------------ *
 *  EMBERS
 * ------------------------------------------------------------------ */

function createEmbers() {
  embers = [];
  const ringMat = new THREE.MeshStandardMaterial({
    color: 0xe2b066,
    metalness: 1.0,
    roughness: 0.24,
    emissive: 0xffae55,
    emissiveIntensity: 0.6,
    envMapIntensity: 1.4,
  });
  for (let i = 0; i < EMBER_SPOTS.length; i++) {
    const spot = EMBER_SPOTS[i];
    const x = Math.cos(spot.angle) * spot.radius;
    const z = Math.sin(spot.angle) * spot.radius;
    const g = snowHeight(x, z);
    const group = new THREE.Group();
    group.position.set(x, g, z);

    const beamGeo = new THREE.CylinderGeometry(0.024, 0.085, 2.35, 14, 1, true);
    beamGeo.translate(0, 1.22, 0);
    const beamMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float fade = pow(1.0 - vUv.y, 1.9) * smoothstep(0.0, 0.14, vUv.y);
          float pulse = 0.72 + 0.28 * sin(uTime * 1.8 - vUv.y * 7.0);
          vec3 c = mix(vec3(1.35, 0.76, 0.32), vec3(0.62, 0.78, 1.05), vUv.y * 0.55);
          gl_FragColor = vec4(c * fade * pulse * 0.25, 1.0);
        }
      `,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.renderOrder = 3;
    group.add(beam);

    const floorGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.0, 2.0),
      new THREE.MeshBasicMaterial({
        map: world.glow,
        color: new THREE.Color().setRGB(1.5, 0.86, 0.38),
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      })
    );
    floorGlow.rotation.x = -Math.PI / 2;
    floorGlow.position.y = 0.05;
    floorGlow.renderOrder = 1;
    group.add(floorGlow);

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: world.glow,
        color: new THREE.Color().setRGB(1.75, 1.0, 0.44),
        transparent: true,
        opacity: 0.56,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    halo.scale.setScalar(1.1);
    group.add(halo);
    const haloCore = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: world.glow,
        color: new THREE.Color().setRGB(2.2, 1.75, 0.95),
        transparent: true,
        opacity: 0.68,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    haloCore.scale.setScalar(0.38);
    group.add(haloCore);

    const core = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.16, 0),
      new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(3.6, 1.9, 0.72), fog: false })
    );
    core.scale.set(0.82, 1.3, 0.82);
    group.add(core);
    const inner = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.08, 0),
      new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(5.5, 4.2, 2.0), fog: false })
    );
    inner.scale.set(0.82, 1.3, 0.82);
    core.add(inner);

    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.0115, 6, 40), ringMat);
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.007, 6, 48), ringMat);
    group.add(ring1, ring2);

    world.contentRoot.add(group);
    embers.push({
      group,
      core,
      inner,
      halo,
      haloCore,
      ring1,
      ring2,
      beam,
      beamMat,
      floorGlow,
      x,
      z,
      baseY: g,
      phase: i * 1.7 + 0.3,
      collected: false,
      hover: 0.8,
    });
  }
}

function spawnPickupSparks(x, y, z, strength = 1) {
  const n = Math.round(52 * strength);
  for (let i = 0; i < n; i++) {
    const a = mainRng() * TAU;
    const up = 0.25 + mainRng() * 1.8;
    const out = 0.35 + mainRng() * 1.7;
    sparkleBurst.emit(
      x + (mainRng() - 0.5) * 0.3,
      y + (mainRng() - 0.5) * 0.35,
      z + (mainRng() - 0.5) * 0.3,
      Math.cos(a) * out,
      up,
      Math.sin(a) * out,
      0.055 + mainRng() * 0.12,
      1.1 + mainRng() * 1.4,
      SPARK_COLORS[Math.floor(mainRng() * SPARK_COLORS.length)],
      0.18
    );
  }
}

function collectEmber(e) {
  if (e.collected) return;
  e.collected = true;
  e.group.visible = false;
  state.embers++;
  updateHud();
  audio.collect(state.embers - 1);
  cam.trauma = Math.min(1, cam.trauma + 0.07);
  emitGroundRing(e.x, e.z, 14, 0.6);
  spawnPickupSparks(e.x, e.baseY + 0.8, e.z, 1);
  if (state.embers >= state.total) {
    state.awakenPending = 1.05;
  }
}

function updateEmbers(dt, time) {
  const active = state.phase === 'play' && !state.completionOpen && !state.helpOpen;
  for (const e of embers) {
    if (e.collected) continue;
    const hover = 0.8 + Math.sin(time * 1.5 + e.phase) * 0.075;
    e.hover = hover;
    e.core.position.y = hover;
    e.core.rotation.y = time * 0.85 + e.phase;
    e.core.rotation.x = 0.18 * Math.sin(time * 0.7 + e.phase);
    e.inner.rotation.y = -time * 1.25;
    e.ring1.position.y = hover;
    e.ring1.rotation.set(time * 0.62 + e.phase, time * 0.4, 0.2);
    e.ring2.position.y = hover;
    e.ring2.rotation.set(0.3 + time * 0.2, time * 0.5 + e.phase, time * 0.33);
    e.halo.position.y = hover;
    e.halo.material.opacity = 0.5 + 0.09 * Math.sin(time * 2.1 + e.phase);
    e.halo.scale.setScalar(1.08 + 0.08 * Math.sin(time * 1.9 + e.phase));
    e.haloCore.position.y = hover;
    e.beamMat.uniforms.uTime.value = time;
    e.floorGlow.material.opacity = 0.17 + 0.04 * Math.sin(time * 1.7 + e.phase);
    if (active) {
      const dx = e.x - player.x;
      const dz = e.z - player.z;
      if (dx * dx + dz * dz < 1.08 * 1.08) collectEmber(e);
    }
  }
}

/* ------------------------------------------------------------------ *
 *  PROMPT
 * ------------------------------------------------------------------ */

function hidePrompt() {
  promptShown = false;
  if (dom.prompt) dom.prompt.classList.remove('is-visible');
}

function updatePrompt() {
  const active = state.phase === 'play' && !state.completionOpen && !state.helpOpen;
  const show = active && state.nearTree;
  if (show === promptShown) return;
  promptShown = show;
  dom.prompt.classList.toggle('is-visible', show);
}

/* ------------------------------------------------------------------ *
 *  ATMOSPHERE
 * ------------------------------------------------------------------ */

function updateAtmosphere(dt, time) {
  const exterior = cam.mode === 'orbit' || cam.mode === 'tour';
  const fogTarget = exterior ? 0.0024 : 0.017;
  scene.fog.density = damp(scene.fog.density, fogTarget, exterior ? 2.8 : 1.7, dt);

  const awakeBoost = state.phase === 'awakening' ? 0.1 : 0;
  const bloomTarget = (exterior ? 0.82 : 0.64) + fx.surge * 0.16 + awakeBoost;
  bloomPass.strength = damp(bloomPass.strength, bloomTarget, 3.0, dt);
  bloomPass.radius = damp(bloomPass.radius, exterior ? 0.72 : 0.64, 2.0, dt);
  bloomPass.threshold = damp(bloomPass.threshold, exterior ? 0.88 : 0.82, 2.0, dt);
  renderer.toneMappingExposure = damp(renderer.toneMappingExposure, exterior ? 1.02 : 0.97, 2.5, dt);

  // Depth of field: keep the fir / globe crisp and let the far snowfield,
  // pines and stars melt into soft bokeh.
  if (dofPass) {
    const camDist = camera.position.distanceTo(_globeLook);
    const farField = exterior || camDist > 24;
    dofPass.focusFar = damp(dofPass.focusFar, camDist + (farField ? 15.5 : 12.5), 2.4, dt);
    dofPass.range = damp(dofPass.range, farField ? 58 : 34, 2.2, dt);
    dofPass.maxBlur = damp(dofPass.maxBlur, farField ? 5.8 : 3.2, 2.2, dt);
  }

  // the whole globe rocks on its cradle, then truly comes to rest
  wobble.vx += (-34 * wobble.x - 3.4 * wobble.vx) * dt;
  wobble.vz += (-31 * wobble.z - 3.1 * wobble.vz) * dt;
  wobble.x += wobble.vx * dt;
  wobble.z += wobble.vz * dt;
  const wt = Math.hypot(wobble.x, wobble.z);
  if (wt > 0.05) {
    wobble.x *= 0.05 / wt;
    wobble.z *= 0.05 / wt;
  }
  if (Math.hypot(wobble.x, wobble.z) < 0.0006 && Math.hypot(wobble.vx, wobble.vz) < 0.002) {
    wobble.x = 0;
    wobble.z = 0;
    wobble.vx = 0;
    wobble.vz = 0;
  }
  const env = shakeEnvelope();
  const swayX = (Math.sin(time * 8.6 + 0.3) * 0.016 + Math.sin(time * 13.1 + 1.1) * 0.006) * env;
  const swayZ = (Math.sin(time * 7.2 + 0.9) * 0.021 + Math.sin(time * 11.4 + 0.2) * 0.007) * env;
  world.tiltRoot.rotation.x = wobble.x + swayX;
  world.tiltRoot.rotation.z = wobble.z + swayZ;
  fx.shakeT = Math.max(0, fx.shakeT - dt);

  fx.surge = damp(fx.surge, 0, 2.4, dt);
  fx.glassShake = damp(fx.glassShake, 0, 4.6, dt);
  world.glassUniforms.uShake.value = fx.glassShake;
  world.ledUniforms.uSurge.value = fx.surge;
  world.ledUniforms.uFlicker.value = 0.54 + fx.surge * 0.22;

  gradePass.uniforms.uTime.value = time;
  gradePass.uniforms.uVignette.value = exterior ? 0.54 : 0.4;
  gradePass.uniforms.uStreak.value = exterior ? 0.26 : 0.15;
  world.update(time);
}

function applyPointScale() {
  const hPx = renderer.domElement.height;
  const fov = (camera.fov * Math.PI) / 180;
  const scale = hPx / (2 * Math.tan(fov / 2));
  world.setPointScale(scale);
  tree.setScales(scale);
  snowfall.setPointScale(scale);
  snowBurst.setPointScale(scale);
  sparkleBurst.setPointScale(scale);
}

/* ------------------------------------------------------------------ *
 *  FRAME LOOP
 * ------------------------------------------------------------------ */

function stepSimulation(dt) {
  elapsed += dt;
  updateStateMachine(dt);
  updatePlayer(dt, elapsed);
  updateCinematicShake();
  tree.update(dt, elapsed);
  flushCanopyBursts();
  updateLeafDust(dt);
  updateFountain(dt, elapsed);
  updateEmbers(dt, elapsed);
  updateTourTime(dt);
  updateOrbitAuto(dt);
  updateCamera(dt, elapsed);
  updateAtmosphere(dt, elapsed);

  if (state.snowLevel > 0) state.snowLevel = Math.max(0, state.snowLevel - dt / SNOW_DRAIN_TIME);
  snowfall.setActiveFraction(state.snowLevel);
  snowfall.update(dt, elapsed);
  if (state.snowRise > 0) {
    state.snowRise = Math.max(0, state.snowRise - dt);
    state.snowRiseAcc += dt * 260;
    const s = snowfall;
    while (state.snowRiseAcc >= 1) {
      state.snowRiseAcc -= 1;
      const i = Math.floor(mainRng() * s.count);
      if (s.state[i] !== 1) continue;
      snowBurst.emit(
        s.x[i] + (mainRng() - 0.5) * 0.1,
        s.y[i],
        s.z[i] + (mainRng() - 0.5) * 0.1,
        (mainRng() - 0.5) * 0.25,
        s.speed[i] * (2.0 + s.fast[i] * 0.8),
        (mainRng() - 0.5) * 0.25,
        0.022 + mainRng() * 0.035,
        0.55 + mainRng() * 0.45
      );
    }
  }
  snowBurst.update(dt, elapsed);
  sparkleBurst.update(dt, elapsed);
  footprints.update(dt);
  if (lensSnow) {
    if (state.phase === 'play') {
      lensSnow.update(dt, elapsed, {
        level: state.snowLevel,
        moving: clamp(player.speed / 3.9, 0, 1),
        shaking: fx.shakeT > 0,
      });
    }
  }
  audio.update();
  applyPointScale();
  updatePrompt();
  updateSnowMeter();
}

function animate() {
  requestAnimationFrame(animate);
  const raw = clock.getDelta();
  const dt = Math.min(raw, 0.05);
  frameCount++;
  stepSimulation(dt);
  composer.render();

  // gentle adaptive resolution if a machine is struggling
  if (!qualityReduced && frameCount > 120) {
    fpsAccum += Math.min(raw, 0.1);
    fpsFrames++;
    if (fpsFrames >= 90) {
      const avg = fpsAccum / fpsFrames;
      if (avg > 0.034 && renderer.getPixelRatio() > 1.0) {
        qualityReduced = true;
        const newDpr = Math.max(1.0, renderer.getPixelRatio() * 0.8);
        renderer.setPixelRatio(newDpr);
        composer.setPixelRatio(newDpr);
        handleResize();
      }
      fpsAccum = 0;
      fpsFrames = 0;
    }
  }
}

/* ------------------------------------------------------------------ *
 *  BOOT
 * ------------------------------------------------------------------ */

async function boot() {
  cacheDom();
  document.body.classList.toggle('is-touch', isTouch);
  const timings = {};
  let tMark = performance.now();
  const mark = (name) => {
    const now = performance.now();
    timings[name] = Math.round(now - tMark);
    tMark = now;
  };
  try {
    setLoader(6, 'Brewing midnight…');
    await nextFrame();
    initRenderer();
    mark('renderer');
    setLoader(18, 'Hanging the stars…');
    await nextFrame();
    world = createWorld(scene, renderer);
    mark('world');
    setLoader(42, 'Growing the oldest fir…');
    await nextFrame();
    tree = createTree();
    world.contentRoot.add(tree.group);
    mark('tree');
    setLoader(70, 'Raising a snowstorm…');
    await nextFrame();
    mainRng = makeRNG(1947);
    snowfall = new Snowfall();
    snowBurst = new SnowBurst();
    sparkleBurst = new SparkleBurst();
    world.contentRoot.add(snowfall.points, snowBurst.points, sparkleBurst.points);
    footprints = new Footprints(createFootprintTexture(), world.contentRoot);
    lensSnow = new LensSnow(dom.lensFx);
    audio = new Soundscape();
    createEmbers();
    setupUI();
    clock = new THREE.Clock();
    mark('systems');

    // first-person view is live immediately
    cam.fpYaw = Math.atan2(WORLD.SPAWN.x, WORLD.SPAWN.z);
    cam.fpPitch = 0.2;
    cam.mode = 'play';
    snapPlayCamera();
    tree.update(0.016, 0);
    setPhase('play');
    updateSnowMeter();
    updateHud();
    updateOrbitAuto(0);
    updateCamera(0.016, 0);
    updateAtmosphere(0.016, 0);
    applyPointScale();

    setLoader(88, 'Hanging the lights…');
    await nextFrame();
    // warm every material now, so stepping outside to the cinematic view is seamless
    renderer.compile(scene, camera);
    mark('compile');
    setLoader(92, 'Polishing the glass…');
    await nextFrame();
    composer.render();
    setLoader(100, 'Ready');
    await nextFrame();
    mark('firstFrames');
    window.__christmasTree.timings = timings;

    started = true;
    clock.start();
    animate();
    await nextFrame();
    await nextFrame();
    document.body.classList.add('is-ready');
    dom.loader.classList.add('is-hidden');
    setTimeout(() => {
      if (dom.loader && dom.loader.parentNode) dom.loader.parentNode.removeChild(dom.loader);
    }, 1600);
    setTimeout(() => {
      if (dom.controlsHint) {
        dom.controlsHint.classList.add('is-visible');
        hintTimer = setTimeout(() => dom.controlsHint.classList.remove('is-visible'), 11000);
      }
    }, 450);
  } catch (err) {
    console.error(err);
    const msg =
      err && err.message
        ? err.message
        : 'Something went wrong while building the snowglobe. Please reload in a modern browser.';
    showFatal(msg);
  }
}

// A small debug handle — handy for automated tests and for the curious.
window.__christmasTree = {
  get phase() {
    return state.phase;
  },
  state,
  cam,
  player,
  get tree() {
    return tree;
  },
  get world() {
    return world;
  },
  get camera() {
    return camera;
  },
  get renderer() {
    return renderer;
  },
  get composer() {
    return composer;
  },
  get bloomPass() {
    return bloomPass;
  },
  get dofPass() {
    return dofPass;
  },
  get lensSnow() {
    return lensSnow;
  },
  get fx() {
    return fx;
  },
  get gradePass() {
    return gradePass;
  },
  get scene() {
    return scene;
  },
  get audio() {
    return audio;
  },
  get embers() {
    return embers;
  },
  get snowfall() {
    return snowfall;
  },
  get snowBurst() {
    return snowBurst;
  },
  get sparkleBurst() {
    return sparkleBurst;
  },
  api: {
    jump: () => attemptJump(),
    shiver: () => triggerGlobeShiver(),
    push: (power = 1) => {
      const rc = Math.hypot(player.x, player.z) || 1;
      doPush(-player.x / rc, -player.z / rc, power, 'debug');
    },
    cinematicPush: (power = 1) => {
      if (state.phase !== 'cinematic' && state.phase !== 'tour') return;
      pushFromView(power);
    },
    collectAll: () => {
      for (const e of embers) if (!e.collected) collectEmber(e);
    },
    enterCinematic: () => enterCinematic(),
    leaveCinematic: () => leaveCinematic(),
    toggleCinematic: () => toggleCinematic(),
    enterTour: () => enterTour(),
    leaveTour: () => leaveTour(),
    toggleTour: () => toggleTour(),
    refillSnow: () => refillSnow(true),
    setSnowLevel: (level) => {
      state.snowLevel = clamp(level, 0, 1);
      state.snowPct = -1;
      if (snowfall) snowfall.setActiveFraction(state.snowLevel);
      updateSnowMeter();
    },
    teleport: (x, z) => {
      player.x = x;
      player.z = z;
      snapPlayCamera();
    },
    look: (yaw, pitch) => {
      cam.fpYaw = yaw;
      if (typeof pitch === 'number') cam.fpPitch = clamp(pitch, FP_PITCH_MIN, FP_PITCH_MAX);
    },
    advance: (seconds, dt = 1 / 60) => {
      let left = Math.max(0, seconds);
      const step = Math.max(0.004, Math.min(0.05, dt));
      let n = 0;
      while (left > 1e-6 && n < 20000) {
        const d = Math.min(step, left);
        stepSimulation(d);
        left -= d;
        n++;
      }
      return { steps: n, elapsed, phase: state.phase, remaining: left };
    },
    render: () => {
      stepSimulation(1 / 60);
      composer.render();
    },
  },
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
