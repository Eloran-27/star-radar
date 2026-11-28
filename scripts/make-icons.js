#!/usr/bin/env node
/**
 * 生成 PWA 图标（纯 Node 实现，无第三方依赖）。
 * 设计：深空底色 + 雷达同心圆 + 上升信号线。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(__dirname, '..', 'web', 'icons');
fs.mkdirSync(OUT, { recursive: true });

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const mix = (a, b, t) => a + (b - a) * t;

function roundedRectSdf(x, y, half, r) {
  const qx = Math.abs(x) - (half - r);
  const qy = Math.abs(y) - (half - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

function segmentDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const t = clamp01((wx * vx + wy * vy) / (vx * vx + vy * vy));
  return { d: Math.hypot(px - (ax + vx * t), py - (ay + vy * t)), t };
}

function starGlow(px, py, cx, cy, r) {
  const d = Math.hypot(px - cx, py - cy);
  const core = clamp01(1 - d / (r * 0.55));
  const spikes =
    Math.max(0, 1 - Math.abs(px - cx) / (r * 1.55)) * Math.max(0, 1 - Math.abs(py - cy) / (r * 0.16)) +
    Math.max(0, 1 - Math.abs(py - cy) / (r * 1.55)) * Math.max(0, 1 - Math.abs(px - cx) / (r * 0.16));
  return clamp01(Math.max(core * core, spikes * 0.85));
}

function render(size, { maskable = false } = {}) {
  const SS = 3;
  const buf = Buffer.alloc(size * size * 4);
  // maskable: 内容缩到安全区（80%）
  const scale = maskable ? 0.78 : 1;
  const half = size / 2;

  const points = [
    [0.305, 0.705],
    [0.455, 0.575],
    [0.555, 0.645],
    [0.735, 0.325]
  ].map(([x, y]) => [(x - 0.5) * size * scale + half, (y - 0.5) * size * scale + half]);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const px = x + (sx + 0.5) / SS;
          const py = y + (sy + 0.5) / SS;
          const nx = (px - half) / size;
          const ny = (py - half) / size;

          // 1. 圆角方形底（maskable / iOS 图标使用全出血方形，由系统裁切）
          const sdf = roundedRectSdf(px - half, py - half, half, maskable ? 0 : size * 0.225);
          const bgMask = clamp01(0.5 - sdf);
          const bgT = clamp01((ny + 0.5) * 0.9 + 0.1);
          let cr = mix(0.035, 0.055, bgT);
          let cg = mix(0.06, 0.09, bgT);
          let cb = mix(0.09, 0.12, bgT);

          // 中心光晕
          const glow = Math.exp(-((nx * nx) * 3.2 + (ny * ny) * 4.8) * 2.4);
          cr += glow * 0.02;
          cg += glow * 0.22;
          cb += glow * 0.17;

          // 2. 雷达同心圆 + 十字线
          const cx = half;
          const cy = half + size * 0.012;
          const dist = Math.hypot(px - cx, py - cy);
          for (const [rad, alpha, width] of [
            [0.43, 0.1, 0.004],
            [0.315, 0.16, 0.004],
            [0.195, 0.24, 0.005]
          ]) {
            const ring = Math.abs(dist - rad * size) / (width * size);
            const aa = clamp01(1 - ring) * clamp01(1 - dist / (size * 0.48));
            const k = aa * alpha * bgMask;
            cr = mix(cr, 0.2, k);
            cg = mix(cg, 0.98, k);
            cb = mix(cb, 0.62, k);
          }
          const crossA = clamp01(1 - Math.abs(ny) / 0.0025) * 0.16 * bgMask;
          const crossB = clamp01(1 - Math.abs(nx) / 0.0025) * 0.16 * bgMask;
          cr += crossA * 0.2 + crossB * 0.2;
          cg += crossA * 0.9 + crossB * 0.9;
          cb += crossA * 0.6 + crossB * 0.6;

          // 3. 上升信号线
          for (let i = 0; i < points.length - 1; i += 1) {
            const [ax, ay] = points[i];
            const [bx, by] = points[i + 1];
            const { d } = segmentDist(px, py, ax, ay, bx, by);
            const line = clamp01(1 - (d - size * 0.028) / (size * 0.012));
            if (line > 0) {
              const t = i / (points.length - 1);
              const alpha = (0.94 - t * 0.18) * line;
              cr = mix(cr, 0.2, alpha);
              cg = mix(cg, 1, alpha);
              cb = mix(cb, 0.68, alpha);
            }
          }

          // 4. 终点星芒
          const [tipX, tipY] = points[points.length - 1];
          const star = starGlow(px, py, tipX, tipY, size * 0.075);
          if (star > 0) {
            cr = mix(cr, 1, star);
            cg = mix(cg, 1, star);
            cb = mix(cb, 0.95, star);
          }

          // 5. 下方两个小信号点
          for (const [dx, dy, rr] of [[-0.30, 0.335, 0.022], [-0.19, 0.335, 0.013]]) {
            const dotD = Math.hypot(nx - dx, ny - dy) / rr;
            const dot = clamp01(1 - dotD) * bgMask;
            cr = mix(cr, 0.2, dot);
            cg = mix(cg, 0.95, dot);
            cb = mix(cb, 0.62, dot);
          }

          r += cr * bgMask;
          g += cg * bgMask;
          b += cb * bgMask;
          a += bgMask;
        }
      }

      const n = SS * SS;
      const alpha = clamp01(a / n);
      const i = (y * size + x) * 4;
      buf[i] = Math.round(clamp01(r / n) * 255);
      buf[i + 1] = Math.round(clamp01(g / n) * 255);
      buf[i + 2] = Math.round(clamp01(b / n) * 255);
      buf[i + 3] = Math.round(alpha * 255);
    }
  }
  return buf;
}

function crc32(buf) {
  let c;
  const table = crc32.table || (crc32.table = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })());
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(buf, size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0;
    buf.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function write(name, size, opts) {
  const png = encodePng(render(size, opts), size);
  fs.writeFileSync(path.join(OUT, name), png);
  console.log(`✓ ${name}  ${(png.length / 1024).toFixed(1)} KB`);
}

write('icon-192.png', 192);
write('icon-512.png', 512);
write('icon-maskable-512.png', 512, { maskable: true });
write('apple-touch-icon.png', 180, { maskable: true });
write('favicon-32.png', 32);
