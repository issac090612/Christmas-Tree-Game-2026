import * as THREE from 'three';
import { clamp, lerp, smoothstep, tileFbm, makeRNG } from './util.js';

const TAU = Math.PI * 2;

/* ------------------------------------------------------------------ *
 *  Procedural texture atelier. Everything in Christmas Tree is generated
 *  locally — no image downloads — so the world loads instantly and
 *  stays crisp at every resolution.
 * ------------------------------------------------------------------ */

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function toTexture(canvas, { srgb = true, repeat = true, anisotropy = 8 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

function heightToNormalCanvas(height, W, H, strength = 3, wrap = true) {
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  const at = (x, y) => {
    if (wrap) {
      x = ((x % W) + W) % W;
      y = ((y % H) + H) % H;
    } else {
      x = clamp(x, 0, W - 1);
      y = clamp(y, 0, H - 1);
    }
    return height[y * W + x];
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      let nx = -dx;
      let ny = dy;
      let nz = 1;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
      const i = (y * W + x) * 4;
      img.data[i] = (nx * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      img.data[i + 2] = (nz * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function lumaHeightFromCanvas(canvas, contrast = 2.2) {
  const ctx = canvas.getContext('2d');
  const { width: W, height: H } = canvas;
  const data = ctx.getImageData(0, 0, W, H).data;
  const h = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const l = (data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114) / 255;
    h[i] = clamp((l - 0.5) * contrast + 0.5, 0, 1);
  }
  return h;
}

const color = (r, g, b, a = 1) => `rgba(${r | 0},${g | 0},${b | 0},${a})`;

/* ------------------------------ BARK ------------------------------ */

export function createBarkMaps() {
  const W = 1024;
  const H = 1024;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  const height = new Float32Array(W * H);
  const roughC = makeCanvas(W, H);
  const roughCtx = roughC.getContext('2d');
  const roughImg = roughCtx.createImageData(W, H);

  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const i = y * W + x;

      // long vertical plates separated by deep fissures
      const base = tileFbm(u, v, 6, 2, 21, 5, 0.56);
      const ridged = 1 - Math.abs(base * 2 - 1);
      const plate = Math.pow(clamp(ridged, 0, 1), 1.15);
      const detail = tileFbm(u, v, 15, 4, 47, 4, 0.5);
      const fine = tileFbm(u, v, 44, 20, 5, 2, 0.5);
      const h = clamp(plate * 0.68 + detail * 0.24 + fine * 0.08, 0, 1);
      height[i] = h;

      // colour: charcoal crevices → cool weathered plates
      let r, g, b;
      if (h < 0.42) {
        const t = h / 0.42;
        r = lerp(24, 60, t);
        g = lerp(21, 49, t);
        b = lerp(23, 46, t);
      } else {
        const t = (h - 0.42) / 0.58;
        r = lerp(60, 126, t);
        g = lerp(49, 105, t);
        b = lerp(46, 89, t);
      }
      // winter lichen / frost on the ridges
      const lichen = smoothstep(0.55, 0.82, tileFbm(u + 0.13, v + 0.31, 4, 3, 73, 3, 0.55));
      const frost = smoothstep(0.58, 0.84, detail * 0.6 + plate * 0.5) * 0.6;
      r = lerp(r, 126, lichen * 0.28);
      g = lerp(g, 139, lichen * 0.28);
      b = lerp(b, 132, lichen * 0.28);
      r = lerp(r, 186, frost * 0.5);
      g = lerp(g, 199, frost * 0.5);
      b = lerp(b, 214, frost * 0.5);
      // cool ambient tint in the deep cracks
      const cool = (1 - h) * 0.22;
      r = lerp(r, 26, cool);
      g = lerp(g, 38, cool);
      b = lerp(b, 58, cool);
      const micro = (fine - 0.5) * 18;
      const p = i * 4;
      img.data[p] = clamp(r + micro, 0, 255);
      img.data[p + 1] = clamp(g + micro, 0, 255);
      img.data[p + 2] = clamp(b + micro, 0, 255);
      img.data[p + 3] = 255;

      const rough = clamp(0.84 + (1 - h) * 0.14 - fine * 0.06, 0.6, 1) * 255;
      roughImg.data[p] = rough;
      roughImg.data[p + 1] = rough;
      roughImg.data[p + 2] = rough;
      roughImg.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);
  const normalCanvas = heightToNormalCanvas(height, W, H, 3.4, true);

  return {
    map: toTexture(c, { srgb: true }),
    normalMap: toTexture(normalCanvas, { srgb: false }),
    roughnessMap: toTexture(roughC, { srgb: false }),
  };
}

/* ------------------------------ WOOD ------------------------------ */

export function createWoodMaps() {
  const W = 1024;
  const H = 512;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  const height = new Float32Array(W * H);
  const roughC = makeCanvas(W, H);
  const roughCtx = roughC.getContext('2d');
  const roughImg = roughCtx.createImageData(W, H);

  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const i = y * W + x;
      const warp = tileFbm(u, v, 2, 3, 311, 3, 0.55) - 0.5;
      const swirl = 0.45 * Math.sin(u * Math.PI * 2 * 2 + v * 4.0) + 0.25 * Math.sin(u * Math.PI * 2 * 5 + 1.1);
      const ring = 0.5 + 0.5 * Math.sin((v * 11 + warp * 2.8 + swirl * 0.42) * Math.PI * 2);
      const fine = tileFbm(u, v, 20, 48, 917, 3, 0.5);
      const pores = smoothstep(0.64, 0.8, tileFbm(u, v, 46, 90, 55, 2, 0.5));
      const h = clamp(ring * 0.42 + fine * 0.38 + warp * 0.9 + 0.2, 0, 1);
      height[i] = h;

      let r = lerp(26, 98, Math.pow(ring, 1.3));
      let g = lerp(17, 66, Math.pow(ring, 1.3));
      let b = lerp(15, 43, Math.pow(ring, 1.3));
      // warm highlights in the grain
      const glow = smoothstep(0.55, 0.95, ring) * 0.35;
      r = lerp(r, 150, glow);
      g = lerp(g, 105, glow);
      b = lerp(b, 64, glow);
      r = lerp(r, 17, pores * 0.65);
      g = lerp(g, 12, pores * 0.65);
      b = lerp(b, 11, pores * 0.65);
      const m = (fine - 0.5) * 20;
      const p = i * 4;
      img.data[p] = clamp(r + m, 0, 255);
      img.data[p + 1] = clamp(g + m, 0, 255);
      img.data[p + 2] = clamp(b + m, 0, 255);
      img.data[p + 3] = 255;

      const rough = clamp(0.36 + (1 - ring) * 0.28 + pores * 0.2 + fine * 0.08, 0.25, 0.85) * 255;
      roughImg.data[p] = rough;
      roughImg.data[p + 1] = rough;
      roughImg.data[p + 2] = rough;
      roughImg.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);
  const normalCanvas = heightToNormalCanvas(height, W, H, 2.4, true);
  return {
    map: toTexture(c, { srgb: true }),
    normalMap: toTexture(normalCanvas, { srgb: false }),
    roughnessMap: toTexture(roughC, { srgb: false }),
  };
}

/* ------------------------------ SNOW ------------------------------ */

export function createSnowMaps() {
  const W = 512;
  const H = 512;
  const height = new Float32Array(W * H);
  const roughC = makeCanvas(W, H);
  const roughCtx = roughC.getContext('2d');
  const roughImg = roughCtx.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const i = y * W + x;
      const drifts = tileFbm(u, v, 6, 6, 140, 5, 0.52);
      const crystals = tileFbm(u, v, 34, 34, 77, 3, 0.5);
      const grains = tileFbm(u, v, 96, 96, 9, 2, 0.5);
      height[i] = clamp(drifts * 0.55 + crystals * 0.33 + grains * 0.12, 0, 1);
      const rough = clamp(0.68 + crystals * 0.24 + grains * 0.1, 0.55, 1) * 255;
      const p = i * 4;
      roughImg.data[p] = rough;
      roughImg.data[p + 1] = rough;
      roughImg.data[p + 2] = rough;
      roughImg.data[p + 3] = 255;
    }
  }
  roughCtx.putImageData(roughImg, 0, 0);
  return {
    normalMap: toTexture(heightToNormalCanvas(height, W, H, 2.3, true), { srgb: false }),
    roughnessMap: toTexture(roughC, { srgb: false }),
  };
}

/* ------------------------------ STONE ------------------------------ */

export function createStoneMaps() {
  const W = 512;
  const H = 512;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  const height = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const i = y * W + x;
      const a = tileFbm(u, v, 4, 4, 61, 4, 0.55);
      const b = tileFbm(u, v, 16, 16, 29, 3, 0.5);
      const crack = 1 - Math.abs(a * 2 - 1);
      const h = clamp(Math.pow(crack, 0.8) * 0.65 + b * 0.35, 0, 1);
      height[i] = h;
      const t = smoothstep(0.2, 0.85, h);
      const p = i * 4;
      img.data[p] = lerp(24, 98, t);
      img.data[p + 1] = lerp(30, 108, t);
      img.data[p + 2] = lerp(43, 124, t);
      img.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return {
    map: toTexture(c, { srgb: true }),
    normalMap: toTexture(heightToNormalCanvas(height, W, H, 3.2, true), { srgb: false }),
  };
}

/* --------------------------- CHARACTER FABRIC --------------------------- */

export function createWoolMaps() {
  const W = 256;
  const H = 256;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  const height = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const v = y / H;
      const i = y * W + x;
      const weave = 0.5 + 0.22 * Math.sin((u + v) * Math.PI * 2 * 32) + 0.22 * Math.sin((u - v) * Math.PI * 2 * 32);
      const fuzz = tileFbm(u, v, 26, 26, 33, 3, 0.5);
      const h = clamp(weave * 0.55 + fuzz * 0.45, 0, 1);
      height[i] = h;
      const l = clamp(188 + (h - 0.5) * 55 + (fuzz - 0.5) * 26, 150, 240);
      const p = i * 4;
      img.data[p] = l;
      img.data[p + 1] = l * 0.985;
      img.data[p + 2] = l * 0.97;
      img.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return {
    map: toTexture(c, { srgb: true }),
    normalMap: toTexture(heightToNormalCanvas(height, W, H, 1.7, true), { srgb: false }),
  };
}

function drawSnowflake(ctx, cx, cy, r, stroke, lineWidth = 2) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  for (let k = 0; k < 6; k++) {
    ctx.save();
    ctx.rotate((k * Math.PI) / 3);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -r);
    ctx.moveTo(0, -r * 0.52);
    ctx.lineTo(-r * 0.24, -r * 0.76);
    ctx.moveTo(0, -r * 0.52);
    ctx.lineTo(r * 0.24, -r * 0.76);
    ctx.moveTo(0, -r * 0.78);
    ctx.lineTo(-r * 0.16, -r * 0.94);
    ctx.moveTo(0, -r * 0.78);
    ctx.lineTo(r * 0.16, -r * 0.94);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

export function createHatMaps() {
  const W = 512;
  const H = 512;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');

  // deep dusty-teal knit base
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#1c3944');
  bg.addColorStop(1, '#274d5b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // vertical knit ribs
  for (let x = 0; x < W; x += 6) {
    const g = ctx.createLinearGradient(x, 0, x + 6, 0);
    g.addColorStop(0, 'rgba(255,255,255,0.055)');
    g.addColorStop(0.45, 'rgba(0,0,0,0.12)');
    g.addColorStop(1, 'rgba(255,255,255,0.03)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 6, H);
  }

  const band = (centerY, halfH, main, accent, ink) => {
    ctx.fillStyle = main;
    ctx.fillRect(0, centerY - halfH, W, halfH * 2);
    ctx.fillStyle = ink;
    ctx.fillRect(0, centerY - halfH, W, 2.5);
    ctx.fillRect(0, centerY + halfH - 2.5, W, 2.5);
    ctx.fillStyle = accent;
    ctx.fillRect(0, centerY - halfH + 12, W, 3);
    ctx.fillRect(0, centerY + halfH - 15, W, 3);
    // repeating knit diamonds + tiny snowflakes
    for (let x = 0; x <= W; x += 64) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      const cy = centerY;
      const w = 22;
      const h = halfH - 24;
      ctx.moveTo(x - w, cy);
      ctx.lineTo(x, cy - h);
      ctx.lineTo(x + w, cy);
      ctx.lineTo(x, cy + h);
      ctx.closePath();
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(x, cy, 4.5, 0, Math.PI * 2);
      ctx.fill();
      // little stitched crosses
      ctx.fillStyle = ink;
      for (const dx of [32]) {
        ctx.fillRect(x + dx - 2, cy - 9, 4, 18);
        ctx.fillRect(x + dx - 9, cy - 2, 18, 4);
      }
    }
  };

  band(150, 44, '#e7dbc6', '#cfa15d', '#22434e');
  band(360, 38, '#e7dbc6', '#cfa15d', '#22434e');

  // fine wool fuzz
  const img = ctx.getImageData(0, 0, W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      const n = tileFbm(x / W, y / H, 30, 30, 12, 2, 0.5) - 0.5;
      img.data[p] = clamp(img.data[p] + n * 22, 0, 255);
      img.data[p + 1] = clamp(img.data[p + 1] + n * 22, 0, 255);
      img.data[p + 2] = clamp(img.data[p + 2] + n * 22, 0, 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const height = lumaHeightFromCanvas(c, 1.6);
  return {
    map: toTexture(c, { srgb: true }),
    normalMap: toTexture(heightToNormalCanvas(height, W, H, 1.5, true), { srgb: false }),
  };
}

export function createScarfMaps() {
  const W = 512;
  const H = 128;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#e9deca');
  bg.addColorStop(1, '#d9cbb2');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const palette = ['#c99a54', '#e9deca', '#274955', '#e9deca', '#8f453d', '#e9deca'];
  let x = 0;
  const widths = [48, 26, 34, 26, 44, 26];
  for (let rep = 0; rep < 4; rep++) {
    for (let i = 0; i < palette.length; i++) {
      ctx.fillStyle = palette[i];
      ctx.fillRect(x, 0, widths[i], H);
      x += widths[i];
    }
  }
  // fine ribbing
  for (let xx = 0; xx < W; xx += 5) {
    ctx.fillStyle = 'rgba(0,0,0,0.07)';
    ctx.fillRect(xx, 0, 2, H);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(xx + 2, 0, 2, H);
  }
  // thin stitched border
  ctx.fillStyle = '#b98b4c';
  ctx.fillRect(0, 7, W, 3);
  ctx.fillRect(0, H - 10, W, 3);

  const height = lumaHeightFromCanvas(c, 2.0);
  return {
    map: toTexture(c, { srgb: true }),
    normalMap: toTexture(heightToNormalCanvas(height, W, H, 1.5, true), { srgb: false }),
  };
}

export function createGrainMaps(seed = 5, fx = 24, fy = 24, rough = 0.85, contrast = 1.9) {
  const W = 256;
  const H = 256;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  const height = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const v = y / H;
      const i = y * W + x;
      const a = tileFbm(u, v, fx, fy, seed, 4, 0.55);
      const b = tileFbm(u, v, fx * 3, fy * 3, seed + 17, 2, 0.5);
      const h = clamp(a * 0.72 + b * 0.28, 0, 1);
      height[i] = h;
      const l = clamp((0.63 + (h - 0.5) * contrast) * 255, 90, 245);
      const p = i * 4;
      img.data[p] = l;
      img.data[p + 1] = l;
      img.data[p + 2] = l;
      img.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return {
    map: toTexture(c, { srgb: true }),
    normalMap: toTexture(heightToNormalCanvas(height, W, H, 2.3, true), { srgb: false }),
    roughness: rough,
  };
}

/* --------------------------- ORNAMENT PATTERNS --------------------------- */

export function createOrnamentTexture(style) {
  const W = 512;
  const H = 256;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const band = (y, h, fill, accent) => {
    ctx.fillStyle = fill;
    ctx.fillRect(0, y, W, h);
    ctx.fillStyle = accent;
    ctx.fillRect(0, y, W, 2.5);
    ctx.fillRect(0, y + h - 2.5, W, 2.5);
  };
  const dots = (y, step, r, fill, offset = 0) => {
    ctx.fillStyle = fill;
    for (let x = offset; x <= W + step; x += step) {
      ctx.beginPath();
      ctx.arc((x % (W + step)) - (offset ? 0 : 0), y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  if (style === 'frost') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#f1e9db');
    g.addColorStop(0.5, '#e4dac9');
    g.addColorStop(1, '#d2c4b0');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    band(14, 16, '#caa15e', '#f6e8c9');
    band(H - 30, 16, '#caa15e', '#f6e8c9');
    // gold snowflake medallions
    for (const cx of [86, 256, 426]) {
      ctx.fillStyle = 'rgba(176,131,67,0.22)';
      ctx.beginPath();
      ctx.arc(cx, 128, 58, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#b88a48';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, 128, 58, 0, Math.PI * 2);
      ctx.stroke();
      drawSnowflake(ctx, cx, 128, 40, '#a9793c', 3.2);
      drawSnowflake(ctx, cx, 128, 24, '#c99e5b', 1.8);
    }
    for (let x = 0; x <= W; x += 32) {
      ctx.fillStyle = '#c39a59';
      ctx.beginPath();
      ctx.arc(x, 58, 3.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x + 16, 198, 3.3, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let x = 0; x <= W; x += 86) {
      drawSnowflake(ctx, x + 43, 68, 15, '#f7eedf', 2.0);
    }
  } else if (style === 'azure') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#1a3a61');
    g.addColorStop(0.5, '#102a49');
    g.addColorStop(1, '#091a31');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    band(10, 9, '#c7a15f', '#f0dcb4');
    band(H - 19, 9, '#c7a15f', '#f0dcb4');
    // constellations
    const rng = makeRNG(71);
    ctx.strokeStyle = 'rgba(214,178,110,0.55)';
    ctx.lineWidth = 1.4;
    for (let s = 0; s < 6; s++) {
      let px = 20 + rng() * (W - 40);
      let py = 45 + rng() * (H - 90);
      ctx.beginPath();
      ctx.moveTo(px, py);
      for (let k = 0; k < 3; k++) {
        const nx = clamp(px + (rng() - 0.5) * 90, 14, W - 14);
        const ny = clamp(py + (rng() - 0.5) * 60, 34, H - 34);
        ctx.lineTo(nx, ny);
        px = nx;
        py = ny;
      }
      ctx.stroke();
    }
    for (let i = 0; i < 90; i++) {
      const x = rng() * W;
      const y = 26 + rng() * (H - 52);
      ctx.fillStyle = rng() > 0.3 ? '#e8cf9a' : '#cfe3ff';
      ctx.beginPath();
      ctx.arc(x, y, 1.2 + rng() * 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const cx of [128, 384]) {
      drawSnowflake(ctx, cx, 128, 46, 'rgba(219,184,116,0.9)', 3.4);
      drawSnowflake(ctx, cx, 128, 26, 'rgba(236,216,172,0.85)', 1.8);
    }
  } else if (style === 'emerald') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#1a4e42');
    g.addColorStop(0.5, '#103a31');
    g.addColorStop(1, '#09241f');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    band(8, 10, '#c9a462', '#efd9af');
    band(H - 18, 10, '#c9a462', '#efd9af');
    ctx.strokeStyle = 'rgba(218,182,116,0.75)';
    ctx.lineWidth = 2.2;
    for (let x = -H; x < W + H; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 22);
      ctx.lineTo(x + H - 40, H - 22);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x + H - 40, 22);
      ctx.lineTo(x, H - 22);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(218,182,116,0.85)';
    for (let y = 44; y <= H - 44; y += 34) {
      for (let x = ((y / 34) % 2) * 24; x <= W; x += 48) {
        ctx.beginPath();
        ctx.arc(x, y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // centre medallion
    ctx.fillStyle = 'rgba(9,34,29,0.72)';
    ctx.beginPath();
    ctx.ellipse(256, 128, 86, 48, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#d3ad6a';
    ctx.lineWidth = 3;
    ctx.stroke();
    drawSnowflake(ctx, 256, 128, 36, '#e5c58a', 2.6);
  } else {
    // ruby velvet-lacquer
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#832435');
    g.addColorStop(0.5, '#5e1422');
    g.addColorStop(1, '#360913');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    band(10, 9, '#c9a05b', '#f3dfb8');
    band(H - 19, 9, '#c9a05b', '#f3dfb8');
    ctx.strokeStyle = 'rgba(43,10,19,0.55)';
    ctx.lineWidth = 5;
    for (let cx = -40; cx < W + 60; cx += 96) {
      for (let cy = 36; cy < H; cy += 72) {
        ctx.beginPath();
        ctx.arc(cx, cy, 34, 0.2, Math.PI - 0.2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx + 48, cy + 36, 34, Math.PI + 0.2, Math.PI * 2 - 0.2);
        ctx.stroke();
      }
    }
    const rng = makeRNG(404);
    for (let i = 0; i < 70; i++) {
      ctx.fillStyle = rng() > 0.25 ? 'rgba(238,206,150,0.9)' : 'rgba(252,239,214,0.9)';
      const x = rng() * W;
      const y = 32 + rng() * (H - 64);
      const r = 1 + rng() * 2.2;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const cx of [96, 256, 416]) {
      drawSnowflake(ctx, cx, 126, 21, 'rgba(241,217,171,0.95)', 2.2);
    }
  }
  return toTexture(c, { srgb: true });
}

/* ------------------------------ SPRITES ------------------------------ */

export function createGlowTexture(size = 128) {
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(255,255,255,0.92)');
  g.addColorStop(0.42, 'rgba(255,255,255,0.38)');
  g.addColorStop(0.72, 'rgba(255,255,255,0.09)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export function createFlareTexture(size = 256) {
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size * 0.28);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.3, 'rgba(255,240,214,0.5)');
  g.addColorStop(1, 'rgba(255,220,170,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const ray = (angle, length, thickness, alpha) => {
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.rotate(angle);
    const lg = ctx.createLinearGradient(0, 0, length, 0);
    lg.addColorStop(0, `rgba(255,246,225,${alpha})`);
    lg.addColorStop(0.35, `rgba(255,235,200,${alpha * 0.35})`);
    lg.addColorStop(1, 'rgba(255,230,190,0)');
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.moveTo(0, -thickness);
    ctx.lineTo(length, 0);
    ctx.lineTo(0, thickness);
    ctx.closePath();
    ctx.fill();
    ctx.rotate(Math.PI);
    ctx.beginPath();
    ctx.moveTo(0, -thickness);
    ctx.lineTo(length, 0);
    ctx.lineTo(0, thickness);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  ray(0, size * 0.5, size * 0.022, 0.85);
  ray(Math.PI / 2, size * 0.5, size * 0.022, 0.85);
  ray(Math.PI / 4, size * 0.32, size * 0.012, 0.45);
  ray(-Math.PI / 4, size * 0.32, size * 0.012, 0.45);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export function createFootprintTexture() {
  const S = 128;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const ellipseGlow = (x, y, rx, ry, inner, outer) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(rx / 20, ry / 20);
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 24);
    g.addColorStop(0, inner);
    g.addColorStop(0.62, inner);
    g.addColorStop(1, outer);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  ellipseGlow(64, 47, 24, 34, 'rgba(8,17,35,0.92)', 'rgba(8,17,35,0)');
  ellipseGlow(64, 102, 19, 17, 'rgba(8,17,35,0.88)', 'rgba(8,17,35,0)');
  // tiny rim light — pressed edge of snow catches the night
  ctx.strokeStyle = 'rgba(190,214,245,0.32)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(64, 47, 23, 33, 0, Math.PI * 1.05, Math.PI * 1.72);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(64, 102, 18, 16, 0, Math.PI * 1.05, Math.PI * 1.72);
  ctx.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export function createPlaqueTexture() {
  const W = 512;
  const H = 148;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#2e241c');
  g.addColorStop(0.5, '#1d1611');
  g.addColorStop(1, '#100c09');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const edge = ctx.createLinearGradient(0, 0, W, H);
  edge.addColorStop(0, '#e2bd7d');
  edge.addColorStop(0.5, '#8f6c3c');
  edge.addColorStop(1, '#d7ae6d');
  ctx.strokeStyle = edge;
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, W - 20, H - 20);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(19, 19, W - 38, H - 38);
  ctx.fillStyle = '#e7c58b';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 44px Georgia, "Times New Roman", serif';
  ctx.fillText('CHRISTMAS TREE', W / 2, 64);
  ctx.font = '400 17px Georgia, "Times New Roman", serif';
  ctx.fillStyle = 'rgba(231,197,139,0.75)';
  // letter-spaced small caps
  const words = 'A  W I N T E R  T A L E  I N  G L A S S';
  ctx.fillText(words, W / 2, 112);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export function createOrnamentPatterns() {
  return {
    frost: createOrnamentTexture('frost'),
    azure: createOrnamentTexture('azure'),
    emerald: createOrnamentTexture('emerald'),
    ruby: createOrnamentTexture('ruby'),
  };
}

/* --------------------------- DEEP SKY --------------------------- */

/** A hand-painted spiral galaxy for the far heavens. */
export function createGalaxyTexture(size = 768) {
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;
  const rng = makeRNG(4812);
  const R = size * 0.5;
  ctx.clearRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';

  const softDot = (x, y, r, rgb, alpha) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`);
    g.addColorStop(0.35, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha * 0.55})`);
    g.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  };

  // diffuse halo
  let halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.95);
  halo.addColorStop(0, 'rgba(255,236,205,0.5)');
  halo.addColorStop(0.12, 'rgba(205,190,255,0.24)');
  halo.addColorStop(0.35, 'rgba(95,118,205,0.11)');
  halo.addColorStop(0.68, 'rgba(48,66,140,0.04)');
  halo.addColorStop(1, 'rgba(10,20,60,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(0.66);
  ctx.scale(1, 0.56);

  // warm central bulge
  let bulge = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 0.22);
  bulge.addColorStop(0, 'rgba(255,244,224,0.95)');
  bulge.addColorStop(0.2, 'rgba(255,214,170,0.5)');
  bulge.addColorStop(0.55, 'rgba(200,166,150,0.15)');
  bulge.addColorStop(1, 'rgba(120,110,160,0)');
  ctx.fillStyle = bulge;
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.22, 0, TAU);
  ctx.fill();

  // star-forming knots and arm stars
  const armStars = 2400;
  for (let arm = 0; arm < 2; arm++) {
    for (let i = 0; i < armStars / 2; i++) {
      const u = Math.pow(rng(), 0.82);
      const radius = R * (0.035 + u * 0.43) + (rng() - 0.5) * R * 0.025 * (0.4 + u);
      const theta = arm * Math.PI + u * 4.15 * Math.PI + (rng() - 0.5) * (0.55 + u * 0.95) + Math.sin(u * 9.0 + arm) * 0.08;
      const x = Math.cos(theta) * radius;
      const y = Math.sin(theta) * radius;
      let rgb;
      if (u < 0.22) rgb = [255, 226, 188];
      else if (u < 0.58) rgb = [212, 212, 255];
      else rgb = [132, 158, 255];
      const alpha = (0.16 + Math.pow(rng(), 1.7) * 0.62) * (1.0 - u * 0.35);
      const r = 0.6 + Math.pow(rng(), 2.0) * 2.0;
      softDot(x, y, r, rgb, alpha);
      if (rng() < 0.012) softDot(x, y, r * 3.0, [255, 225, 205], 0.24);
    }
  }
  // pink/blue star nurseries along the arms
  for (let i = 0; i < 48; i++) {
    const arm = i % 2;
    const u = 0.18 + rng() * 0.74;
    const radius = R * (0.035 + u * 0.43);
    const theta = arm * Math.PI + u * 4.15 * Math.PI + (rng() - 0.5) * 0.5;
    const x = Math.cos(theta) * radius;
    const y = Math.sin(theta) * radius;
    const pink = rng() > 0.42;
    softDot(x, y, 3.2 + rng() * 4.5, pink ? [255, 160, 205] : [160, 205, 255], 0.15 + rng() * 0.16);
  }
  // the bulge glitter
  for (let i = 0; i < 420; i++) {
    const a = rng() * TAU;
    const rr = Math.pow(rng(), 1.9) * R * 0.14;
    softDot(Math.cos(a) * rr, Math.sin(a) * rr, 0.7 + rng() * 1.3, [255, 231, 197], 0.2 + rng() * 0.4);
  }

  // dust lanes — erase a little light along the inner spiral
  ctx.globalCompositeOperation = 'destination-out';
  for (let arm = 0; arm < 2; arm++) {
    ctx.save();
    ctx.rotate(arm * Math.PI + 0.35);
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineCap = 'round';
    for (let lane = 0; lane < 2; lane++) {
      ctx.lineWidth = R * (0.012 + lane * 0.014);
      ctx.beginPath();
      const steps = 70;
      for (let s = 0; s <= steps; s++) {
        const u = 0.12 + (s / steps) * 0.66;
        const rad = R * (0.035 + u * 0.43) + (lane ? 6 : -5);
        const th = u * 4.15 * Math.PI + (lane ? 0.22 : -0.1);
        const px = Math.cos(th) * rad;
        const py = Math.sin(th) * rad;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();

  // a handful of crisp foreground stars sitting in front of the galaxy
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 36; i++) {
    const a = rng() * TAU;
    const rr = Math.sqrt(rng()) * R * 0.36;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr * 0.62;
    softDot(x, y, 1.3 + rng() * 1.4, [245, 245, 255], 0.6 + rng() * 0.35);
  }
  ctx.globalCompositeOperation = 'source-over';

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/* ------------------ ANTIQUE / HANDMADE ORNAMENT MAPS ------------------ */

/** Mottled mercury-glass: an old mirror with clouded silvering. */
export function createMercuryTexture() {
  const W = 512;
  const H = 256;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const i = y * W + x;
      const mott = tileFbm(u, v, 5, 3, 311, 4, 0.55);
      const fine = tileFbm(u, v, 18, 9, 522, 3, 0.5);
      const patina = smoothstep(0.55, 0.78, tileFbm(u, v, 9, 5, 133, 3, 0.52));
      const band = smoothstep(0.07, 0.0, Math.abs(v - 0.1)) + smoothstep(0.07, 0.0, Math.abs(v - 0.9));
      let r = lerp(84, 184, mott);
      let g = lerp(71, 160, mott);
      let b = lerp(55, 127, mott);
      r = lerp(r, 84, patina * 0.55);
      g = lerp(g, 96, patina * 0.55);
      b = lerp(b, 108, patina * 0.55);
      r += (fine - 0.5) * 26 + band * 46;
      g += (fine - 0.5) * 22 + band * 38;
      b += (fine - 0.5) * 18 + band * 24;
      const p = i * 4;
      img.data[p] = clamp(r, 0, 255);
      img.data[p + 1] = clamp(g, 0, 255);
      img.data[p + 2] = clamp(b, 0, 255);
      img.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // fine hand-drawn crackle
  ctx.strokeStyle = 'rgba(216,195,157,0.18)';
  ctx.lineWidth = 1;
  const rng = makeRNG(912);
  for (let k = 0; k < 26; k++) {
    let x = rng() * W;
    let y = rng() * H;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < 5; s++) {
      x += (rng() - 0.5) * 70;
      y += (rng() - 0.5) * 34;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  return toTexture(c, { srgb: true });
}

/**
 * PBR companions for an ornament pattern: map + a subtle relief normal map
 * and an imperfect roughness map, so the baubles stop looking like plastic.
 */
export function createOrnamentMaps(style) {
  const map = style === 'mercury' ? createMercuryTexture() : createOrnamentTexture(style);
  const canvas = map.image;
  const W = canvas.width;
  const H = canvas.height;
  const luma = lumaHeightFromCanvas(canvas, 1.8);
  const height = new Float32Array(W * H);
  const roughC = makeCanvas(W, H);
  const rctx = roughC.getContext('2d');
  const rimg = rctx.createImageData(W, H);
  const cfg = {
    mercury: { relief: 0.38, noise: 0.62, roughBase: 0.24, roughVar: 0.24, seed: 71 },
    ruby: { relief: 0.55, noise: 0.45, roughBase: 0.78, roughVar: 0.2, seed: 82 },
    frost: { relief: 0.7, noise: 0.3, roughBase: 0.44, roughVar: 0.18, seed: 93 },
    azure: { relief: 0.35, noise: 0.65, roughBase: 0.16, roughVar: 0.16, seed: 104 },
    emerald: { relief: 0.42, noise: 0.58, roughBase: 0.2, roughVar: 0.22, seed: 115 },
    ruby_plain: { relief: 0.3, noise: 0.7, roughBase: 0.26, roughVar: 0.22, seed: 126 },
  }[style] || { relief: 0.4, noise: 0.6, roughBase: 0.4, roughVar: 0.2, seed: 7 };
  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const i = y * W + x;
      const micro = tileFbm(u, v, 44, 22, cfg.seed, 3, 0.5);
      height[i] = clamp(luma[i] * cfg.relief + micro * cfg.noise, 0, 1);
      const r = clamp(cfg.roughBase + (0.5 - luma[i]) * cfg.roughVar + (micro - 0.5) * cfg.roughVar * 0.9, 0.05, 0.98) * 255;
      const p = i * 4;
      rimg.data[p] = r;
      rimg.data[p + 1] = r;
      rimg.data[p + 2] = r;
      rimg.data[p + 3] = 255;
    }
  }
  rctx.putImageData(rimg, 0, 0);
  const normalMap = toTexture(heightToNormalCanvas(height, W, H, 2.1, true), { srgb: false });
  const roughnessMap = toTexture(roughC, { srgb: false });
  return { map, normalMap, roughnessMap };
}
