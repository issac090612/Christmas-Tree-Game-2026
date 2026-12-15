import * as THREE from 'three';
import { WORLD, clamp, lerp, smoothstep, easeInOutCubic, snowHeight, snowNormal, makeRNG } from './util.js';

const TAU = Math.PI * 2;
const _fpN = new THREE.Vector3();
const _fpUp = new THREE.Vector3(0, 1, 0);
const _fpF = new THREE.Vector3();
const _fpX = new THREE.Vector3();
const _fpM = new THREE.Matrix4();

/* ================================================================== *
 *  SNOWFALL
 *  A finite snow storm that can fill the entire glass. Flakes live all
 *  over the sphere, swirl when the globe is shaken, fall, and settle as
 *  the snow level drains away.
 * ================================================================== */

export class Snowfall {
  constructor(count = 8000) {
    this.count = count;
    this.rng = makeRNG(7741);
    this.geometry = new THREE.BufferGeometry();
    this.positions = new Float32Array(count * 3);
    this.sizes = new Float32Array(count);
    this.kinds = new Float32Array(count);
    this.tints = new Float32Array(count);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aKind', new THREE.BufferAttribute(this.kinds, 1));
    this.geometry.setAttribute('aTint', new THREE.BufferAttribute(this.tints, 1));
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 11, 0), 20);
    this.geometry.setDrawRange(0, count);

    this.material = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 1000 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      fog: false,
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aKind;
        attribute float aTint;
        uniform float uScale;
        varying float vSoft;
        varying float vKind;
        varying float vTint;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vSoft = smoothstep(-1.0, -8.0, mv.z);
          vKind = aKind;
          vTint = aTint;
          gl_PointSize = clamp(aSize * uScale / max(0.25, -mv.z), 1.1, 46.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying float vSoft;
        varying float vKind;
        varying float vTint;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float d = length(uv) * 2.0;
          if (d > 1.0) discard;
          float core = smoothstep(1.0, 0.12, d);
          float arms = pow(abs(cos(atan(uv.y, uv.x) * 3.0)), 9.0) * smoothstep(1.0, 0.18, d);
          float sparkle = pow(max(0.0, 1.0 - d), 5.0) * 0.35;
          float a = (core * 0.82 + arms * 0.28 * vKind + sparkle) * 0.9;
          a *= mix(0.2, 1.0, vSoft);
          vec3 cool = vec3(0.74, 0.86, 1.06);
          vec3 warm = vec3(1.08, 0.97, 0.82);
          vec3 col = mix(cool, warm, vTint) * (0.94 + core * 0.38 + sparkle * 0.45);
          gl_FragColor = vec4(col, clamp(a, 0.0, 0.96));
        }
      `,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.points.name = 'snowfall';
    this.activeCount = count;
    this.activeFraction = 1;

    this.x = new Float32Array(count);
    this.y = new Float32Array(count);
    this.z = new Float32Array(count);
    this.sx = new Float32Array(count);
    this.sy = new Float32Array(count);
    this.sz = new Float32Array(count);
    this.tx = new Float32Array(count);
    this.ty = new Float32Array(count);
    this.tz = new Float32Array(count);
    this.speed = new Float32Array(count);
    this.size = new Float32Array(count);
    this.phase = new Float32Array(count);
    this.drift = new Float32Array(count);
    this.riseT = new Float32Array(count);
    this.riseDur = new Float32Array(count);
    this.riseSpin = new Float32Array(count);
    this.state = new Uint8Array(count); // 0 falling, 1 rising
    this.fast = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      this.spawnInitial(i);
    }
    this.writeBuffers();
  }

  /** A random point anywhere in the breathable volume of the globe. */
  randomInteriorSpot(out) {
    const R = WORLD.GLOBE_R;
    const cy = WORLD.GLOBE_Y;
    for (let tries = 0; tries < 24; tries++) {
      const y = lerp(1.35, 24.35, this.rng());
      const dy = y - cy;
      const limSq = R * R - dy * dy;
      if (limSq <= 0.5) continue;
      const lim = Math.sqrt(limSq) - 0.55;
      const rr = Math.sqrt(this.rng()) * lim;
      const a = this.rng() * TAU;
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      if (y <= snowHeight(x, z) + 0.35) continue;
      out.x = x;
      out.y = y;
      out.z = z;
      return out;
    }
    out.x = 0;
    out.y = 20.5;
    out.z = 0;
    return out;
  }

  spawnInitial(i) {
    const spot = this.randomInteriorSpot({});
    this.x[i] = spot.x;
    this.y[i] = spot.y;
    this.z[i] = spot.z;
    this.speed[i] = 0.46 + this.rng() * 0.55;
    this.size[i] = 0.024 + Math.pow(this.rng(), 1.9) * 0.05 + (this.rng() < 0.04 ? 0.022 : 0);
    this.phase[i] = this.rng() * TAU;
    this.drift[i] = 0.12 + this.rng() * 0.28;
    this.kinds[i] = this.rng() < 0.2 ? 1 : 0;
    this.tints[i] = Math.pow(this.rng(), 2.0) * 0.55;
    this.state[i] = 0;
    this.fast[i] = 0;
    this.sizes[i] = this.size[i];
    this.kinds[i] = this.rng() < 0.2 ? 1 : 0;
    this.tints[i] = Math.pow(this.rng(), 2.0) * 0.55;
  }

  /** Shake the globe: every flake is tossed into the whole volume. */
  swirl() {
    const rng = this.rng;
    for (let i = 0; i < this.count; i++) {
      this.state[i] = 1;
      this.riseT[i] = -rng() * 0.22;
      this.riseDur[i] = 0.55 + rng() * 0.4;
      this.sx[i] = this.x[i];
      this.sy[i] = this.y[i];
      this.sz[i] = this.z[i];
      this.tx[i] = 0;
      this.ty[i] = 0;
      this.tz[i] = 0;
      this._spot = this._spot || {};
      const spot = this.randomInteriorSpot(this._spot);
      this.tx[i] = spot.x;
      this.ty[i] = spot.y;
      this.tz[i] = spot.z;
      this.riseSpin[i] = (rng() - 0.35) * 2.6;
      this.fast[i] = 1.35 + rng() * 0.7;
    }
  }

  /** Backwards-compatible alias used by older callers. */
  resetToTop() {
    this.swirl();
  }

  /** How much of the storm is visible (0..1) as the snow meter drains. */
  setActiveFraction(frac) {
    const f = clamp(frac, 0, 1);
    this.activeFraction = f;
    const n = Math.round(this.count * f);
    if (n === this.activeCount) return;
    this.activeCount = n;
    this.geometry.setDrawRange(0, n);
    this.points.visible = n > 0;
  }

  update(dt, time) {
    const R = WORLD.GLOBE_R;
    const cy = WORLD.GLOBE_Y;
    const rng = this.rng;
    const windX = Math.sin(time * 0.21) * 0.38 + Math.sin(time * 0.07 + 1.0) * 0.22 + Math.sin(time * 0.53) * 0.08;
    const windZ = Math.cos(time * 0.17 + 0.5) * 0.3 + Math.cos(time * 0.06 + 0.4) * 0.14 + Math.cos(time * 0.47) * 0.07;
    for (let i = 0; i < this.count; i++) {
      if (this.state[i] === 1) {
        this.riseT[i] += dt / this.riseDur[i];
        const t = clamp(this.riseT[i], 0, 1);
        if (this.riseT[i] <= 0) {
          this.x[i] = this.sx[i];
          this.y[i] = this.sy[i];
          this.z[i] = this.sz[i];
        } else if (t >= 1) {
          this.x[i] = this.tx[i];
          this.y[i] = this.ty[i];
          this.z[i] = this.tz[i];
          this.state[i] = 0;
        } else {
          const e = easeInOutCubic(t);
          const ang = this.riseSpin[i] * (1 - e);
          const ca = Math.cos(ang);
          const sa = Math.sin(ang);
          const bx = lerp(this.sx[i], this.tx[i], e);
          const bz = lerp(this.sz[i], this.tz[i], e);
          this.x[i] = bx * ca - bz * sa;
          this.z[i] = bx * sa + bz * ca;
          this.y[i] = lerp(this.sy[i], this.ty[i], e) + Math.sin(t * Math.PI) * 0.4;
        }
      } else {
        let y = this.y[i];
        let x = this.x[i];
        let z = this.z[i];
        const fast = this.fast[i];
        const fallSpeed = this.speed[i] * (1 + fast * 1.3);
        y -= fallSpeed * dt;
        const ph = this.phase[i];
        const dr = this.drift[i];
        x += (windX * 0.42 + Math.sin(time * 0.58 + ph) * dr + Math.sin(time * 1.7 + ph * 2.1) * 0.05) * dt;
        z += (windZ * 0.42 + Math.cos(time * 0.49 + ph * 1.31) * dr + Math.cos(time * 1.55 + ph * 1.7) * 0.05) * dt;
        // keep flakes inside the glass
        const dy = y - cy;
        const maxR = Math.sqrt(Math.max(0.05, R * R - dy * dy)) - 0.2;
        const rr = Math.hypot(x, z);
        if (rr > maxR) {
          x *= maxR / rr;
          z *= maxR / rr;
        }
        const ground = snowHeight(x, z) + 0.02;
        if (y <= ground) {
          this.fast[i] = 0;
          const spot = this.randomInteriorSpot(this._spot || (this._spot = {}));
          x = spot.x;
          y = spot.y;
          z = spot.z;
          // respawn with a new personality
          this.speed[i] = 0.46 + rng() * 0.55;
          this.phase[i] = rng() * TAU;
          this.kinds[i] = rng() < 0.2 ? 1 : 0;
          this.tints[i] = Math.pow(rng(), 2.0) * 0.55;
          this.geometry.attributes.aKind.needsUpdate = true;
          this.geometry.attributes.aTint.needsUpdate = true;
        } else if (fast > 0 && y < 3.0) {
          // ease back to a calm drift near the ground
          this.fast[i] = Math.max(0, fast - dt * 0.35);
        }
        this.x[i] = x;
        this.y[i] = y;
        this.z[i] = z;
      }
      this.positions[i * 3] = this.x[i];
      this.positions[i * 3 + 1] = this.y[i];
      this.positions[i * 3 + 2] = this.z[i];
      this.sizes[i] = this.size[i] * (this.state[i] === 1 ? 1.45 : 1 + Math.min(1, this.fast[i]) * 0.45);
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.aSize.needsUpdate = true;
  }

  writeBuffers() {
    for (let i = 0; i < this.count; i++) {
      this.positions[i * 3] = this.x[i];
      this.positions[i * 3 + 1] = this.y[i];
      this.positions[i * 3 + 2] = this.z[i];
      this.sizes[i] = this.size[i];
    }
  }

  setPointScale(scale) {
    this.material.uniforms.uScale.value = scale;
  }
}

/* ================================================================== *
 *  TRANSIENT SNOW — clumps knocked from the boughs, powder kicked up
 *  by footsteps and landings.
 * ================================================================== */

export class SnowBurst {
  constructor(count = 2000) {
    this.count = count;
    this.cursor = 0;
    this.geometry = new THREE.BufferGeometry();
    this.positions = new Float32Array(count * 3);
    this.sizes = new Float32Array(count);
    this.alphas = new Float32Array(count);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 8, 0), 30);
    this.material = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 1000 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      fog: false,
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        uniform float uScale;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vAlpha = aAlpha;
          gl_PointSize = clamp(aSize * uScale / max(0.25, -mv.z), 1.0, 50.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying float vAlpha;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float d = length(uv) * 2.0;
          if (d > 1.0) discard;
          float a = smoothstep(1.0, 0.25, d);
          float core = smoothstep(0.62, 0.1, d);
          vec3 col = vec3(0.78, 0.87, 1.0) * (1.0 + core * 0.1);
          gl_FragColor = vec4(col, a * vAlpha);
        }
      `,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    this.points.name = 'snowBurst';
    this.pos = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.life = new Float32Array(count);
    this.maxLife = new Float32Array(count);
    this.size = new Float32Array(count);
    this.spin = new Float32Array(count);
    this.active = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      this.positions[i * 3 + 1] = -100;
    }
  }

  emit(x, y, z, vx, vy, vz, size, life) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.count;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.size[i] = size;
    this.spin[i] = Math.random() * TAU;
    this.active[i] = 1;
  }

  update(dt, time) {
    const g = 5.2;
    const wind = Math.sin(time * 0.6) * 0.25;
    for (let i = 0; i < this.count; i++) {
      if (!this.active[i]) continue;
      let life = this.life[i] - dt;
      this.life[i] = life;
      if (life <= 0) {
        this.active[i] = 0;
        this.alphas[i] = 0;
        this.positions[i * 3 + 1] = -100;
        continue;
      }
      const k = i * 3;
      let vx = this.vel[k];
      let vy = this.vel[k + 1];
      let vz = this.vel[k + 2];
      vy -= g * dt;
      const drag = Math.exp(-0.55 * dt);
      vx *= drag;
      vy *= drag;
      vz *= drag;
      vx += wind * dt + Math.sin(time * 1.7 + this.spin[i]) * 0.35 * dt;
      vz += Math.cos(time * 1.3 + this.spin[i] * 1.4) * 0.3 * dt;
      this.vel[k] = vx;
      this.vel[k + 1] = vy;
      this.vel[k + 2] = vz;
      this.pos[k] += vx * dt;
      this.pos[k + 1] += vy * dt;
      this.pos[k + 2] += vz * dt;
      const ground = snowHeight(this.pos[k], this.pos[k + 2]) + 0.02;
      if (this.pos[k + 1] < ground) {
        this.pos[k + 1] = ground;
        this.vel[k] *= 0.4;
        this.vel[k + 1] = 0;
        this.vel[k + 2] *= 0.4;
        life = Math.min(life, 0.25);
        this.life[i] = life;
      }
      const t = clamp(life / this.maxLife[i], 0, 1);
      const fadeIn = clamp((1 - t) * 8, 0, 1);
      this.alphas[i] = Math.pow(t, 0.65) * fadeIn * 0.95;
      this.positions[k] = this.pos[k];
      this.positions[k + 1] = this.pos[k + 1];
      this.positions[k + 2] = this.pos[k + 2];
      this.sizes[i] = this.size[i] * (0.7 + 0.3 * Math.min(1, (1 - t) * 3));
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.aAlpha.needsUpdate = true;
    this.geometry.attributes.aSize.needsUpdate = true;
  }

  setPointScale(scale) {
    this.material.uniforms.uScale.value = scale;
  }
}

/* ================================================================== *
 *  SPARKLES — warm celebratory motes for embers and the waking star
 * ================================================================== */

export class SparkleBurst {
  constructor(count = 1300) {
    this.count = count;
    this.cursor = 0;
    this.geometry = new THREE.BufferGeometry();
    this.positions = new Float32Array(count * 3);
    this.colors = new Float32Array(count * 3);
    this.sizes = new Float32Array(count);
    this.alphas = new Float32Array(count);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 8, 0), 40);
    this.material = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 1000 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        attribute vec3 aColor;
        uniform float uScale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vColor = aColor;
          vAlpha = aAlpha;
          gl_PointSize = clamp(aSize * uScale / max(0.35, -mv.z), 1.0, 56.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float d = length(uv) * 2.0;
          if (d > 1.0) discard;
          float core = smoothstep(0.34, 0.0, d);
          float halo = pow(max(0.0, 1.0 - d), 2.6);
          gl_FragColor = vec4(vColor * (core * 2.4 + halo * 0.45) * vAlpha, 1.0);
        }
      `,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.points.name = 'sparkles';
    this.pos = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.life = new Float32Array(count);
    this.maxLife = new Float32Array(count);
    this.size = new Float32Array(count);
    this.grav = new Float32Array(count);
    this.phase = new Float32Array(count);
    this.active = new Uint8Array(count);
    for (let i = 0; i < count; i++) this.positions[i * 3 + 1] = -100;
  }

  emit(x, y, z, vx, vy, vz, size, life, color, gravity = -0.15) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.count;
    const k = i * 3;
    this.pos[k] = x;
    this.pos[k + 1] = y;
    this.pos[k + 2] = z;
    this.vel[k] = vx;
    this.vel[k + 1] = vy;
    this.vel[k + 2] = vz;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.size[i] = size;
    this.grav[i] = gravity;
    this.phase[i] = Math.random() * TAU;
    this.colors[k] = color[0];
    this.colors[k + 1] = color[1];
    this.colors[k + 2] = color[2];
    this.active[i] = 1;
  }

  update(dt, time) {
    for (let i = 0; i < this.count; i++) {
      if (!this.active[i]) continue;
      let life = this.life[i] - dt;
      if (life <= 0) {
        this.active[i] = 0;
        this.alphas[i] = 0;
        this.positions[i * 3 + 1] = -100;
        continue;
      }
      this.life[i] = life;
      const k = i * 3;
      const drag = Math.exp(-1.1 * dt);
      this.vel[k] *= drag;
      this.vel[k + 1] = this.vel[k + 1] * drag + this.grav[i] * dt;
      this.vel[k + 2] *= drag;
      this.vel[k] += Math.sin(time * 2.1 + this.phase[i]) * 0.3 * dt;
      this.vel[k + 2] += Math.cos(time * 1.8 + this.phase[i] * 1.3) * 0.3 * dt;
      this.pos[k] += this.vel[k] * dt;
      this.pos[k + 1] += this.vel[k + 1] * dt;
      this.pos[k + 2] += this.vel[k + 2] * dt;
      const t = clamp(life / this.maxLife[i], 0, 1);
      const flick = 0.7 + 0.3 * Math.sin(time * 9 + this.phase[i] * 5);
      this.alphas[i] = Math.pow(t, 0.75) * Math.min(1, (1 - t) * 12) * flick;
      this.positions[k] = this.pos[k];
      this.positions[k + 1] = this.pos[k + 1];
      this.positions[k + 2] = this.pos[k + 2];
      this.sizes[i] = this.size[i];
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.aAlpha.needsUpdate = true;
    this.geometry.attributes.aSize.needsUpdate = true;
    this.geometry.attributes.aColor.needsUpdate = true;
  }

  setPointScale(scale) {
    this.material.uniforms.uScale.value = scale;
  }
}

/* ================================================================== *
 *  FOOTPRINTS — pressed into the snowfield and slowly filled back in
 * ================================================================== */

export class Footprints {
  constructor(texture, parent) {
    this.pool = [];
    this.cursor = 0;
    this.parent = parent;
    const geo = new THREE.PlaneGeometry(0.17, 0.3);
    geo.rotateX(Math.PI / 2);
    for (let i = 0; i < 26; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        opacity: 0,
        color: 0xffffff,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        fog: true,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 1;
      parent.add(mesh);
      this.pool.push({ mesh, life: 0, maxLife: 1 });
    }
  }

  place(x, z, heading, side = 0, strength = 1) {
    const p = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.pool.length;
    const rx = Math.cos(heading) * 0.1 * side;
    const rz = -Math.sin(heading) * 0.1 * side;
    const px = x + rx;
    const pz = z + rz;
    p.mesh.position.set(px, snowHeight(px, pz) + 0.024, pz);
    // lie flat on the slope with the toe pointing along the walker's heading
    _fpN.copy(snowNormal(px, pz));
    _fpN.addScaledVector(_fpUp, 0.55).normalize();
    _fpF.set(Math.sin(heading), 0, Math.cos(heading));
    _fpF.addScaledVector(_fpN, -_fpF.dot(_fpN));
    if (_fpF.lengthSq() < 1e-5) _fpF.set(0, 0, 1);
    _fpF.normalize();
    _fpX.crossVectors(_fpN, _fpF).normalize();
    _fpM.makeBasis(_fpX, _fpN, _fpF);
    p.mesh.quaternion.setFromRotationMatrix(_fpM);
    p.mesh.scale.setScalar(0.9 + Math.random() * 0.22);
    p.maxLife = 16 + Math.random() * 8;
    p.life = p.maxLife;
    p.strength = strength;
    p.mesh.visible = true;
  }

  update(dt) {
    for (const p of this.pool) {
      if (!p.mesh.visible) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      const t = p.life / p.maxLife;
      p.mesh.material.opacity = Math.min(1, t * 2.4) * 0.78 * (p.strength || 1);
    }
  }
}
