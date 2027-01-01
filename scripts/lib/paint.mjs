// A small canvas without a browser: just what the pictures need.

/** @import { Picture } from "./pictures.mjs" */

/** @implements {Picture} */
export class Paint {
  fillStyle = "#000000";

  /** @param {number} width @param {number} height */
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.pixels = new Uint8Array(width * height * 4);
  }

  /** @param {number} x @param {number} y @param {number} w @param {number} h */
  fillRect(x, y, w, h) {
    const color = [1, 3, 5].map((i) => parseInt(this.fillStyle.slice(i, i + 2), 16));
    for (let v = Math.max(0, y); v < Math.min(this.height, y + h); v++) for (let u = Math.max(0, x); u < Math.min(this.width, x + w); u++) this.pixels.set([...color, 255], (v * this.width + u) * 4);
  }

  /** Draws a picture at another size, on top of what is there. @param {Picture} picture @param {number} x @param {number} y @param {number} w @param {number} h */
  draw(picture, x, y, w, h) {
    const made = resize(picture, [0, 0, picture.width, picture.height], w, h);
    for (let v = 0; v < h; v++) {
      for (let u = 0; u < w; u++) {
        const from = (v * w + u) * 4, to = ((y + v) * this.width + x + u) * 4, alpha = made.pixels[from + 3] / 255;
        for (let k = 0; k < 3; k++) this.pixels[to + k] = Math.round(this.pixels[to + k] * (1 - alpha) + made.pixels[from + k] * alpha);
        this.pixels[to + 3] = Math.max(this.pixels[to + 3], made.pixels[from + 3]);
      }
    }
  }
}

/** Part of a picture at another size. Smaller is smoothed, larger keeps its pixels. @param {Picture} picture @param {number[]} part left, top, width, height @param {number} w @param {number} h @returns {Picture} */
export function resize({ width, height, pixels }, [left, top, wide, tall], w, h) {
  const out = new Uint8Array(w * h * 4);
  const range = (/** @type {number} */ n, /** @type {number} */ start, /** @type {number} */ size, /** @type {number} */ count) => {
    const from = Math.floor(start + (n * size) / count + 1e-6);
    return [from, Math.max(from + 1, Math.floor(start + ((n + 1) * size) / count + 1e-6))];
  };
  for (let y = 0; y < h; y++) {
    const [v0, v1] = range(y, top, tall, h);
    for (let x = 0; x < w; x++) {
      const [u0, u1] = range(x, left, wide, w), sum = [0, 0, 0, 0];
      for (let v = v0; v < v1; v++) {
        for (let u = u0; u < u1; u++) {
          if (u < 0 || v < 0 || u >= width || v >= height) continue;
          const at = (v * width + u) * 4, alpha = pixels[at + 3];
          for (let k = 0; k < 3; k++) sum[k] += pixels[at + k] * alpha;
          sum[3] += alpha;
        }
      }
      if (sum[3]) out.set([...sum.slice(0, 3).map((c) => Math.round(c / sum[3])), Math.round(sum[3] / ((v1 - v0) * (u1 - u0)))], (y * w + x) * 4);
    }
  }
  return { width: w, height: h, pixels: out };
}
