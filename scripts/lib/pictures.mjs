// Reads the kinds of pictures Minecraft's textures are saved as: PNG and TGA. Runs both in Node and inside the iPhone app.
import { unzlibSync } from "fflate";

/** @typedef {{ width: number, height: number, pixels: Uint8Array }} Picture red, green, blue, alpha for each pixel, from the top left */

/** @param {Uint8Array} bytes @returns {Picture} */
export function decodePicture(bytes) {
  return bytes[0] === 137 && bytes[1] === 80 ? decodePng(bytes) : decodeTga(bytes);
}

/** @param {Uint8Array} bytes @returns {Picture} */
function decodePng(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let width = 0, height = 0, depth = 8, kind = 6, isInterlaced = false;
  let colors = new Uint8Array(), clear = new Uint8Array();
  const parts = [];
  for (let at = 8; at + 8 <= bytes.length;) {
    const size = view.getUint32(at), type = String.fromCharCode(...bytes.subarray(at + 4, at + 8)), data = bytes.subarray(at + 8, at + 8 + size);
    if (type === "IHDR") [width, height, depth, kind, isInterlaced] = [view.getUint32(at + 8), view.getUint32(at + 12), data[8], data[9], data[12] === 1];
    else if (type === "PLTE") colors = data;
    else if (type === "tRNS") clear = data;
    else if (type === "IDAT") parts.push(data);
    at += size + 12;
  }
  const packed = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  parts.reduce((at, p) => (packed.set(p, at), at + p.length), 0);
  const raw = unzlibSync(packed);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[kind] ?? 4;
  const step = Math.max(1, (channels * depth) >> 3), full = depth < 8 ? 255 / ((1 << depth) - 1) : 1;
  const pixels = new Uint8Array(width * height * 4);
  // An interlaced picture is saved as seven smaller ones: where each starts, and the steps between its pixels.
  const passes = isInterlaced ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  let start = 0;
  for (const [left0, top0, stepX, stepY] of passes) {
    const w = Math.ceil((width - left0) / stepX), h = Math.ceil((height - top0) / stepY);
    if (w <= 0 || h <= 0) continue;
    const row = Math.ceil((w * channels * depth) / 8);
    const lines = new Uint8Array(row * h);
    for (let y = 0; y < h; y++) {
      const filter = raw[start++];
      for (let i = 0; i < row; i++) {
        const left = i >= step ? lines[y * row + i - step] : 0, up = y ? lines[(y - 1) * row + i] : 0, corner = y && i >= step ? lines[(y - 1) * row + i - step] : 0;
        let guess = 0;
        if (filter === 1) guess = left;
        else if (filter === 2) guess = up;
        else if (filter === 3) guess = (left + up) >> 1;
        else if (filter === 4) {
          const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
          guess = a <= b && a <= c ? left : b <= c ? up : corner;
        }
        lines[y * row + i] = raw[start++] + guess;
      }
    }
    const sample = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ c) => {
      const n = x * channels + c;
      if (depth === 8) return lines[y * row + n];
      if (depth === 16) return lines[y * row + n * 2];
      return (lines[y * row + ((n * depth) >> 3)] >> (8 - depth - ((n * depth) & 7))) & ((1 << depth) - 1);
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const at = ((top0 + y * stepY) * width + left0 + x * stepX) * 4, v = sample(x, y, 0);
        if (kind === 3) pixels.set([...colors.subarray(v * 3, v * 3 + 3), clear[v] ?? 255], at);
        else if (channels < 3) {
          const isClear = kind === 0 && clear.length > 1 && v === ((clear[0] << 8) | clear[1]);
          pixels.set([v * full, v * full, v * full, channels === 2 ? sample(x, y, 1) : isClear ? 0 : 255], at);
        } else {
          const rgb = [v, sample(x, y, 1), sample(x, y, 2)];
          pixels.set([...rgb, channels === 4 ? sample(x, y, 3) : clear.length === 6 && rgb.every((c, i) => c === clear[i * 2 + 1]) ? 0 : 255], at);
        }
      }
    }
  }
  return { width, height, pixels };
}

/** @param {Uint8Array} bytes @returns {Picture} */
function decodeTga(bytes) {
  const kind = bytes[2], width = bytes[12] | (bytes[13] << 8), height = bytes[14] | (bytes[15] << 8), size = bytes[16] >> 3;
  if (![2, 3, 10, 11].includes(kind) || !width || !height || ![1, 3, 4].includes(size)) throw new Error("not a picture that can be read");
  const isFromTop = (bytes[17] & 32) !== 0;
  const pixels = new Uint8Array(width * height * 4);
  let at = 18 + bytes[0], n = 0;
  const put = (/** @type {number} */ from) => {
    const y = Math.floor(n / width);
    const [b, g, r, a] = size === 1 ? [bytes[from], bytes[from], bytes[from], 255] : [bytes[from], bytes[from + 1], bytes[from + 2], size === 4 ? bytes[from + 3] : 255];
    pixels.set([r, g, b, a], ((isFromTop ? y : height - 1 - y) * width + (n % width)) * 4);
    n++;
  };
  while (n < width * height && at < bytes.length) {
    if (kind < 8) {
      put(at);
      at += size;
      continue;
    }
    const head = bytes[at++], count = (head & 127) + 1;
    for (let i = 0; i < count && n < width * height; i++) {
      put(at);
      if (head < 128) at += size;
    }
    if (head >= 128) at += size;
  }
  return { width, height, pixels };
}
