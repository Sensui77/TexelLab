import assert from 'node:assert/strict';
import sharp from 'sharp';

export async function checkPng(png, { size, palette }) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [size, size, 4]);
  const actual = new Set();
  for (let i = 0; i < data.length; i += 4) {
    assert.equal(data[i + 3], 255);
    actual.add('#' + data.toString('hex', i, i + 3));
  }
  const allowed = new Set(palette.map(hex => hex.toLowerCase()));
  for (const hex of actual) assert(allowed.has(hex), `Unexpected color ${hex}`);
  return { pixels: data, colors: actual.size };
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