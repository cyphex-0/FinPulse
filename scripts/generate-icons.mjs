import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const CRC_TABLE = new Uint32Array(256).map((_, index) => {
  let c = index;
  for (let bit = 0; bit < 8; bit += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([len, typeBytes, data, crc]);
}

function distanceToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function renderFinPulseIcon(size, safeMarginRatio) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const scale = size * (1 - safeMarginRatio * 2);
  const offset = size * safeMarginRatio;
  const mapPoint = (nx, ny) => [offset + (nx / 128) * scale, offset + (ny / 128) * scale];

  const points = [
    [28, 74],
    [46, 74],
    [56, 48],
    [70, 88],
    [82, 62],
    [100, 62],
  ].map(([x, y]) => mapPoint(x, y));

  const halfStroke = (scale / 128) * 5.2;
  const bg = [15, 23, 42, 255]; // #0f172a
  const fg = [52, 211, 153, 255]; // #34d399

  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter type None
    for (let x = 0; x < size; x += 1) {
      let minDist = Infinity;
      for (let i = 0; i < points.length - 1; i += 1) {
        const [x1, y1] = points[i];
        const [x2, y2] = points[i + 1];
        const dist = distanceToSegment(x + 0.5, y + 0.5, x1, y1, x2, y2);
        if (dist < minDist) minDist = dist;
      }

      const alpha = Math.max(0, Math.min(1, halfStroke + 0.75 - minDist));
      const pxStart = rowStart + 1 + x * 4;
      raw[pxStart] = Math.round(bg[0] * (1 - alpha) + fg[0] * alpha);
      raw[pxStart + 1] = Math.round(bg[1] * (1 - alpha) + fg[1] * alpha);
      raw[pxStart + 2] = Math.round(bg[2] * (1 - alpha) + fg[2] * alpha);
      raw[pxStart + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const icons = [
  { path: 'public/icons/pwa-192x192.png', size: 192, margin: 0 },
  { path: 'public/icons/pwa-512x512.png', size: 512, margin: 0 },
  { path: 'public/icons/pwa-maskable-512x512.png', size: 512, margin: 0.14 },
  { path: 'public/icons/apple-touch-icon.png', size: 180, margin: 0.04 },
];

for (const icon of icons) {
  const fullPath = resolve(process.cwd(), icon.path);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, renderFinPulseIcon(icon.size, icon.margin));
}

console.log(`Generated ${icons.length} PWA PNG icons.`);
