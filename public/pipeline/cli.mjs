import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stylize, gpl, cropRect, isPalette, resizePalette, normalizeRecipe, artStylePatch, paletteVariantPatch, ENGINE_VERSION } from './engine.mjs';
import { resampleLinearRgba } from './resample.mjs';

// Decodes at twice the output size. Zoom 2 and 4 cut a sub-block of the source first.
export async function decodeFile(file, recipe) {
  const n = recipe.size, { zoom, cropX, cropY } = normalizeRecipe(recipe);
  const linear = recipe.linearDownsample === true;
  if (!linear && zoom === 1 && cropX === 0.5 && cropY === 0.5)
    return sharp(file).rotate().resize(n * 2, n * 2, { fit: 'cover', position: 'centre' })
      .toColourspace('srgb').ensureAlpha().raw().toBuffer();
  const { data, info } = await sharp(file).rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const crop = cropRect(info.width, info.height, recipe);
  if (linear) return Buffer.from(resampleLinearRgba(data, info.width, crop, n * 2).buffer);
  const { left, top, side } = crop;
  return sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
    .extract({ left, top, width: side, height: side }).resize(n * 2, n * 2, { fit: 'fill' }).raw().toBuffer();
}

export async function encodeTile(pixels, { size, palette }) {
  const raw = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  const image = sharp(raw, { raw: { width: size, height: size, channels: 4 } });
  const indexed = await image.png({ palette: true, colours: palette.length, dither: 0, effort: 8 }).toBuffer();
  // A quantizer may merge two near-identical edited swatches. Never export changed pixels.
  const decoded = await sharp(indexed).ensureAlpha().raw().toBuffer();
  return decoded.equals(raw) ? indexed : image.png({ palette: false }).toBuffer();
}

export async function renderFile(input, height, recipe, directory) {
  const n = recipe.size;
  if (![64, 128, 256, 512].includes(n)) throw Error('Invalid size');
  const [rgb, h] = await Promise.all([decodeFile(input, recipe), height ? decodeFile(height, recipe) : null]);
  const result = stylize(rgb, h, recipe);
  const effectivePalette = result.palette || recipe.palette;
  const encoded = await encodeTile(result.pixels, { ...recipe, palette: effectivePalette });
  const { isPalette: indexed } = await sharp(encoded).metadata();
  await fs.mkdir(directory, { recursive: true });
  await Promise.all([
    fs.writeFile(path.join(directory, 'illustrated.png'), encoded),
    sharp(encoded).resize(n * 4, n * 4, { kernel: 'nearest' }).png().toFile(path.join(directory, 'preview.png')),
    sharp({ create: { width: n * 3, height: n * 3, channels: 3, background: '#000000' } })
      .composite(Array.from({ length: 9 }, (_, i) => ({ input: encoded, left: i % 3 * n, top: Math.floor(i / 3) * n })))
      .png(indexed ? { palette: true, dither: 0 } : {}).toFile(path.join(directory, 'mosaic.png')),
    fs.writeFile(path.join(directory, 'palette.gpl'), gpl(effectivePalette, recipe.name || 'TexelLab')),
    fs.writeFile(path.join(directory, 'recipe.json'), JSON.stringify(recipe, null, 2)),
  ]);
  return { result, rgb, height: h, encoded };
}

const help = `TexelLab ${ENGINE_VERSION}
node cli.mjs --input photo.jpg [--preset brick|stone|wood|tile|metal|plaster] [--height height.jpg] [--out output]

  --size 64|128|256|512     tamanho do tile
  --zoom 1|2|4              recorta um sub-bloco da origem antes de reduzir
  --crop-x 0..1 --crop-y 0..1   posição do recorte (0.5 = centro)
  --linear-downsample      reduz a entrada em luz linear (padrão: desativado)
  --delight [0..100]        uniformização macro de brilho (sem valor: 55)
  --delight-uniform         escala L, a e b proporcionalmente no delight
  --palette-mode profile|extract  paleta fixa do perfil ou extraída da foto
  --hue-shift 0..100        rotação sutil de matiz em extract (padrão: 50, 0 = literal)
  --split-mode legacy|single|kmeans2  separação de sub-rampas em stone/metal
  --min-span 0..1           faixa mínima antes da normalização (ex.: 0.11; 0 = legado)
  --brick-tone-mode legacy|balanced   equilíbrio foto/altura no perfil brick
  --oklab-palette-resize    redimensiona a paleta em OKLab (padrão: sRGB legado)
  --smooth-noise            usa curva quintic de Perlin no ruído periódico
  --style quake|bof3|warcraft3|guache   aplica um estilo; só guache troca a paleta (pela pintada, exceto em extract)
  --simplify 0..100         tamanho das formas (Kuwahara)
  --kuwahara-mode legacy|soft4   quadrante vencedor ou média ponderada (padrão: legacy)
  --calm 0..100             zona morta: achata o que é calmo antes do filtro
  --grain 0..100            alonga a janela no eixo dos veios
  --grain-axis auto|x|y|local   eixo global ou tangente local às bordas
  --relief 0..100           luz nas quinas do mapa de altura
  --ao 0..100               oclusão ambiental suave nas concavidades
  --edge-wear 0..100        realça quinas convexas com mapa de altura (padrão: 0)
  --grout 0..100            encaixe de borda e linha fina de rejunte
  --strokes 0..100          pinceladas curvas, da base larga aos acentos finos
  --ink 0..100              traço vivo com pressão variável nas bordas
  --volume 0..100           luz e sombra calculadas por bloco
  --dither 0..100           largura da trama entre tons vizinhos
  --brush 0..100            mistura Bayer e carvão na faixa de dithering
  --colors 8..16            redimensiona a rampa mantendo os extremos
  --palette "#rrggbb,..."   define 8 a 16 cores em ordem, separadas por vírgula
  --palette-variant default|painted   rampa do preset ou a alternativa pintada de alto contraste
  --brush-mode legacy|residual   pinceladas legadas ou base lavada + 3 escalas por erro residual
  --value-grouping 0..100   agrupa os tons médios e comprime os extremos (padrão: 0)
  --piece-variation 0..100  varia o croma por peça em brick/stone/wood (padrão: 0)
  --piece-variation-ramps 2|4   rampas irmãs, até 2x/4x as cores no PNG (padrão: 4)
  --seamless / --no-seamless   ativa ou desativa a costura das bordas
  --recipe recipe.json      aplica uma receita exportada`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const get = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  if (!get('--input') || args.includes('--help')) console.log(help);
  else {
    const presets = JSON.parse(await fs.readFile(new URL('./presets.json', import.meta.url), 'utf8'));
    // Saved recipes start with neutral passes, never the current preset's painting.
    const saved = get('--recipe') ? JSON.parse(await fs.readFile(get('--recipe'), 'utf8')) : null;
    const base = get('--preset') ? presets.find(p => p.id === get('--preset'))
      : presets.find(p => p.id === saved?.profile) ?? presets[0];
    if (!base) throw Error('Unknown preset. Run --help.');
    const recipe = saved ? { ...base, ...normalizeRecipe({}), ...saved } : { ...base };
    if (args.includes('--palette-mode')) {
      const mode = get('--palette-mode');
      if (!['profile', 'extract'].includes(mode)) throw Error('Invalid --palette-mode');
      recipe.paletteMode = mode;
    }
    const ramp = { palette: recipe.palette, splitAt: recipe.splitAt, paletteMode: recipe.paletteMode };
    // Individual flags override the shortcut; palette mode is its input, not an override.
    if (args.includes('--style')) Object.assign(recipe, artStylePatch(recipe, get('--style')));
    for (const [flag, key] of [['--edge-wear', 'edgeWear'], ['--piece-variation', 'pieceVariation']]) {
      if (!args.includes(flag)) continue;
      const raw = get(flag), value = raw?.trim() ? Number(raw) : NaN;
      if (!Number.isFinite(value) || value < 0 || value > 100) throw Error(`Invalid ${flag}: expected 0 to 100.`);
      recipe[key] = value;
    }
    if (args.includes('--piece-variation-ramps')) {
      const count = Number(get('--piece-variation-ramps'));
      if (count !== 2 && count !== 4) throw Error('Invalid --piece-variation-ramps: expected 2 or 4.');
      recipe.pieceVariationRamps = count;
    }
    if (args.includes('--kuwahara-mode')) {
      const mode = get('--kuwahara-mode');
      if (mode !== 'legacy' && mode !== 'soft4') throw Error('Invalid --kuwahara-mode: expected legacy or soft4.');
      recipe.kuwaharaMode = mode;
    }
    const amounts = ['simplify', 'dither', 'relief', 'calm', 'grain', 'grout', 'brush', 'ao', 'strokes', 'ink', 'volume'];
    for (const key of ['size', 'zoom', ...amounts])
      if (args.includes('--' + key)) recipe[key] = Number(get('--' + key));
    if (args.includes('--delight')) {
      const arg = get('--delight');
      // Only long options delimit an omitted value; a negative number is explicit.
      const value = arg === undefined || /^--[a-z]/i.test(arg) ? '55' : arg.trim();
      recipe.delight = value ? Number(value) : NaN;
    }
    for (const key of [...amounts, 'delight']) {
      const value = key === 'delight' && recipe[key] === true ? 55 : Number(recipe[key] ?? 0);
      if (!Number.isFinite(value) || value < 0 || value > 100)
        throw Error(key === 'delight' ? 'Invalid --delight: expected a finite number from 0 to 100.' : 'Invalid ' + key);
    }
    if (![1, 2, 4].includes(Number(recipe.zoom ?? 1))) throw Error('Invalid zoom');
    for (const [flag, key] of [['--crop-x', 'cropX'], ['--crop-y', 'cropY']]) if (get(flag) !== undefined) {
      recipe[key] = Number(get(flag));
      if (!(recipe[key] >= 0 && recipe[key] <= 1)) throw Error('Invalid ' + flag);
    }
    if (args.includes('--grain-axis')) {
      if (!['auto', 'x', 'y', 'local'].includes(get('--grain-axis'))) throw Error('Invalid --grain-axis');
      recipe.grainAxis = get('--grain-axis');
    }
    if (args.includes('--oklab-palette-resize')) recipe.oklabPaletteResize = true;
    if (args.includes('--no-oklab-palette-resize')) recipe.oklabPaletteResize = false;
    if (args.includes('--brick-tone-mode')) {
      const mode = get('--brick-tone-mode');
      if (!['legacy', 'balanced'].includes(mode)) throw Error('Invalid --brick-tone-mode');
      recipe.brickToneMode = mode;
    }
    if (args.includes('--smooth-noise')) recipe.smoothNoise = true;
    if (args.includes('--no-smooth-noise')) recipe.smoothNoise = false;
    // "default" gives back the ramp of the preset or recipe, even after a style that replaced it.
    if (args.includes('--palette-variant'))
      Object.assign(recipe, paletteVariantPatch(recipe.profile, get('--palette-variant')) ?? ramp);
    if (args.includes('--brush-mode')) {
      const mode = get('--brush-mode');
      if (mode !== 'legacy' && mode !== 'residual') throw Error('Invalid --brush-mode: expected legacy or residual.');
      recipe.brushMode = mode;
    }
    if (args.includes('--value-grouping')) {
      const raw = get('--value-grouping'), value = raw?.trim() ? Number(raw) : NaN;
      if (!Number.isFinite(value) || value < 0 || value > 100) throw Error('Invalid --value-grouping: expected 0 to 100.');
      recipe.valueGrouping = value;
    }
    if (args.includes('--palette')) {
      const colors = get('--palette')?.split(',').map(c => c.trim());
      if (!isPalette(colors) || colors.length < 8) throw Error('Invalid --palette');
      recipe.palette = colors;
      recipe.splitAt = 0;
    }
    if (args.includes('--colors') || args.includes('--palette')) {
      const count = args.includes('--colors') ? Number(get('--colors')) : recipe.palette.length;
      Object.assign(recipe, resizePalette(recipe, count));
    }
    if (args.includes('--hue-shift')) {
      const raw = get('--hue-shift');
      const value = raw?.trim() ? Number(raw) : NaN;
      if (!Number.isFinite(value) || value < 0 || value > 100) throw Error('Invalid --hue-shift');
      recipe.hueShift = value;
    }
    if (args.includes('--split-mode')) {
      const mode = get('--split-mode');
      if (!['legacy', 'single', 'kmeans2'].includes(mode)) throw Error('Invalid --split-mode');
      recipe.splitMode = mode;
    }
    if (args.includes('--min-span')) {
      const raw = get('--min-span');
      const value = raw?.trim() ? Number(raw) : NaN;
      if (!Number.isFinite(value) || value < 0 || value > 1) throw Error('Invalid --min-span');
      recipe.minSpan = value;
    }
    if (args.includes('--delight-uniform')) recipe.delightUniform = true;
    if (args.includes('--no-delight-uniform')) recipe.delightUniform = false;
    if (args.includes('--linear-downsample')) recipe.linearDownsample = true;
    if (args.includes('--seamless')) recipe.seamless = true;
    if (args.includes('--no-seamless')) recipe.seamless = false;
    const { result } = await renderFile(get('--input'), get('--height'), recipe, get('--out') || 'output');
    console.log(`${recipe.size} x ${recipe.size}, ${result.usedColors} colors. PNG, preview, mosaic, GPL, and recipe exported.`);
  }
}
