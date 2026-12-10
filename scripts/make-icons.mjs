// アイコン生成（外部ライブラリなし）。単色の背景に白い吹き出し風の図形を描いたPNGを出力する。
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '../web/icons');
mkdirSync(out, { recursive: true });

function crc32(buf) { let c, crc = ~0; for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return ~crc >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }

function icon(size) {
  const bg = [0x2f, 0x4f, 0x9f], fg = [255, 255, 255];
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const cx = size / 2, cy = size * 0.46, r = size * 0.27;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const inCircle = (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
      // 吹き出しのしっぽ（三角形）
      const ty = (y - (cy + r * 0.6)) / (size * 0.17), tx = Math.abs(x - (cx - r * 0.45)) / (size * 0.13);
      const tail = ty >= 0 && ty <= 1 && tx <= 1 - ty;
      const c = inCircle || tail ? fg : bg;
      raw.set(c, y * (size * 3 + 1) + 1 + x * 3);
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
for (const s of [180, 192, 512]) writeFileSync(path.join(out, `icon-${s}.png`), icon(s));
console.log('icons written');
