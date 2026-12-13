import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stylize, gpl } from './engine.mjs';

export async function renderFile(input, height, recipe, directory) {
  const n = recipe.size;
  const decode = file => sharp(file).rotate().resize(n * 2, n * 2, { fit: 'cover', position: 'centre' })
    .toColourspace('srgb').ensureAlpha().raw().toBuffer();
  const [rgb, h] = await Promise.all([decode(input), height ? decode(height) : null]);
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const get = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  if (!get('--input') || args.includes('--help')) {
    console.log('TexelLab 2.0\nnode cli.mjs --input photo.jpg [--preset brick|stone|wood|tile|metal|plaster] [--height height.jpg] [--size 64|128|256|512] [--simplify 0..100] [--dither 0..100] [--relief 0..100] [--delight] [--seamless] [--recipe recipe.json] [--out output]');
  } else {
    const presets = JSON.parse(await fs.readFile(new URL('./presets.json', import.meta.url), 'utf8'));
    const base = presets.find(p => p.id === (get('--preset') || 'brick'));
    if (!base) throw Error('Unknown preset. Run --help.');
    const recipe = { ...base, ...(get('--recipe') ? JSON.parse(await fs.readFile(get('--recipe'), 'utf8')) : {}) };
    for (const key of ['size', 'simplify', 'dither', 'relief']) if (get('--' + key) !== undefined) recipe[key] = Number(get('--' + key));
    for (const key of ['simplify', 'dither', 'relief']) if (!Number.isFinite(recipe[key]) || recipe[key] < 0 || recipe[key] > 100) throw Error('Invalid ' + key);
    if (args.includes('--seamless')) recipe.seamless = true;
    if (args.includes('--delight')) recipe.delight = true;
    const { result } = await renderFile(get('--input'), get('--height'), recipe, get('--out') || 'output');
    console.log(`${recipe.size} x ${recipe.size}, ${result.usedColors} colors. PNG, preview, mosaic, GPL, and recipe exported.`);
  }
}