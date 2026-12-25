// Original Blind Ten eclipse-chronometer icon artwork (180, 192, 512 PNG).
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function mix(a, b, t) {
  const k = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k)
  ];
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function smooth(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

const BG_DARK = [21, 34, 29];      // #15221d deep pine-obsidian
const BG_EDGE = [13, 18, 16];      // #0d1210 darkroom vignette
const RING_LIGHT = [245, 243, 236];// #f5f3ec warm cream
const ECLIPSE = [10, 13, 12];      // #0a0d0c blind half-face
const ACCENT = [214, 173, 94];     // #d6ad5e subtle brass needle/pip
const SAGE = [62, 107, 87];        // #3e6b57 muted sage arc

mkdirSync('icons', { recursive: true });

for (const n of [180, 192, 512]) {
  const buf = Buffer.alloc((n * 3 + 1) * n);
  const cx = n / 2;
  const cy = n * 0.46;
  const outerR = n * 0.305;
  const innerR = n * 0.258;
  const aa = Math.max(1.2, n * 0.004);

  // 4 tempo pips along bottom arc
  const pipY = n * 0.855;
  const pipR = n * 0.021;
  const pipGap = n * 0.088;
  const pipXs = [cx - pipGap * 1.5, cx - pipGap * 0.5, cx + pipGap * 0.5, cx + pipGap * 1.5];

  for (let y = 0; y < n; y++) {
    const rowOff = y * (n * 3 + 1);
    buf[rowOff] = 0;
    for (let x = 0; x < n; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const dx = px - cx;
      const dy = py - cy;
      const r = Math.hypot(dx, dy);

      // Background subtle radial vignette
      const bgT = clamp01(Math.hypot(px - cx, py - n / 2) / (n * 0.72));
      let col = mix(BG_DARK, BG_EDGE, bgT);

      // Dial interior: left half cream-tinted sage, right half eclipsed matte black
      if (r <= innerR + aa) {
        const inside = 1 - smooth(innerR - aa, innerR + aa, r);
        const rightBlend = smooth(-aa * 0.7, aa * 0.7, dx);
        const faceCol = mix([37, 61, 50], ECLIPSE, rightBlend);
        col = mix(col, faceCol, inside);
      }

      // Outer stopwatch bezel ring
      const ringDist = Math.abs(r - (outerR + innerR) / 2);
      const halfThick = (outerR - innerR) / 2;
      if (ringDist <= halfThick + aa) {
        const ringAlpha = 1 - smooth(halfThick - aa, halfThick + aa, ringDist);
        const bezelCol = dx > 0 ? mix(RING_LIGHT, SAGE, 0.35) : RING_LIGHT;
        col = mix(col, bezelCol, ringAlpha);
      }

      // Subtle top crown cap
      const crownW = n * 0.068;
      const crownY = cy - outerR - n * 0.032;
      const cdx = Math.abs(px - cx) - crownW;
      const cdy = Math.abs(py - crownY) - n * 0.022;
      const crownDist = Math.hypot(Math.max(cdx, 0), Math.max(cdy, 0)) + Math.min(Math.max(cdx, cdy), 0);
      if (crownDist <= aa) {
        col = mix(col, RING_LIGHT, 1 - smooth(-aa, aa, crownDist));
      }

      // 12 o'clock brass precision tick / needle
      const needleHalfW = n * 0.015;
      const needleTop = cy - innerR + n * 0.028;
      const needleBot = cy;
      if (py >= needleTop - aa && py <= needleBot + aa && Math.abs(dx) <= needleHalfW + aa) {
        const na = (1 - smooth(needleHalfW - aa, needleHalfW + aa, Math.abs(dx))) *
          smooth(needleTop - aa, needleTop + aa, py) *
          (1 - smooth(needleBot - aa, needleBot + aa, py));
        col = mix(col, ACCENT, na);
      }

      // Center brass pivot dot
      const pivR = n * 0.034;
      if (r <= pivR + aa) {
        col = mix(col, ACCENT, 1 - smooth(pivR - aa, pivR + aa, r));
      }

      // 4 subtle tick marks on 3, 6, 9 o'clock
      const markR = innerR * 0.80;
      for (const [mx, my] of [[0, markR], [-markR, 0], [markR, 0]]) {
        const md = Math.hypot(dx - mx, dy - my);
        if (md <= n * 0.014 + aa) {
          col = mix(col, RING_LIGHT, (1 - smooth(n * 0.014 - aa, n * 0.014 + aa, md)) * 0.65);
        }
      }

      // 4 tempo pips below the dial (4th beat highlighted in brass!)
      for (let i = 0; i < 4; i++) {
        const pd = Math.hypot(px - pipXs[i], py - pipY);
        if (pd <= pipR + aa) {
          const pCol = i === 3 ? ACCENT : mix(RING_LIGHT, SAGE, 0.25);
          col = mix(col, pCol, 1 - smooth(pipR - aa, pipR + aa, pd));
        }
      }

      const off = rowOff + 1 + x * 3;
      buf[off] = col[0];
      buf[off + 1] = col[1];
      buf[off + 2] = col[2];
    }
  }

  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(n), u32(n), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(buf)),
    chunk('IEND', Buffer.alloc(0))
  ]);
  writeFileSync('icons/app-' + n + '.png', png);
}
console.log('Generated icons/app-180.png, app-192.png, app-512.png');
