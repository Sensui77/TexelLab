import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { zipSync } from 'fflate';
import { renderFile, decodeFile, encodeTile } from '../pipeline/cli.mjs';
import { stylize, normalizeRecipe, resizePalette, ENGINE_VERSION } from '../pipeline/engine.mjs';
import { checkGpl, checkMosaic, checkPng, checkPublishedPng, sha256 } from './check-output.mjs';

const hash = (kind, data) => createHash(kind).update(data).digest('hex');
const presets = JSON.parse(await fs.readFile('pipeline/presets.json', 'utf8'));
const materials = [], tests = [], compatibility = [], bundle = {};
const legacy = new Map();
const missingPngs = new Map();
const noPaint = { strokes: 0, ink: 0, volume: 0 };

// These are fixed references, never regenerated here. A different decoder must not produce a false pass.
for (const version of ['2.0', '2.1', '2.2']) {
  const baseline = JSON.parse(await fs.readFile(`scripts/baseline-${version}.json`, 'utf8'));
  assert.equal(baseline.recipes.length, 6);
  for (const old of baseline.recipes) {
    const directory = `public/materials/${old.id}`, label = `${old.name} ${version}`;
    const [rgb, height] = await Promise.all([decodeFile(`${directory}/original.jpg`, old), decodeFile(`${directory}/height.jpg`, old)]);
    assert.equal(hash('sha256', Buffer.concat([rgb, height])), baseline.input[old.id], `${label}: different input, check Sharp and the source files`);
    const original = stylize(rgb, height, old);
    const previous = version === '2.2' ? old : { ...old, brush: 0, ao: 0, splitAt: 0 };
    const neutral = stylize(rgb, height, { ...previous, ...noPaint });
    assert.equal(hash('sha256', original.pixels), baseline.pixels[old.id], `${label}: missing controls`);
    assert.equal(hash('sha256', neutral.pixels), baseline.pixels[old.id], `${label}: zero controls`);
    assert.deepEqual(neutral.indices, original.indices, `${label}: changed palette indices`);
    const encoded = await encodeTile(neutral.pixels, old);
    assert.equal(hash('sha256', encoded), baseline.png[old.id], `${label}: encoded PNG`);
    // An exact saved preset must bypass WebP/Canvas resampling in the browser, too.
    const key = JSON.stringify(old);
    if (!legacy.has(key)) {
      const file = `illustrated-${version}.png`;
      await keepPublished(`src/assets/materials/${old.id}/${file}`, encoded, { exact: true });
      legacy.set(key, { recipe: old, file, colors: neutral.usedColors });
    }
    compatibility.push({ material: old.name, recipe: version, pixels: 'identical', png: 'identical' });
    console.log('PASS', label, 'identical RGBA and PNG, missing and zero controls');
  }
  await checkCli(version, baseline);
}

checkEffects();
await checkRecipeOptions();

const baseline26 = JSON.parse(await fs.readFile('scripts/baseline-2.6.json', 'utf8'));
for (const preset of presets) {
  const directory = `public/materials/${preset.id}`;
  const source = JSON.parse(await fs.readFile(`${directory}/source.json`, 'utf8'));
  const [original, heightJpg] = await Promise.all([fs.readFile(`${directory}/original.jpg`), fs.readFile(`${directory}/height.jpg`)]);
  assert.equal(hash('md5', original), source.md5);
  assert.equal(hash('md5', heightJpg), source.height_md5);
  const { result, rgb, height, encoded, files } = await stageRender(original, heightJpg, preset);
  const { pixels, colors, sha256Rgba, sha256Png: sha256PngCli } = await checkPng(encoded, preset);
  assert(colors >= 4 && colors === result.usedColors);
  assert(pixels.equals(Buffer.from(result.pixels)), 'Encoding changed a pixel');
  assert.equal(sha256Rgba, baseline26.pixels[preset.id], `${preset.name}: changed 2.6 RGBA; not publishing`);
  assert.equal(sha256PngCli, baseline26.png[preset.id], `${preset.name}: changed 2.6 CLI PNG bytes, but RGBA matches; check the encoder`);
  const again = stylize(rgb, height, preset);
  assert.deepEqual(again.pixels, result.pixels);
  assert.deepEqual(again.indices, result.indices);
  const neutral = stylize(rgb, height, { ...preset, unifiedLight: false, flatBrickFallback: false, seamlessMode: 'legacy', paintingMode: 'auto',
    paletteMode: 'profile', delightUniform: false, splitMode: 'legacy', minSpan: 0,
    edgeWear: 0, pieceVariation: 0, pieceVariationRamps: 4, kuwaharaMode: 'legacy' });
  assert.deepEqual(neutral.indices, result.indices, `${preset.name}: explicit defaults changed the 2.6 output`);
  assert.deepEqual(neutral.palette, result.palette, `${preset.name}: explicit defaults changed the palette`);
  const painting = {};
  for (const key of Object.keys(noPaint)) {
    const without = stylize(rgb, height, { ...preset, [key]: 0 });
    const changed = result.indices.reduce((sum, v, i) => sum + Number(v !== without.indices[i]), 0);
    assert(changed > 0, `${preset.name}: ${key} had no effect`);
    painting[key] = { amount: preset[key], changedPixels: changed };
  }
  if (preset.id === 'tile') assert.deepEqual([preset.cropX, preset.cropY, preset.seamless], [0.5, 0.5, false]);
  for (const file of ['illustrated.png', 'preview.png', 'mosaic.png'])
    files[file] = await keepPublished(`${directory}/${file}`, files[file]);
  await checkMosaic(files['mosaic.png'], pixels, preset);
  checkGpl(files['palette.gpl'], preset.palette);
  assert.deepEqual(JSON.parse(files['recipe.json']), preset);
  tests.push({ material: preset.name, dimensions: [preset.size, preset.size], zoom: preset.zoom || 1, colors,
    sourceChecksum: 'verified', palette: 'exact', paletteLength: preset.palette.length, deterministic: true,
    mosaic: '9 identical tiles', oppositeEdges: preset.seamless && preset.seamlessMode !== 'periodic' ? 'identical' : 'periodic', painting,
    sha256Rgba, sha256Png: sha256(files['illustrated.png']), sha256PngCli });
  materials.push({ ...preset, source, usedColors: colors });

  // Web copies of the inputs. They are bundled into the page, so the built index.html works on its own.
  const web = `src/assets/materials/${preset.id}`;
  await fs.mkdir(web, { recursive: true });
  await keepPublished(`${web}/illustrated.png`, files['illustrated.png']);
  await sharp(original).webp({ quality: 82, effort: 6 }).toFile(`${web}/original.webp`);
  await sharp(heightJpg).greyscale().webp({ quality: 78, effort: 6 }).toFile(`${web}/height.webp`);

  // Public sidecars are lazy-loaded; neither sampling mode grows the single-file app.
  const linear = { ...preset, linearDownsample: true };
  const linearInputs = await Promise.all([decodeFile(original, linear), decodeFile(heightJpg, linear)]);
  for (const [suffix, input] of [['', [rgb, height]], ['-linear', linearInputs]])
    await fs.writeFile(`${directory}/engine-2x${suffix}.rgba.gz`, gzipSync(Buffer.concat(input), { level: 9 }));

  for (const file of ['palette.gpl', 'recipe.json']) await fs.writeFile(`${directory}/${file}`, files[file]);
  for (const [file, bytes] of Object.entries({ ...files, 'original.jpg': original, 'height.jpg': heightJpg,
    'source.json': await fs.readFile(`${directory}/source.json`) })) bundle[`${preset.id}/${file}`] = bytes;
  console.log('PASS', preset.name, `${preset.size}x${preset.size}`, `${colors}/${preset.palette.length} exact colors`, 'identical 2.6 CLI RGBA and PNG, published RGBA verified, deterministic, mosaic and seams verified');
}

// Publish only missing PNGs, and only after all comparisons have passed.
for (const [file, bytes] of missingPngs) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes, { flag: 'wx' });
}

// Also keep direct public URLs in sync with the worker and the downloadable source ZIP.
await fs.mkdir('public/pipeline', { recursive: true });
for (const file of ['engine.mjs', 'resample.mjs', 'cli.mjs', 'browser.mjs', 'worker.mjs', 'presets.json', 'README.md'])
  await fs.copyFile(`pipeline/${file}`, `public/pipeline/${file}`);

const report = JSON.stringify({ engine: `TexelLab ${ENGINE_VERSION}`, tests, compatibility }, null, 2);
await fs.mkdir('src/data', { recursive: true });
await fs.mkdir('public/downloads', { recursive: true });
await fs.writeFile('src/data/materials.json', JSON.stringify(materials, null, 2));
await fs.writeFile('src/data/legacy.json', JSON.stringify([...legacy.values()], null, 2));
await fs.writeFile('src/data/test-report.json', report);
await fs.writeFile('public/downloads/test-report.json', report);
bundle['test-report.json'] = Buffer.from(report);
bundle['README.md'] = Buffer.from(`# Coleção TexelLab ${ENGINE_VERSION}

Seis estudos CC0. Cada pasta contém as entradas originais (albedo e altura), o PNG ilustrado, preview 4x, mosaico 3x3, paleta GPL, receita e créditos.

Baixe o script na aba Pipeline do laboratório. Para reproduzir o azulejo, descompacte o script nesta pasta, instale \`npm install sharp@0.35.6\` e execute:

\`node cli.mjs --input tile/original.jpg --height tile/height.jpg --recipe tile/recipe.json --out resultado\`

A receita inclui pinceladas, traço vivo e volume por bloco. Zere strokes, ink e volume para desligar a pintura orgânica (ou carregue uma receita de referência para reproduzir a 2.0, 2.1 ou 2.2 bit a bit). O relatório documenta dimensões, paleta, determinismo, continuidade das bordas, mosaico e compatibilidade com as receitas 2.0, 2.1 e 2.2; ele não mede semelhança artística.
`);
await fs.writeFile('public/downloads/texellab-collection.zip', zipSync(bundle, { level: 6 }));

async function stageRender(original, height, recipe) {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'texellab-study-'));
  try {
    const render = await renderFile(original, height, recipe, dir);
    const files = { 'illustrated.png': render.encoded };
    for (const file of ['preview.png', 'mosaic.png', 'palette.gpl', 'recipe.json'])
      files[file] = await fs.readFile(path.join(dir, file));
    return { ...render, files };
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

async function keepPublished(file, candidate, options) {
  const published = await checkPublishedPng(file, candidate, options);
  if (published) return published;
  missingPngs.set(file, candidate);
  return candidate;
}

async function checkCli(version, baseline) {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'texellab-'));
  const sample = { '2.0': 'brick', '2.1': 'wood', '2.2': 'stone' };
  const old = baseline.recipes.find(r => r.id === sample[version]);
  const root = `public/materials/${old.id}`, recipeFile = path.join(dir, 'recipe.json');
  const run = (...args) => promisify(execFile)(process.execPath, ['pipeline/cli.mjs', '--input', `${root}/original.jpg`,
    '--height', `${root}/height.jpg`, '--out', dir, ...args]);
  const png = () => fs.readFile(path.join(dir, 'illustrated.png'));
  try {
    await fs.writeFile(recipeFile, JSON.stringify(old));
    await run('--recipe', recipeFile);
    assert.equal(hash('sha256', await png()), baseline.png[old.id], `CLI inherited preset fields for ${version}`);
    await run('--recipe', recipeFile, '--strokes', '0', '--ink', '0', '--volume', '0');
    assert.equal(hash('sha256', await png()), baseline.png[old.id], `CLI changed zeroed ${version} output`);
    if (version === '2.0') {
      for (const [flag, value] of [['--brush', '101'], ['--ao', '-1'], ['--ao', 'NaN'], ['--grain-axis', 'z'], ['--colors', '17'], ['--palette', '#bad'],
        ['--ink', '-1'], ['--volume', '101'], ['--strokes', 'NaN']])
        await assert.rejects(run(flag, value), /Invalid/);
      await run('--size', '64', '--brush', '90', '--ao', '64', '--grain', '60', '--grain-axis', 'local',
        '--ink', '61', '--volume', '80', '--strokes', '95', '--dither', '0',
        '--palette', old.palette.join(','), '--colors', '15', '--seamless');
      const saved = JSON.parse(await fs.readFile(recipeFile, 'utf8'));
      assert.deepEqual([saved.size, saved.brush, saved.ao, saved.grain, saved.grainAxis, saved.palette.length], [64, 90, 64, 60, 'local', 15]);
      assert.deepEqual([saved.strokes, saved.ink, saved.volume, saved.dither], [95, 61, 80, 0]);
      const encoded = await png(), { pixels } = await checkPng(encoded, saved);
      checkGpl(await fs.readFile(path.join(dir, 'palette.gpl')), saved.palette);
      await checkMosaic(path.join(dir, 'mosaic.png'), pixels, saved);
      await run('--recipe', recipeFile);
      assert(encoded.equals(await png()), 'CLI recipe does not reproduce its PNG');
    }
    console.log('PASS CLI', version, 'replay and parameter validation');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

async function checkRecipeOptions() {
  const [stone, brick, tile, wood] = await Promise.all(['stone', 'brick', 'tile', 'wood'].map(async id => {
    const preset = presets.find(r => r.id === id), dir = `public/materials/${id}`;
    const [rgb, height] = await Promise.all([decodeFile(`${dir}/original.jpg`, preset), decodeFile(`${dir}/height.jpg`, preset)]);
    return { height, run: (opts, map = height) => stylize(rgb, map, { ...preset, ...opts }).indices };
  }));

  const complemented = stone.height.map((v, i) => i % 4 === 3 ? v : 255 - v);
  for (const opts of [{ unifiedLight: true }, noPaint, { ...noPaint, volume: 100, relief: 0, ao: 0 }]) {
    // Isolate the non-paint relief/AO and the guide/block/ray paths as well as testing them together.
    const normal = stone.run({ ...opts, heightPolarity: 'normal' }, complemented);
    assert.deepEqual(stone.run({ ...opts, heightPolarity: 'inverted' }), normal);
    assert.deepEqual(stone.run({ ...opts, heightPolarity: 'auto' }), normal);
    assert.deepEqual(stone.run({ ...opts, heightPolarity: 'auto' }, complemented), normal);
    assert.notDeepEqual(stone.run({ ...opts, heightPolarity: 'normal' }), normal, 'Explicit normal polarity was ignored');
    assert.notDeepEqual(stone.run(opts), normal, 'Missing polarity did not retain the legacy path');
  }
  console.log('PASS stone height polarity shared by relief, AO, painting guide, block shading and ray marching');

  const flat128 = brick.height.map((_, i) => i % 4 === 3 ? 255 : 128);
  const tonal = brick.run({ calm: 55 }, null), flatBrickFallback = { flatBrickFallback: true };
  assert.deepEqual(brick.run({ calm: 55, ...flatBrickFallback }, flat128), tonal, 'Flat brick did not take the complete no-map path');
  assert.notDeepEqual(brick.run({ calm: 55 }, flat128), tonal, 'Flat brick fallback must be opt-in');
  assert.deepEqual(brick.run(flatBrickFallback), brick.run({}), 'Nonflat brick height was discarded');
  const glazed = tile.height.map((v, i) => i % 4 === 3 ? v : 126 + v % 4);
  assert.deepEqual(tile.run(flatBrickFallback, glazed), tile.run({}, glazed), 'Tile lost a legitimate nearly flat map');
  assert.notDeepEqual(tile.run({}, glazed), tile.run({}, null), 'Tile fixture does not exercise the flat-map path');
  console.log('PASS flat 128 brick uses albedo relief without discarding shallow tile or nonflat brick maps');

  const changed = (a, b) => a.reduce((sum, v, i) => sum + Number(v !== b[i]), 0);
  const auto0 = wood.run(noPaint), auto1 = wood.run({ ...noPaint, strokes: 1, paintingMode: 'auto' });
  const [on0, on1, on2] = [0, 1, 2].map(strokes => wood.run({ ...noPaint, strokes, paintingMode: 'on' }));
  const jump = changed(auto0, auto1), first = changed(on0, on1), next = changed(on1, on2);
  assert.deepEqual(auto1, on1, 'Explicit mode changed the already-active paint path');
  assert.deepEqual(wood.run({ paintingMode: 'off' }), auto0, 'Forced off did not suppress nonzero paint passes');
  assert(first > 0 && next > 0 && first <= 2 * next && first < jump / 10, 'Wood filter still jumped at 0% with paintingMode on');
  console.log(`PASS wood strokes 0% -> 1%: ${first} changed pixels with paintingMode on vs ${jump} in auto (${next} from 1% -> 2%)`);
}

function checkEffects() {
  const n = 128, w = n * 2;
  const scan = fn => {
    const data = new Uint8ClampedArray(w * w * 4);
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      const c = fn(x / 2, y / 2);
      data.set(typeof c === 'number' ? [c, c, c, 255] : c, (y * w + x) * 4);
    }
    return data;
  };
  const palette = Array.from({ length: 16 }, (_, i) => '#' + i.toString(16).repeat(6));
  const run = (color, height, opts) => stylize(color, height, { size: n, profile: 'plaster', palette, relief: 0, simplify: 0, dither: 0, ...opts }).indices;
  const clamped = normalizeRecipe({ brush: 110, ao: -8, grainAxis: 'bad', delight: true, strokes: 145, ink: -7, volume: Infinity });
  assert.deepEqual([clamped.brush, clamped.ao, clamped.grainAxis, clamped.delight], [100, 0, 'auto', 55]);
  assert.deepEqual([clamped.strokes, clamped.ink, clamped.volume], [100, 0, 0]);
  for (const key of Object.keys(noPaint)) assert.equal(normalizeRecipe({})[key], 0);

  // With zero height the brick profile gives a constant fractional tone. Only the
  // dither threshold can change, even though the OKLab gradients turn by 90 degrees.
  const field = scan((x, y) => 128 + 90 * Math.sin((y < n / 2 ? x : y) * Math.PI / 16));
  const flat = scan(() => 0);
  const mask = (brush, dither = 100) => run(field, flat, { brush, dither, profile: 'brick', palette: palette.slice(0, 8) });
  const bayer = mask(0), mixed = mask(50), charcoal = mask(100);
  assert.deepEqual(charcoal, mask(100));
  assert.notDeepEqual(mixed, bayer); assert.notDeepEqual(mixed, charcoal);
  assert(charcoal.every(index => index === 0 || index === 1));
  assert.deepEqual(mask(100, 0), mask(0, 0));
  assert.deepEqual(mask(100, 10), mask(0, 10), 'Brush affected tones outside the transition');
  const flips = (indices, y0, step) => {
    let count = 0;
    for (let y = y0; y < y0 + 48; y++) for (let x = 0; x < n - 1; x++) {
      const i = y * n + x;
      if (indices[i] !== indices[i + step]) count++;
    }
    return count;
  };
  assert(flips(charcoal, 8, n) < 0.6 * flips(charcoal, 8, 1) && flips(charcoal, 72, 1) < 0.6 * flips(charcoal, 72, n), 'Bristles do not follow the local tangent');
  // Near-isoluminant red/green stripes, with a competing lightness gradient across them.
  const chroma = scan((x, y) => {
    const gain = 0.84 + 0.12 * Math.sin(y * Math.PI / 16);
    return Math.floor(x / 5) % 2 ? [255 * gain, 0, 0, 255] : [0, 166 * gain, 0, 255];
  });
  const fibers = run(chroma, flat, { profile: 'brick', palette: palette.slice(0, 8), brush: 100, dither: 100 });
  assert(flips(fibers, 8, n) < 0.6 * flips(fibers, 8, 1), 'Chromatic edges were ignored');
  let breaks = 0;
  for (let x = 0; x < n; x++) if (fibers[x] !== fibers[(n - 1) * n + x]) breaks++;
  assert(breaks < n * 0.3, 'The procedural brush stops at the tile boundary');
  console.log('PASS directional charcoal, adjacent tones and zero-width bypass');

  // Constant pre-paint tone, turning tangent. Long paint marks survive without any dithering.
  const marks = run(field, flat, { profile: 'brick', strokes: 100 });
  assert.notDeepEqual(marks, run(field, flat, { profile: 'brick' }));
  assert.deepEqual(marks, run(field, flat, { profile: 'brick', strokes: 100, brush: 100 }));
  assert(flips(marks, 8, n) < 0.65 * flips(marks, 8, 1) && flips(marks, 72, 1) < 0.65 * flips(marks, 72, n));
  const planks = run(flat, null, { grain: 95, grainAxis: 'y', strokes: 100 });
  assert(flips(planks, 8, n) < 0.5 * flips(planks, 8, 1));
  console.log('PASS real strokes follow local tangents and forced grain with zero dithering');

  const wall = scan(x => x < 64 ? 70 : 220), raw = run(wall, null, {}), pen = run(wall, null, { ink: 100 });
  const weights = new Set();
  for (let y = 0; y < n; y++) {
    let delta = 0;
    for (let x = 3; x < n - 3; x++) {
      const i = y * n + x;
      if (Math.abs(x - 64) > 2) assert.equal(pen[i], raw[i], 'Ink changed the flat interior');
      delta += Math.abs(pen[i] - raw[i]);
    }
    weights.add(delta);
  }
  assert(weights.size >= 3, 'No variation in pressure along the contour');
  assert.deepEqual(run(flat, null, { ink: 100, volume: 100 }), run(flat, null, {}));
  console.log('PASS pressure varies on an edge and leaves flat areas untouched');

  const pieces = (x, y) => x % 64 >= 6 && x % 64 < 57 && y % 64 >= 15 && y % 64 < 50 ? 190 : 45;
  const blocks = scan(pieces), lit = run(flat, blocks, { volume: 100 });
  const shifted = run(flat, scan((x, y) => pieces((x + 29) % n, (y + 22) % n)), { volume: 100 });
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++)
    assert.equal(shifted[y * n + x], lit[((y + 22) % n) * n + (x + 29) % n], 'Volume split a wrapped block');
  for (const tones of [lit, run(blocks, null, { volume: 100 })]) {
    for (const start of [0, 64, 64 * n, 64 * n + 64]) {
      assert(tones[start + 22 * n + 14] > tones[start + 42 * n + 48], 'No light gradient inside a block');
    }
  }
  // Inverted polarity: a raised continuous mortar web (210) surrounding recessed blocks (45).
  const invertedBlocks = scan((x, y) => x % 64 >= 6 && x % 64 < 57 && y % 64 >= 15 && y % 64 < 50 ? 45 : 210);
  const litInverted = run(flat, invertedBlocks, { volume: 100 });
  for (const start of [0, 64, 64 * n, 64 * n + 64]) {
    assert(litInverted[start + 22 * n + 14] > litInverted[start + 42 * n + 48], 'Inverted mortar web was not flipped');
  }
  // Nearly flat height map (hspan < 0.04, e.g. glazed tiles): segment blocks by step edges in tone.
  const nearlyFlatH = scan((x, y) => 127 + ((x + y) & 1));
  const litFlatH = run(blocks, nearlyFlatH, { volume: 100 });
  for (const start of [0, 64, 64 * n, 64 * n + 64]) {
    assert(litFlatH[start + 22 * n + 14] > litFlatH[start + 42 * n + 48], 'Nearly flat height map did not segment by step edges');
  }
  // Sparse 1/16 and 2/16 Bayer 4x4 dots must survive when painting is active (no post-Bayer isolated pixel wipe).
  // With 15 colors on flat plaster, band = 0.08 * 14 = 1.12 -> (0.12 - 0.5 + 0.48) / 0.96 = 0.104 (exact 2/16 Bayer band).
  const sparseBayer = run(flat, null, { profile: 'plaster', palette: palette.slice(0, 15), dither: 100, brush: 0, volume: 50 });
  let bayerDots = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const c = sparseBayer[y * n + x];
    let same = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && sparseBayer[((y + dy + n) % n) * n + (x + dx + n) % n] === c) same++;
    if (!same) bayerDots++;
  }
  assert.equal(bayerDots, (n / 4) * (n / 4) * 2, 'Sparse Bayer 4x4 dither dots were erased');
  // Strong dark ink strokes stay locked to an integer tone and are not chewed by Bayer dithering.
  const drop = scan(x => x < 16 ? 20 : x < 64 ? 220 : 120);
  const inkClean = run(drop, null, { ink: 100, dither: 0 });
  const inkDither = run(drop, null, { ink: 100, dither: 100, brush: 0 });
  const dropRaw = run(drop, null, { dither: 0 });
  let lockedMatches = 0, lockedTotal = 0;
  for (let y = 0; y < n; y++) {
    const i = y * n + 64;
    if (inkClean[i] <= dropRaw[i] - 4) {
      lockedTotal++;
      if (inkDither[i] === inkClean[i]) lockedMatches++;
    }
  }
  assert(lockedTotal > n * 0.3 && lockedMatches === lockedTotal, 'Strong dark ink contour was chewed by dithering');
  console.log('PASS individual block lighting (normal, inverted web, flat height), intact Bayer dots, and dither-locked ink');

  const face = scan((x, y) => 128 + 64 * Math.sin(y * Math.PI / 64));
  const pit = (x, y) => Math.min(255, Math.hypot(x - 64, y - 64) * 25);
  const center = 64 * n + 64, unlit = run(face, flat, {}), shaded = run(face, scan(pit), { ao: 100 });
  assert.deepEqual(run(face, flat, { ao: 100 }), unlit, 'AO darkened a plane');
  assert(shaded[center] < shaded[center + 8] && shaded[center + 8] < unlit[center + 8]);
  assert.equal(shaded[center + 24], unlit[center + 24]);
  const trough = scan((x, y) => 128 + 50 * Math.sin(y * Math.PI / 64) - (x > 60 && x < 68 ? 40 : 0));
  assert(run(trough, null, { ao: 100 })[center] < run(trough, null, {})[center], 'No tonal AO');
  const joint = scan(x => x < 25 ? 25 : x >= 64 && x < 65 ? 100 : 220);
  for (const painting of [noPaint, { strokes: 100, ink: 100, volume: 100 }]) {
    const ink = run(joint, scan(x => x > 60 && x < 68 ? 55 : 255), { grout: 100, ao: 100, brush: 100, dither: 100, ...painting });
    for (let x = 64; x < ink.length; x += n) assert(ink[x] === 0 && ink[x - 1] > 0 && ink[x + 1] > 0, 'Broken 1px grout');
  }
  console.log('PASS soft AO with height, sparse cavities, tonal fallback and independent 1px ink');

  const stripes = (x, y) => 128 + 60 * Math.sin((x + y) * Math.PI / 8) + 20 * Math.sin((x - y) * 2 * Math.PI / 5);
  const diagonal = scan(stripes), settings = { grain: 90, simplify: 85, grainAxis: 'local' };
  const variation = indices => {
    let sum = 0;
    for (let i = 0; i < indices.length - n; i++) sum += Math.abs(indices[i] - indices[i + n - 1]);
    return sum;
  };
  const local = variation(run(diagonal, null, settings));
  for (const grainAxis of ['x', 'y', 'auto']) assert(local < 0.5 * variation(run(diagonal, null, { ...settings, grainAxis })));
  assert.deepEqual(run(diagonal, null, { grainAxis: 'local', grain: 0 }), run(diagonal, null, {}));
  const shift = fn => scan((x, y) => fn((x + 9) % n, (y + 17) % n));
  const wrapped = { ...settings, grain: 65, simplify: 80, ao: 83 };
  const a = run(diagonal, scan(pit), wrapped), b = run(shift(stripes), shift(pit), wrapped);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++)
    assert.equal(b[y * n + x], a[((y + 17) % n) * n + (x + 9) % n], 'Local sampling did not wrap');
  console.log('PASS diagonal smoothing and periodic translation of local Kuwahara and AO');

  const material = presets.find(r => r.id === 'metal'), metal = material.palette;
  const rust = scan(x => x < n / 2 ? 50 : [230, 80, 10, 255]);
  for (let count = 8; count <= 16; count++) {
    const { palette: colors, splitAt: mid } = resizePalette(material, count);
    assert.equal(mid, Math.floor(count / 2));
    assert.deepEqual([colors.length, colors[0], colors[mid - 1], colors[mid], colors.at(-1)],
      [count, metal[0], metal[metal.length / 2 - 1], metal[metal.length / 2], metal.at(-1)]);
    const indices = run(rust, null, { profile: 'metal', palette: colors, splitAt: mid, grout: 30, brush: 100, dither: 100 });
    assert.equal(indices[center + 32], count - 1, 'Unused last tone of the secondary ramp');
    const original = run(rust, null, { profile: 'metal', palette: colors, brush: 0, ao: 0 });
    assert.equal(original[center + 32], 2 * mid - 1, 'Changed implicit legacy split');
    const painted = run(rust, null, { profile: 'metal', palette: colors, splitAt: mid, strokes: 100, ink: 100, volume: 100 });
    assert(painted.every((v, i) => v < count && (v < mid) === (i % n < n / 2)), 'Paint escaped its sub-ramp');
  }
  console.log('PASS all 8..16 ramp sizes, including odd split ramps');

  // 1. Directional cast shadows: real height step casts shadow to bottom-right (away from top-left light),
  //    never on top-left side, and never from flat height or dark albedo blotches alone.
  const midGrey = scan((x, y) => ((x + y) & 1) ? 140 : 142);
  const pitStep = scan((x, y) => x >= 32 && x < 96 && y >= 32 && y < 96 ? 40 : 220);
  const castWithH = run(midGrey, pitStep, { volume: 100 });
  const castFlatH = run(pitStep, flat, { volume: 100 });
  // Inside the pit near top-left wall (33, 33) receives cast shadow from the raised ledge; near bottom-right (94, 94) does not.
  assert(castWithH[33 * n + 33] < castWithH[94 * n + 94], 'Cast shadow did not darken lee side of height step');
  // Flat height map: dark albedo pit must not cast a lee-side shadow (top-left stays brighter than bottom-right).
  assert(castFlatH[33 * n + 33] >= castFlatH[94 * n + 94], 'Flat height triggered false cast shadow from dark albedo');
  // 2. Morphological sub-ramp cleanup removes 1px noise speckles and recalculates tone in the new sub-ramp.
  const noisyRust = scan((x, y) => {
    const isSpeck = Math.abs(x - 24) < 0.6 && Math.abs(y - 24) < 0.6;
    return (x < n / 2 && !isSpeck) ? 50 : [230, 80, 10, 255];
  });
  const cleanedMetal = run(noisyRust, null, { profile: 'metal', palette: metal, splitAt: 6, volume: 50 });
  assert(cleanedMetal[24 * n + 24] < 6, 'Morphological cleanup did not absorb 1px rust micro-island');
  // 3. Overpainting across sub-ramps on stone (tapered moss tufts) and curved metal (flow flakes) with odd splitAt.
  const stonePreset = presets.find(r => r.id === 'stone');
  const { palette: oddStone, splitAt: oddMid } = resizePalette(stonePreset, 15);
  const mossyEdge = scan((x, y) => y < 44 ? [55, 88, 30, 255] : [135, 132, 124, 255]);
  const mossyH = scan((x, y) => y < 44 ? 60 : Math.min(230, 75 + (y - 44) * 5));
  const stoneNoStroke = run(mossyEdge, mossyH, { profile: 'stone', palette: oddStone, splitAt: oddMid, volume: 60 });
  const stoneWithStroke = run(mossyEdge, mossyH, { profile: 'stone', palette: oddStone, splitAt: oddMid, volume: 60, strokes: 100 });
  assert(stoneWithStroke.every(v => v < oddStone.length), 'Stone overpaint exceeded odd splitAt palette bounds');
  let mossInvaded = 0;
  for (let i = 0; i < stoneWithStroke.length; i++) if (stoneNoStroke[i] < oddMid && stoneWithStroke[i] >= oddMid) mossInvaded++;
  assert(mossInvaded > 0, 'Stone moss overpainting did not advance across boundary');
  const wavyRust = scan((x, y) => {
    const streak = 24 * Math.sin(x * Math.PI / 4);
    const wave = x + 12 * Math.sin(y * Math.PI / 16);
    return ((wave + n) % n) < n / 2 ? Math.round(60 + streak) : [Math.round(215 + streak * 0.5), 80, 12, 255];
  });
  const { palette: oddMetal, splitAt: oddMetalMid } = resizePalette(material, 13);
  const metalNoStroke = run(wavyRust, null, { profile: 'metal', palette: oddMetal, splitAt: oddMetalMid, volume: 50 });
  const metalWithStroke = run(wavyRust, null, { profile: 'metal', palette: oddMetal, splitAt: oddMetalMid, volume: 50, strokes: 100 });
  assert(metalWithStroke.every(v => v < oddMetal.length), 'Metal overpaint exceeded odd splitAt palette bounds');
  let metalCrossed = 0;
  for (let i = 0; i < metalWithStroke.length; i++) if ((metalNoStroke[i] < oddMetalMid) !== (metalWithStroke[i] < oddMetalMid)) metalCrossed++;
  assert(metalCrossed > 0, 'Metal boundary overpainting did not cross diagonal flow boundary');
  // 4. Wood painting keeps dominant plank grain direction without barcode over-elongation.
  const woodPlanks = run(flat, null, { profile: 'wood', grain: 85, grainAxis: 'y', strokes: 85, ink: 55 });
  assert(flips(woodPlanks, 8, n) < 0.65 * flips(woodPlanks, 8, 1), 'Wood strokes lost dominant grain axis');
  console.log('PASS detail budgeting, cast shadows, sub-ramp cleanup/overpainting and wood refinement');

  // 5. L-corner removal on joints === 2 thins 2x2 diagonal/curved staircase elbows without breaking 8-connectivity.
  const atWrap = (x, y) => ((y + n) % n) * n + ((x + n) % n);
  const ring = scan((x, y) => x < 16 && y < 16 ? 25 : Math.abs(Math.hypot(x - 68, y - 68) - 34) < 1.15 ? 70 : 220);
  const ringLegacy = run(ring, null, { grout: 95 });
  const ringPainted = run(ring, null, { grout: 95, volume: 25 });
  const countLCorners = (arr, tone) => {
    let total = 0;
    for (let y = 20; y < n; y++) for (let x = 20; x < n; x++) {
      if (arr[atWrap(x, y)] !== tone) continue;
      const l = arr[atWrap(x - 1, y)] === tone, r = arr[atWrap(x + 1, y)] === tone;
      const u = arr[atWrap(x, y - 1)] === tone, d = arr[atWrap(x, y + 1)] === tone;
      if (l !== r && u !== d) {
        const cx = r ? 1 : -1, cy = d ? 1 : -1;
        if (arr[atWrap(x + cx, y + cy)] !== tone && arr[atWrap(x - cx, y - cy)] !== tone) total++;
      }
    }
    return total;
  };
  assert(countLCorners(ringLegacy, 0) >= 100, 'Expected staircase L-corners on unpainted curved/diagonal joint');
  assert(countLCorners(ringPainted, 0) <= 6, 'L-corners were not thinned on painted curved/diagonal contour');
  let contourTotal = 0, firstStroke = -1;
  for (let y = 20; y < n; y++) for (let x = 20; x < n; x++) {
    const i = y * n + x;
    if (ringPainted[i] === 0) {
      if (firstStroke < 0) firstStroke = i;
      contourTotal++;
    }
  }
  assert(contourTotal >= 150, 'Curved/diagonal contour vanished');
  const seenDiag = new Uint8Array(n * n), diagQueue = [firstStroke];
  seenDiag[firstStroke] = 1;
  for (let head = 0; head < diagQueue.length; head++) {
    const cur = diagQueue[head], cx = cur % n, cy = (cur - cx) / n;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) if (ox || oy) {
      const nx1 = cx + ox, ny1 = cy + oy;
      if (nx1 < 20 || ny1 < 20 || nx1 >= n || ny1 >= n) continue;
      const q = ny1 * n + nx1;
      if (ringPainted[q] === 0 && !seenDiag[q]) { seenDiag[q] = 1; diagQueue.push(q); }
    }
  }
  assert.equal(diagQueue.length, contourTotal, 'L-corner removal broke 8-neighbor connectivity of diagonal contour');

  // 6. Selective palette-based corner AA softens long high-contrast steps on tile without leaving the sub-ramp.
  const tilePreset = presets.find(r => r.id === 'tile'), tilePal = tilePreset.palette;
  const longSteps = scan((x, y) => y < 48 + (Math.floor(x / 8) % 4) ? [23, 44, 76, 255] : [236, 230, 205, 255]);
  const stepDry = stylize(longSteps, null, { size: n, profile: 'tile', palette: tilePal, simplify: 0, relief: 0, dither: 0 }).indices;
  const stepAA = stylize(longSteps, null, { size: n, profile: 'tile', palette: tilePal, simplify: 0, relief: 0, dither: 0, volume: 20 }).indices;
  assert(stepAA.every(v => v >= 0 && v < tilePal.length), 'Corner AA produced out-of-palette index');
  let dryMid = 0, aaMid = 0;
  for (let y = 46; y <= 53; y++) for (let x = 0; x < n; x++) {
    if (stepDry[y * n + x] >= 2 && stepDry[y * n + x] <= 5) dryMid++;
    if (stepAA[y * n + x] >= 2 && stepAA[y * n + x] <= 5) aaMid++;
  }
  assert.equal(dryMid, 0, 'Unpainted step unexpectedly had intermediate AA tones');
  assert(aaMid >= 12, 'Selective corner AA did not soften high-contrast long steps in tile');

  // 7. Painterly charcoal clusters reduce 1x1 dither islands when painting && brush > 0 && dither > 0
  //    while preserving sparseBayer (brush: 0) and { strokes: 100, brush: 100, dither: 0 }.
  const isolated8 = arr => {
    let iso = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const c = arr[atWrap(x, y)];
      let same = 0;
      for (let oy = -1; oy <= 1 && !same; oy++) for (let ox = -1; ox <= 1; ox++)
        if ((ox || oy) && arr[atWrap(x + ox, y + oy)] === c) same = 1;
      if (!same) iso++;
    }
    return iso;
  };
  const smoothWave = scan((x, y) => 128 + 26 * Math.sin(x * Math.PI / 64) + 18 * Math.cos(y * Math.PI / 64));
  const waveOpts = { palette: palette.slice(0, 8), volume: 35 };
  const waveBayer = run(smoothWave, flat, { ...waveOpts, dither: 55, brush: 0 });
  const waveCluster = run(smoothWave, flat, { ...waveOpts, dither: 55, brush: 85 });
  const waveNoDither = run(smoothWave, flat, { ...waveOpts, dither: 0, brush: 85 });
  assert(isolated8(waveBayer) >= 200, 'Expected isolated 1x1 Bayer dots when brush is 0');
  assert(isolated8(waveCluster) < isolated8(waveBayer) * 0.05, 'Painterly clusters did not reduce 1x1 dither islands');
  assert(waveCluster.some((v, i) => v !== waveNoDither[i]), 'Painterly charcoal dithering produced no transition marks');
  assert.equal(isolated8(sparseBayer), (n / 4) * (n / 4) * 2, 'Sparse Bayer 4x4 dots broken by cluster logic');
  assert.deepEqual(run(field, flat, { profile: 'brick', strokes: 100, brush: 100, dither: 0 }), marks, 'Zero-dither brush bypass broken');
  console.log('PASS L-corner thinning with 8-connectivity, selective tile corner AA, and painterly charcoal clusters');

  // The lit shoulder of a transposed height step is symmetric at 45 degrees, but
  // the y-directed slope must become brighter with the shared top-left light.
  const step = t => t >= n / 4 && t < 3 * n / 4 ? 190 : 45;
  const stepX = scan(x => step(x)), stepY = scan((x, y) => step(y));
  const shoulderX = 64 * n + 30, shoulderY = 30 * n + 64;
  assert.equal(run(flat, stepX, { relief: 65 })[shoulderX], run(flat, stepY, { relief: 65 })[shoulderY]);
  const sharedLight = { relief: 65, unifiedLight: true };
  const litX = run(flat, stepX, sharedLight), litY = run(flat, stepY, sharedLight);
  assert(litY[shoulderY] > litX[shoulderX] && litX[shoulderX] > litX[64 * n + 28], 'Relief did not align to the shared light');

  const unifiedBlocks = { volume: 100, unifiedLight: true, heightPolarity: 'normal' };
  const litUnified = run(flat, blocks, unifiedBlocks);
  const wrappedUnified = run(flat, scan((x, y) => pieces((x + 29) % n, (y + 22) % n)), unifiedBlocks);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++)
    assert.equal(wrappedUnified[y * n + x], litUnified[((y + 22) % n) * n + (x + 29) % n], 'Unified light split a wrapped block');
  console.log('PASS unified relief direction and periodic block lighting');

  const uneven = scan((x, y) => 64 + x + y * 0.5 + 40 * Math.sin(y * Math.PI / 14));
  const stitched = { dither: 100, seamless: true };
  const periodic = run(uneven, null, { ...stitched, seamlessMode: 'periodic' });
  const legacy = run(uneven, null, stitched);
  assert(periodic.subarray(0, n).some((v, x) => v !== periodic[(n - 1) * n + x]), 'Periodic mode duplicated the first row');
  assert(periodic.some((v, i) => i % n === n - 1 && v !== periodic[i - n + 1]), 'Periodic mode duplicated the first column');
  const copied = periodic.slice();
  for (let y = 0; y < n; y++) copied[y * n + n - 1] = copied[y * n];
  copied.set(copied.subarray(0, n), (n - 1) * n);
  assert.deepEqual(copied, legacy, 'Periodic mode changed more than the final border copy');
  const rawEdges = run(uneven, null, { dither: 100 });
  assert.notDeepEqual(periodic, rawEdges, 'Periodic mode skipped the early edge blend');
  assert.deepEqual(run(uneven, null, { dither: 100, seamlessMode: 'periodic' }), rawEdges, 'Periodic mode enabled seamless implicitly');
  console.log('PASS periodic seamless keeps edge blending but does not duplicate either border');
}
