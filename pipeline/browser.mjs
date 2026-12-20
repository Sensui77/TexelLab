import { stylize, cropRect } from './engine.mjs';
import { resampleLinearRgba } from './resample.mjs';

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
  try {
    const { left, top, side } = cropRect(image.width, image.height, recipe);
    const linear = recipe.linearDownsample === true;
    const sample = linear ? side : size;
    const ctx = surface(sample).getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, left, top, side, side, 0, 0, sample, sample);
    const rgba = ctx.getImageData(0, 0, sample, sample).data;
    return linear ? resampleLinearRgba(rgba, side, { left: 0, top: 0, side }, size) : rgba;
  } finally { image.close(); }
}

// render-materials.mjs stores the two CLI buffers verbatim, color followed by height.
export async function loadPreparedRgba(url, size) {
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) throw Error('Prepared RGBA is unavailable.');
  const length = 2 * size * size * 4;
  const body = await response.arrayBuffer();
  // Some servers send .gz with Content-Encoding, so fetch has already unwrapped it.
  if (body.byteLength === length && response.headers.has('Content-Encoding')) return new Uint8ClampedArray(body);
  const stream = new Blob([body]).stream().pipeThrough(new DecompressionStream('gzip'));
  const rgba = new Uint8ClampedArray(await new Response(stream).arrayBuffer());
  if (rgba.length !== length) throw Error('Invalid prepared RGBA length.');
  return rgba;
}

export async function renderTexture({ source, height, recipe, preparedRgba }) {
  const size = recipe.size * 2;
  const stride = size * size * 4;
  const [color, elevation] = preparedRgba?.length === stride * 2
    ? [preparedRgba.subarray(0, stride), preparedRgba.subarray(stride)]
    : await Promise.all([decode(source, recipe, size), height ? decode(height, recipe, size) : null]);
  const result = stylize(color, elevation, recipe);
  const canvas = surface(recipe.size);
  canvas.getContext('2d').putImageData(new ImageData(result.pixels, recipe.size, recipe.size), 0, 0);
  const blob = canvas.convertToBlob
    ? await canvas.convertToBlob({ type: 'image/png' })
    : await new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(Error('Falha ao codificar o PNG.')), 'image/png'));
  return { blob, colors: result.usedColors, palette: result.palette };
}
