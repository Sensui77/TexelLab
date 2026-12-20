import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import sharp from 'sharp';

export const sha256 = data => createHash('sha256').update(data).digest('hex');

async function inspectPng(png) {
  const bytes = typeof png === 'string' ? await fs.readFile(png) : png;
  const { data, info } = await sharp(bytes).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { pixels: data, info, sha256Rgba: sha256(data), sha256Png: sha256(bytes) };
}

export async function checkPng(png, { size, palette }) {
  const { pixels, info, sha256Rgba, sha256Png } = await inspectPng(png);
  assert.deepEqual([info.width, info.height, info.channels], [size, size, 4]);
  const actual = new Set();
  for (let i = 0; i < pixels.length; i += 4) {
    assert.equal(pixels[i + 3], 255);
    actual.add('#' + pixels.toString('hex', i, i + 3));
  }
  const allowed = new Set(palette.map(hex => hex.toLowerCase()));
  for (const hex of actual) assert(allowed.has(hex), `Unexpected color ${hex}`);
  return { pixels, colors: actual.size, sha256Rgba, sha256Png };
}

export async function checkPublishedPng(file, candidate, { exact = false } = {}) {
  const published = await fs.readFile(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!published || published.equals(candidate)) return published;

  const [a, b] = await Promise.all([inspectPng(published), inspectPng(candidate)]);
  assert(a.info.width === b.info.width && a.info.height === b.info.height && a.sha256Rgba === b.sha256Rgba,
    `${file}: RGBA or dimensions changed; published PNG left untouched.`);
  const encodingOnly = `${file}: PNG bytes differ (encoding only; identical RGBA)`;
  assert(!exact, `${encodingOnly}; historical PNG must match bit for bit.`);
  console.warn(`WARN ${encodingOnly}; keeping published file.`);
  return published;
}

export async function checkMosaic(png, pixels, { size: n, seamless, seamlessMode }) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [n * 3, n * 3, 4]);
  const stride = n * 4;
  for (let y = 0; y < n; y++) {
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    if (seamless && seamlessMode !== 'periodic') {
      assert.equal(row.readUInt32BE(0), row.readUInt32BE(stride - 4), `Left/right seam at y=${y}`);
      assert.equal(pixels.readUInt32BE(y * 4), pixels.readUInt32BE((n - 1) * stride + y * 4), `Top/bottom seam at x=${y}`);
    }
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
      const start = ((j * n + y) * 3 + i) * stride;
      assert(row.equals(data.subarray(start, start + stride)), `Mosaic tile ${i},${j} differs on row ${y}`);
    }
  }
}

export function checkGpl(bytes, palette) {
  const lines = Buffer.from(bytes).toString('utf8').trim().split('\n');
  assert.equal(lines[0], 'GIMP Palette');
  assert.equal(lines[2], `Columns: ${palette.length}`);
  const colors = lines.slice(4).map(line => '#' + line.trim().split(/\s+/).slice(0, 3)
    .map(v => Number(v).toString(16).padStart(2, '0')).join(''));
  assert.deepEqual(colors, palette.map(hex => hex.toLowerCase()));
}