// Writes PNG pictures. Runs both in Node and inside the iPhone app.
import { strToU8, zlibSync } from "fflate";

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

function chunk(type, data) {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(strToU8(type), 4);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < data.length + 8; i++) crc = CRC[(crc ^ out[i]) & 255] ^ (crc >>> 8);
  view.setUint32(data.length + 8, ~crc >>> 0);
  return out;
}

/** @param {number} width @param {number} height @param {ArrayLike<number>} pixels red, green, blue, alpha for each pixel, from the top left @returns {Uint8Array} */
export function encodePng(width, height, pixels) {
  if (pixels.length !== width * height * 4) throw new Error("the picture has the wrong number of pixels");
  const head = new Uint8Array(13);
  const view = new DataView(head.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  head.set([8, 6], 8); // 8 bits each, with transparency
  const rows = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) for (let i = 0; i < width * 4; i++) rows[y * (width * 4 + 1) + 1 + i] = pixels[y * width * 4 + i];
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk("IHDR", head), chunk("IDAT", zlibSync(rows)), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
