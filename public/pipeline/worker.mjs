import { stylize } from './engine.mjs';

async function decode(url, size) {
  const response = await fetch(url);
  if (!response.ok) throw Error('Não foi possível abrir a imagem.');
  const source = await createImageBitmap(await response.blob());
  const side = Math.min(source.width, source.height);
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, (source.width - side) / 2, (source.height - side) / 2, side, side, 0, 0, size, size);
  source.close();
  return ctx.getImageData(0, 0, size, size).data;
}

self.onmessage = async ({ data }) => {
  try {
    const { source, height, recipe } = data;
    const [color, elevation] = await Promise.all([decode(source, recipe.size * 2), height ? decode(height, recipe.size * 2) : null]);
    const result = stylize(color, elevation, recipe);
    const canvas = new OffscreenCanvas(recipe.size, recipe.size);
    canvas.getContext('2d').putImageData(new ImageData(result.pixels, recipe.size, recipe.size), 0, 0);
    self.postMessage({ blob: await canvas.convertToBlob({ type: 'image/png' }), colors: result.usedColors });
  } catch (error) { self.postMessage({ error: error.message || 'Falha no processamento.' }); }
};