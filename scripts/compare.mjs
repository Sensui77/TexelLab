// Produce an aligned proof sheet from the verified files, never from screenshots.
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { cropRect, ENGINE_VERSION } from '../pipeline/engine.mjs';

const presets = JSON.parse(await fs.readFile('pipeline/presets.json', 'utf8'));
const labels = ['FOTOGRAFIA', 'TEXELLAB 2.2', `TEXELLAB ${ENGINE_VERSION}`];
const width = 512, height = 248, gap = 6, heading = 52;
const layers = [];
for (const [col, label] of labels.entries()) {
  const text = `<span foreground="${col === 2 ? '#bced75' : '#edf0e9'}" letter_spacing="1800">${label}</span>`;
  const input = await sharp({ text: { text, font: 'IBM Plex Mono Medium 18', rgba: true,
    fontfile: path.resolve('public/fonts/ibm-plex-mono-500.ttf') } }).png().toBuffer();
  layers.push({ input, left: col * (width + gap) + 14, top: 19 });
}
for (const [row, recipe] of presets.entries()) {
  const dir = `public/materials/${recipe.id}`;
  const photo = sharp(`${dir}/original.jpg`);
  const meta = await photo.metadata();
  const { left, top, side } = cropRect(meta.width, meta.height, recipe);
  const sources = [photo.extract({ left, top, width: side, height: side }),
    sharp(`src/assets/materials/${recipe.id}/illustrated-2.2.png`), sharp(`${dir}/illustrated.png`)];
  for (const [col, img] of sources.entries()) {
    const input = await img.resize(width, height, { fit: 'cover', kernel: col ? 'nearest' : 'lanczos3' }).png().toBuffer();
    layers.push({ input, left: col * (width + gap), top: heading + row * (height + gap) });
  }
}
await fs.mkdir('artifacts', { recursive: true });
await sharp({ create: { width: width * 3 + gap * 2, height: heading + (height + gap) * presets.length - gap,
  channels: 3, background: '#151812' } }).composite(layers).removeAlpha().png().toFile(`artifacts/v${ENGINE_VERSION}-antes-depois.png`);