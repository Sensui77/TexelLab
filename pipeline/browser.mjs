import { stylize, cropRect } from './engine.mjs';

// Runs inside the worker (OffscreenCanvas) and, as a fallback, on the page itself.
function surface(size) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(size, size);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  return canvas;
}

async function open(source) {
  const response = await fetch(source);
  if (!response.ok) throw Error('Não foi possível abrir a imagem.');
  return createImageBitmap(await response.blob());
}

// Same crop as the CLI: the square chosen by zoom, cropX and cropY, sampled at `size`.
export async function decode(source, recipe, size) {
  const image = await open(source);
  const { left, top, side } = cropRect(image.width, image.height, recipe);
  const ctx = surface(size).getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, left, top, side, side, 0, 0, size, size);
  image.close();
  return ctx.getImageData(0, 0, size, size).data;
}

export async function renderTexture({ source, height, recipe }) {
  const size = recipe.size * 2;
  const [color, elevation] = await Promise.all([decode(source, recipe, size), height ? decode(height, recipe, size) : null]);
  const result = stylize(color, elevation, recipe);
  const canvas = surface(recipe.size);
  canvas.getContext('2d').putImageData(new ImageData(result.pixels, recipe.size, recipe.size), 0, 0);
  const blob = canvas.convertToBlob
    ? await canvas.convertToBlob({ type: 'image/png' })
    : await new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(Error('Falha ao codificar o PNG.')), 'image/png'));
  return { blob, colors: result.usedColors };
}
