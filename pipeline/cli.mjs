import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stylize, gpl, cropRect, normalizeRecipe, ENGINE_VERSION } from './engine.mjs';

// Decodes at twice the output size. Zoom 2 and 4 cut a sub-block of the source first.
export async function decodeFile(file, recipe) {
  const n = recipe.size, { zoom, cropX, cropY } = normalizeRecipe(recipe);
  if (zoom === 1 && cropX === 0.5 && cropY === 0.5)
    return sharp(file).rotate().resize(n * 2, n * 2, { fit: 'cover', position: 'centre' })
      .toColourspace('srgb').ensureAlpha().raw().toBuffer();
  const { data, info } = await sharp(file).rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { left, top, side } = cropRect(info.width, info.height, recipe);
  return sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
    .extract({ left, top, width: side, height: side }).resize(n * 2, n * 2, { fit: 'fill' }).raw().toBuffer();
}

export async function renderFile(input, height, recipe, directory) {
  const n = recipe.size;
  const [rgb, h] = await Promise.all([decodeFile(input, recipe), height ? decodeFile(height, recipe) : null]);
  const result = stylize(rgb, h, recipe);
  const image = sharp(Buffer.from(result.pixels), { raw: { width: n, height: n, channels: 4 } });
  const encoded = await image.png({ palette: true, colours: recipe.palette.length, dither: 0, effort: 8 }).toBuffer();
  await fs.mkdir(directory, { recursive: true });
  await Promise.all([
    fs.writeFile(path.join(directory, 'illustrated.png'), encoded),
    sharp(encoded).resize(n * 4, n * 4, { kernel: 'nearest' }).png().toFile(path.join(directory, 'preview.png')),
    sharp({ create: { width: n * 3, height: n * 3, channels: 3, background: '#000000' } })
      .composite(Array.from({ length: 9 }, (_, i) => ({ input: encoded, left: i % 3 * n, top: Math.floor(i / 3) * n })))
      .png({ palette: true, dither: 0 }).toFile(path.join(directory, 'mosaic.png')),
    fs.writeFile(path.join(directory, 'palette.gpl'), gpl(recipe.palette, recipe.name || 'TexelLab')),
    fs.writeFile(path.join(directory, 'recipe.json'), JSON.stringify(recipe, null, 2)),
  ]);
  return { result, rgb, height: h, encoded };
}

const help = `TexelLab ${ENGINE_VERSION}
node cli.mjs --input photo.jpg [--preset brick|stone|wood|tile|metal|plaster] [--height height.jpg] [--out output]

  --size 64|128|256|512     tamanho do tile
  --zoom 1|2|4              recorta um sub-bloco da origem antes de reduzir
  --crop-x 0..1 --crop-y 0..1   posição do recorte (0.5 = centro)
  --delight [0..100]        uniformização macro de brilho (sem valor: 55)
  --simplify 0..100         tamanho das formas (Kuwahara)
  --calm 0..100             zona morta: achata o que é calmo antes do filtro
  --grain 0..100            alonga a janela no eixo dos veios
  --grain-axis auto|x|y     eixo dos veios (x = horizontal, y = vertical)
  --relief 0..100           luz nas quinas do mapa de altura
  --grout 0..100            encaixe de borda e linha fina de rejunte
  --dither 0..100           largura da trama entre tons vizinhos
  --seamless                aproxima as bordas para repetição
  --recipe recipe.json      aplica uma receita exportada`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const get = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  if (!get('--input') || args.includes('--help')) console.log(help);
  else {
    const presets = JSON.parse(await fs.readFile(new URL('./presets.json', import.meta.url), 'utf8'));
    const base = presets.find(p => p.id === (get('--preset') || 'brick'));
    if (!base) throw Error('Unknown preset. Run --help.');
    const recipe = { ...base, ...(get('--recipe') ? JSON.parse(await fs.readFile(get('--recipe'), 'utf8')) : {}) };
    for (const key of ['size', 'zoom', 'simplify', 'dither', 'relief', 'calm', 'grain', 'grout'])
      if (get('--' + key) !== undefined) recipe[key] = Number(get('--' + key));
    if (args.includes('--delight')) recipe.delight = /^\d+(\.\d+)?$/.test(get('--delight') || '') ? Number(get('--delight')) : 55;
    for (const key of ['simplify', 'dither', 'relief', 'calm', 'grain', 'grout', 'delight']) {
      const value = recipe[key] === true ? 55 : Number(recipe[key] ?? 0);
      if (!Number.isFinite(value) || value < 0 || value > 100) throw Error('Invalid ' + key);
    }
    if (![1, 2, 4].includes(Number(recipe.zoom ?? 1))) throw Error('Invalid zoom');
    for (const [flag, key] of [['--crop-x', 'cropX'], ['--crop-y', 'cropY']]) if (get(flag) !== undefined) {
      recipe[key] = Number(get(flag));
      if (!(recipe[key] >= 0 && recipe[key] <= 1)) throw Error('Invalid ' + flag);
    }
    if (get('--grain-axis') !== undefined) {
      if (!['auto', 'x', 'y'].includes(get('--grain-axis'))) throw Error('Invalid --grain-axis');
      recipe.grainAxis = get('--grain-axis');
    }
    if (args.includes('--seamless')) recipe.seamless = true;
    const { result } = await renderFile(get('--input'), get('--height'), recipe, get('--out') || 'output');
    console.log(`${recipe.size} x ${recipe.size}, ${result.usedColors} colors. PNG, preview, mosaic, GPL, and recipe exported.`);
  }
}
