import { clamp, smoothstep } from './util.js';

/**
 * Tiny 2D overlay for snow that lands on the "lens" — the screen, from the
 * keeper's point of view. Flakes stick, drift a little, melt, and disappear.
 * Kept off the WebGL canvas so it never fights depth of field or bloom.
 */
export class LensSnow {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.flakes = [];
    this.sprites = [];
    this.spawnAcc = 0;
    this.w = 1;
    this.h = 1;
    this.dpr = 1;
    if (!this.ctx) return;
    this._buildSprites();
    this._resize = () => this.resize();
    window.addEventListener('resize', this._resize);
    this.resize();
  }

  resize() {
    if (!this.canvas) return;
    this.w = Math.max(1, window.innerWidth);
    this.h = Math.max(1, window.innerHeight);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.w * this.dpr);
    this.canvas.height = Math.floor(this.h * this.dpr);
  }

  _buildSprites() {
    const make = (kind) => {
      const S = 96;
      const c = document.createElement('canvas');
      c.width = c.height = S;
      const x = c.getContext('2d');
      const cx = S / 2;
      x.translate(cx, cx);
      if (kind === 0) {
        // soft out-of-focus flake
        const g = x.createRadialGradient(0, 0, 0, 0, 0, 40);
        g.addColorStop(0, 'rgba(238,247,255,0.92)');
        g.addColorStop(0.42, 'rgba(210,230,255,0.5)');
        g.addColorStop(1, 'rgba(180,210,250,0)');
        x.fillStyle = g;
        x.beginPath();
        x.arc(0, 0, 40, 0, Math.PI * 2);
        x.fill();
        return c;
      }
      if (kind === 3) {
        // tiny droplet
        const g = x.createRadialGradient(-4, -5, 0, 0, 0, 22);
        g.addColorStop(0, 'rgba(255,255,255,0.95)');
        g.addColorStop(0.35, 'rgba(215,236,255,0.7)');
        g.addColorStop(1, 'rgba(185,218,255,0)');
        x.fillStyle = g;
        x.beginPath();
        x.arc(0, 0, 22, 0, Math.PI * 2);
        x.fill();
        return c;
      }
      // six-armed snow crystal, with a soft halo and a hint of blur
      const halo = x.createRadialGradient(0, 0, 0, 0, 0, 45);
      halo.addColorStop(0, 'rgba(218,237,255,0.34)');
      halo.addColorStop(0.55, 'rgba(196,224,255,0.12)');
      halo.addColorStop(1, 'rgba(180,215,255,0)');
      x.fillStyle = halo;
      x.beginPath();
      x.arc(0, 0, 45, 0, Math.PI * 2);
      x.fill();
      x.lineCap = 'round';
      x.shadowColor = 'rgba(200,228,255,0.85)';
      x.shadowBlur = 7;
      const arms = 6;
      for (let pass = 0; pass < 2; pass++) {
        x.globalAlpha = pass === 0 ? 0.28 : 0.9;
        x.lineWidth = pass === 0 ? 5 : 1.5;
        x.strokeStyle = pass === 0 ? 'rgba(190,220,255,0.6)' : 'rgba(244,250,255,0.95)';
        for (let k = 0; k < arms; k++) {
          const a = (k / arms) * Math.PI * 2 + (kind === 2 ? 0.35 : 0);
          x.save();
          x.rotate(a);
          x.beginPath();
          x.moveTo(0, 0);
          x.lineTo(0, -36);
          x.stroke();
          // little branches on each arm
          x.lineWidth = pass === 0 ? 3.6 : 1.2;
          for (const d of [-22, -29]) {
            x.beginPath();
            x.moveTo(0, d);
            x.lineTo(d * 0.32, d - d * 0.34);
            x.moveTo(0, d);
            x.lineTo(-d * 0.32, d - d * 0.34);
            x.stroke();
          }
          x.restore();
        }
      }
      x.globalAlpha = 1;
      x.shadowBlur = 0;
      const core = x.createRadialGradient(0, 0, 0, 0, 0, 11);
      core.addColorStop(0, 'rgba(255,255,255,0.95)');
      core.addColorStop(1, 'rgba(230,244,255,0)');
      x.fillStyle = core;
      x.beginPath();
      x.arc(0, 0, 11, 0, Math.PI * 2);
      x.fill();
      return c;
    };
    this.sprites = [make(0), make(1), make(2), make(3)];
  }

  _spawnOne(sizeScale = 1) {
    if (!this.ctx || this.flakes.length >= 32) return;
    const r = Math.random();
    const sprite = r < 0.35 ? 0 : r < 0.78 ? 1 : r < 0.93 ? 2 : 3;
    const base = sprite === 0 ? 12 + Math.random() * 16 : sprite === 3 ? 5 + Math.random() * 6 : 11 + Math.random() * 15;
    const life = 1.5 + Math.random() * 2.1;
    this.flakes.push({
      x: 0.04 + Math.random() * 0.92,
      y: 0.05 + Math.random() * 0.9,
      size: base * (0.85 + Math.random() * 0.35) * sizeScale,
      sprite,
      age: 0,
      life,
      rot: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.5,
      vy: 0.006 + Math.random() * 0.024,
      vx: (Math.random() - 0.5) * 0.008,
      alpha: 0.42 + Math.random() * 0.32,
    });
  }

  /** Called when the globe is shaken, so a scattering of flakes find the lens. */
  burst(count = 4) {
    if (!this.ctx) return;
    const n = Math.max(0, Math.min(count, 10));
    for (let i = 0; i < n; i++) this._spawnOne(1.15);
  }

  update(dt, time, opts = {}) {
    if (!this.ctx) return;
    const level = clamp(opts.level ?? 0, 0, 1);
    const moving = clamp(opts.moving ?? 0, 0, 1);
    const shaking = !!opts.shaking;
    const rate = level * (1.35 + moving * 0.6 + (shaking ? 2.2 : 0));
    this.spawnAcc += dt * rate;
    while (this.spawnAcc >= 1) {
      this.spawnAcc -= 1;
      this._spawnOne();
    }
    if (level < 0.02) this.spawnAcc = Math.min(this.spawnAcc, 0.9);
    // slide a little faster if the camera is moving
    for (let i = this.flakes.length - 1; i >= 0; i--) {
      const f = this.flakes[i];
      f.age += dt;
      if (f.age >= f.life) {
        this.flakes.splice(i, 1);
        continue;
      }
      f.x += f.vx * dt;
      f.y += f.vy * dt * (0.7 + moving * 1.8);
      f.rot += f.spin * dt;
    }
    this.draw();
  }

  draw() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.globalCompositeOperation = 'source-over';
    for (const f of this.flakes) {
      const t = f.age / f.life;
      const fadeIn = smoothstep(0, 0.14, f.age);
      const fadeOut = 1 - smoothstep(0.68, 1.0, t);
      const melt = 1 - 0.22 * smoothstep(0.55, 1.0, t);
      const a = f.alpha * fadeIn * fadeOut;
      if (a < 0.01) continue;
      const size = f.size * melt * (0.9 + 0.1 * Math.min(1, f.age * 8));
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(f.x * this.w, f.y * this.h);
      ctx.rotate(f.rot);
      ctx.drawImage(this.sprites[f.sprite], -size / 2, -size / 2, size, size);
      // a tiny wet bead under the flake as it starts to slide
      if (t > 0.35) {
        ctx.globalAlpha = a * 0.22;
        ctx.fillStyle = 'rgba(225,242,255,1)';
        ctx.beginPath();
        ctx.ellipse(0, size * 0.36, size * 0.07, size * 0.15, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }
}
