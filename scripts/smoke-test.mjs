import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { chromium } from '@playwright/test';
import sharp from 'sharp';
import { unzipSync } from 'fflate';
import { createServer, preview } from 'vite';
import { decodeFile, encodeTile } from '../pipeline/cli.mjs';
import { artStylePatch, isPalette, normalizeRecipe, PAINTED_PALETTES, paletteVariantPatch, periodicNoise, resizePalette, stylize } from '../pipeline/engine.mjs';
import { checkGpl, checkMosaic, checkPng, sha256 } from './check-output.mjs';

const localServer = { host: '127.0.0.1', port: 0, open: false };
let built;
await fs.mkdir('artifacts', { recursive: true });
const results = [];
const pass = (name) => { results.push(name); console.log('PASS', name); };
const artDefaults = { edgeWear: 0, pieceVariation: 0, pieceVariationRamps: 4, kuwaharaMode: 'legacy', brushMode: 'legacy', valueGrouping: 0 };

async function checkArtDirection(scan, n) {
  const palette = Array.from({ length: 16 }, (_, i) => '#' + i.toString(16).repeat(6));
  const base = { profile: 'plaster', size: n, palette, relief: 0, simplify: 0, dither: 0, seamlessMode: 'periodic' };
  const run = (rgb, height, options) => stylize(rgb, height, { ...base, ...options });
  const flat = scan(() => 128);
  const ridge = t => t >= 12 && t < 40 ? 205 : 55;
  const ridgeX = scan(x => ridge(x));
  const wear = { edgeWear: 100, heightPolarity: 'normal', unifiedLight: true };
  const matte = run(flat, ridgeX, {}).indices, worn = run(flat, ridgeX, wear).indices;
  const row = 22 * n;
  assert(worn[row + 13] > worn[row + 38] && worn[row + 38] > matte[row + 38], 'Lit convex shoulders did not brighten more than the lee side');
  for (const x of [10, 25, 41]) assert.equal(worn[row + x], matte[row + x], 'Wear changed a concave or flat pixel');
  assert(worn.every((tone, i) => tone >= matte[i]), 'Wear darkened a tone');
  const ridgeY = scan((_, y) => ridge(y));
  const brightness = indices => indices.reduce((sum, tone) => sum + tone, 0);
  assert(brightness(run(flat, ridgeY, wear).indices) > brightness(worn), 'Wear ignored the Y-biased unified light');
  const legacyWear = { ...wear, unifiedLight: false };
  assert.equal(brightness(run(flat, ridgeX, legacyWear).indices), brightness(run(flat, ridgeY, legacyWear).indices));
  assert.deepEqual(run(flat, scan(x => 255 - ridge(x)), { ...wear, heightPolarity: 'inverted' }).indices, worn);
  for (const height of [flat, null]) assert.deepEqual(run(ridgeX, height, wear), run(ridgeX, height, {}));
  const shallowBrick = scan(x => x >= 12 && x < 13 ? 210 : 128);
  const fallback = { ...wear, profile: 'brick', flatBrickFallback: true };
  assert.deepEqual(run(ridgeX, shallowBrick, fallback), run(ridgeX, null, fallback), 'Wear ignored the flat-brick fallback');

  const notch = scan(x => x < 7 ? 25 : x >= 13 && x < 14 ? 105 : 220);
  const bare = run(notch, ridgeX, {}).indices, bareWorn = run(notch, ridgeX, wear).indices;
  const joint = run(notch, ridgeX, { grout: 100 }).indices;
  const jointWorn = run(notch, ridgeX, { ...wear, grout: 100 }).indices;
  assert(bareWorn[row + 13] > bare[row + 13], 'Fixture does not put the joint on a convex shoulder');
  for (let y = 0; y < n; y++) {
    const i = y * n + 13;
    assert.equal(joint[i], 0, 'Expected a solid one-pixel joint');
    assert.equal(jointWorn[i], joint[i], 'Wear lifted the protected joint');
  }
  const moss = scan((_, y) => y < n / 2 ? [48, 83, 33, 255] : [155, 150, 140, 255]);
  const split = { profile: 'stone', palette: palette.slice(0, 15), splitAt: 7, volume: 60 };
  const mossBase = run(moss, ridgeX, { ...split, ...wear, edgeWear: 0 }).indices;
  const mossWorn = run(moss, ridgeX, { ...split, ...wear }).indices;
  assert(mossWorn.some((tone, i) => tone > mossBase[i]));
  assert(mossWorn.every((tone, i) => (tone < 7) === (mossBase[i] < 7) && tone < 15), 'Wear escaped an odd sub-ramp');
  pass('Convex edge wear follows the light and height polarity without lifting flat surfaces, locked joints or another sub-ramp');

  const piece = (x, y) => {
    const i = Math.floor(x / 16) + 4 * Math.floor(y / 16), u = x % 16, v = y % 16;
    return u >= 2 && u < 11 + i % 5 && v >= 2 && v < 12 + (i * 3) % 4 ? 1 + i : 0;
  };
  const color = (x, y) => piece(x, y) ? 120 + piece(x, y) * 6 : 71;
  const height = (x, y) => piece(x, y) ? 140 + piece(x, y) * 5 : 31;
  const dx = 11, dy = 19;
  const shift = fn => scan((x, y) => fn((x + dx) % n, (y + dy) % n));
  const shiftedIndex = i => ((Math.floor(i / n) + dy) % n) * n + (i % n + dx) % n;
  const grayPieces = scan(color), heights = scan(height);
  const modular = { pieceVariation: 100, heightPolarity: 'normal', splitMode: 'single' };
  for (const profile of ['brick', 'stone', 'wood']) for (const volume of [0, 60]) {
    const recipe = { ...modular, profile, volume };
    const neutral = run(grayPieces, heights, { ...recipe, pieceVariation: 0 });
    for (const pieceVariationRamps of [2, 4]) {
      const options = { ...recipe, pieceVariationRamps };
      const varied = run(grayPieces, heights, options);
      assert.deepEqual(varied, run(grayPieces, heights, options), `${profile}: unstable per-piece pigments`);
      const shifted = run(shift(color), shift(height), options);
      assert.deepEqual(shifted.palette, varied.palette);
      assert(shifted.indices.every((value, i) => value === varied.indices[shiftedIndex(i)]), `${profile}: a wrapped piece changed pigment`);
      assert.equal(varied.palette.length, palette.length * pieceVariationRamps);
      assert.deepEqual(varied.palette.slice(0, palette.length), palette);
      assert.equal(new Set(varied.indices.map(i => Math.floor(i / palette.length))).size, pieceVariationRamps);
      assert(varied.indices.every((value, i) => value % palette.length === neutral.indices[i]), `${profile}: pigment changed tone selection`);
      if (profile === 'stone' && volume === 0) {
        const { pixels, colors } = await checkPng(await encodeTile(varied.pixels, { size: n, palette: varied.palette }), { size: n, palette: varied.palette });
        assert.equal(colors, varied.usedColors);
        assert(pixels.equals(Buffer.from(varied.pixels)) && colors > neutral.usedColors && colors <= palette.length * pieceVariationRamps);
        assert(pixels.some((value, i) => i % 4 === 0 && value !== pixels[i + 2]), 'Neutral gray stone did not gain chroma');
      }
    }
  }
  for (const profile of ['metal', 'plaster', 'tile']) {
    const options = { ...modular, profile, volume: 60 };
    assert.deepEqual(run(grayPieces, heights, options), run(grayPieces, heights, { ...options, pieceVariation: 0 }), `${profile}: spurious sister ramps`);
  }
  assert.deepEqual(run(flat, flat, { ...modular, profile: 'brick' }), run(flat, flat, { ...modular, profile: 'brick', pieceVariation: 0 }));
  pass('2/4 sister ramps preserve tones, assign chroma even to gray stone, and wrap deterministically in brick, stone and wood only');

  const folds = (x, y) => [131 + 42 * Math.sin(x * Math.PI / 8) + 26 * Math.cos((x + y) * Math.PI / 8),
    131 + 46 * Math.sin((x - y) * Math.PI / 8), 119 + 61 * Math.cos(y * Math.PI / 4), 255];
  const pattern = scan(folds);
  for (const grainAxis of ['x', 'local']) {
    const options = { grainAxis, grain: 74, simplify: 90, paletteMode: 'extract' };
    const legacy = run(pattern, null, options);
    assert.deepEqual(run(pattern, null, { ...options, kuwaharaMode: 'legacy' }), legacy);
    const soft = { ...options, kuwaharaMode: 'soft4' };
    const blended = run(pattern, null, soft);
    assert.deepEqual(run(pattern, null, soft), blended);
    assert.notDeepEqual(blended.indices, legacy.indices, `${grainAxis}: weights did not change the filter`);
    const shifted = run(shift(folds), null, soft);
    assert.deepEqual(shifted.palette, blended.palette);
    assert(shifted.indices.every((value, i) => value === blended.indices[shiftedIndex(i)]), `${grainAxis}: blending broke periodicity`);
    assert(blended.usedColors >= 8 && blended.indices.every(v => v < blended.palette.length));
    for (const hex of blended.palette) assert.match(hex, /^#[0-9a-f]{6}$/);
    assert.deepEqual(run(flat, null, soft), run(flat, null, { ...options, kuwaharaMode: 'legacy' }), 'Flat windows must give a finite, unchanged mean');
  }
  pass('soft4 gives finite deterministic output and wraps the same axial and rotated windows; legacy stays exact');
}

async function checkCliStyles() {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'texellab-styles-'));
  const exec = promisify(execFile), recipeFile = path.join(dir, 'recipe.json'), png = path.join(dir, 'illustrated.png');
  const readRecipe = async () => JSON.parse(await fs.readFile(recipeFile, 'utf8'));
  const run = (id, ...args) => exec(process.execPath, ['pipeline/cli.mjs', '--input', `public/materials/${id}/original.jpg`,
    '--height', `public/materials/${id}/height.jpg`, '--preset', id, '--size', '128', '--out', dir, ...args]);
  const shared = { heightPolarity: 'auto', unifiedLight: true, kuwaharaMode: 'soft4' };
  const cases = [
    ['quake', 'brick', 'extract', { ...shared, ink: 48, dither: 14, edgeWear: 15, pieceVariation: 0, hueShift: 25 }],
    ['bof3', 'tile', 'profile', { ink: 32, dither: 0, kuwaharaMode: 'legacy', edgeWear: 0, pieceVariation: 0 }],
    ['warcraft3', 'wood', 'extract', { ...shared, ink: 42, dither: 8, edgeWear: 45, pieceVariation: 25, pieceVariationRamps: 4, hueShift: 65,
      flatBrickFallback: true, seamlessMode: 'periodic', brickToneMode: 'balanced', smoothNoise: true }],
    ['guache', 'metal', 'profile', { ...shared, ink: 37, dither: 8, splitAt: 6 }],
    ['guache', 'stone', 'extract', { ...shared, ink: 46, dither: 12, splitAt: 8 }],
  ];
  try {
    for (const [style, id, paletteMode, expected] of cases) {
      const started = performance.now();
      await run(id, '--style', style, '--palette-mode', paletteMode);
      const ms = performance.now() - started;
      const saved = await readRecipe();
      assert.equal(saved.paletteMode, paletteMode);
      for (const [key, value] of Object.entries(expected)) assert.equal(saved[key], value, `${style}: wrong ${key}`);
      const [rgb, height] = await studyInputs(saved);
      const result = stylize(rgb, height, saved);
      const checked = await checkPng(png, { size: saved.size, palette: result.palette });
      assert.equal(checked.sha256Rgba, sha256(result.pixels));
      assert(checked.colors >= 4 && checked.colors === result.usedColors);
      checkGpl(await fs.readFile(path.join(dir, 'palette.gpl')), result.palette);
      await checkMosaic(path.join(dir, 'mosaic.png'), checked.pixels, saved);
      await run(id, '--recipe', recipeFile);
      assert.equal(sha256(await fs.readFile(png)), checked.sha256Png, 'Style JSON did not reproduce the PNG');
      pass(`CLI --style ${style}: ${saved.size}px, ${checked.colors} colors, ${ms.toFixed(1)} ms including decode and export`);
    }
    await run('brick', '--style', 'warcraft3', '--edge-wear', '18.5', '--piece-variation', '31', '--piece-variation-ramps', '2',
      '--kuwahara-mode', 'legacy', '--ink', '60', '--hue-shift', '20');
    const overrides = await readRecipe();
    assert.deepEqual([overrides.edgeWear, overrides.pieceVariation, overrides.pieceVariationRamps, overrides.kuwaharaMode, overrides.ink, overrides.hueShift],
      [18.5, 31, 2, 'legacy', 60, 20]);
    const [rgb, height] = await studyInputs(overrides), output = stylize(rgb, height, overrides);
    assert.equal(output.palette.length, 2 * overrides.palette.length, 'Compact ramp flag did not reach the exported PNG');
    await checkPng(png, { size: overrides.size, palette: output.palette });
    for (const flags of [['--style', 'bad'], ['--style'], ['--edge-wear', '101'], ['--edge-wear', ''],
      ['--piece-variation', '-1'], ['--piece-variation'], ['--piece-variation-ramps', '3'], ['--kuwahara-mode', 'soft']])
      await assert.rejects(run('brick', ...flags), /Invalid/);
    pass('Art-direction CLI flags validate and override the shortcut without changing the base ramp');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

// Guache is the only shortcut that replaces the ramp, and never over an extracted one.
async function checkGuacheStyle() {
  const presets = JSON.parse(await fs.readFile('pipeline/presets.json', 'utf8'));
  const shared = { kuwaharaMode: 'soft4', brushMode: 'residual', valueGrouping: 50, heightPolarity: 'auto', unifiedLight: true,
    flatBrickFallback: true, seamlessMode: 'periodic', smoothNoise: true, edgeWear: 20, pieceVariation: 0 };
  const inkDither = { brick: [48, 9], stone: [46, 12], wood: [42, 8], metal: [37, 8], tile: [32, 0], plaster: [36, 4], generic: [44, 8] };
  for (const [profile, [ink, dither]] of Object.entries(inkDither)) {
    // Exact keys: brickToneMode, for one, must stay out of the patch.
    assert.deepEqual(artStylePatch({ profile, paletteMode: 'extract' }, 'guache'), { ink, dither, ...shared }, `${profile}: wrong extract patch`);
    const ramp = PAINTED_PALETTES[profile] ? paletteVariantPatch(profile, 'painted') : {};
    for (const paletteMode of ['profile', undefined])
      assert.deepEqual(artStylePatch({ profile, paletteMode }, 'guache'), { ink, dither, ...shared, ...ramp }, `${profile}: wrong profile patch`);
  }

  const dir = await fs.mkdtemp(path.join(tmpdir(), 'texellab-guache-'));
  const exec = promisify(execFile), input = path.join(dir, 'input.json');
  const run = async (id, ...args) => {
    await exec(process.execPath, ['pipeline/cli.mjs', '--input', `public/materials/${id}/original.jpg`,
      '--height', `public/materials/${id}/height.jpg`, '--preset', id, '--size', '64', '--out', dir, ...args]);
    return JSON.parse(await fs.readFile(path.join(dir, 'recipe.json'), 'utf8'));
  };
  const ramp = ({ palette, splitAt = 0, paletteMode = 'profile' }) => ({ palette, splitAt, paletteMode });
  try {
    for (const id of ['stone', 'brick']) {
      const preset = presets.find(p => p.id === id), extract = { ...ramp(preset), paletteMode: 'extract' };
      assert.deepEqual(ramp(await run(id, '--style', 'guache')), paletteVariantPatch(id, 'painted'));
      const flagged = await run(id, '--style', 'guache', '--palette-mode', 'extract');
      assert.deepEqual([ramp(flagged), flagged.brushMode], [extract, 'residual'], `${id}: --palette-mode extract stored the painted ramp`);
      const edited = { ...preset, ...resizePalette(preset, 10), paletteMode: 'extract', hueShift: 35, brickToneMode: 'balanced' };
      await fs.writeFile(input, JSON.stringify(edited));
      const replayed = await run(id, '--recipe', input, '--style', 'guache');
      assert.deepEqual([ramp(replayed), replayed.brushMode, replayed.hueShift, replayed.brickToneMode], [ramp(edited), 'residual', 35, 'balanced'],
        `${id}: --recipe in extract mode lost its ramp`);
      const kept = await run(id, '--style', 'guache', '--palette-variant', 'default');
      assert.deepEqual([ramp(kept), kept.brushMode], [ramp(preset), 'residual'], `${id}: --palette-variant default did not override the shortcut`);
    }
    await fs.writeFile(input, JSON.stringify({ ...presets[0], id: 'generic', profile: 'generic' }));
    const generic = await run('brick', '--recipe', input, '--style', 'guache');
    assert.deepEqual([generic.ink, generic.dither, generic.palette], [44, 8, presets[0].palette], 'Unknown profile did not use the generic guache');
    await assert.rejects(run('brick', '--style', 'bad'), /Invalid --style: expected quake, bof3, warcraft3 or guache/);

    // No preset is seamless, so the periodic mode only shows with the seam on.
    const sewn = await run('brick', '--style', 'guache', '--seamless');
    assert.deepEqual([sewn.seamless, sewn.seamlessMode], [true, 'periodic']);
    const { pixels } = await checkPng(path.join(dir, 'illustrated.png'), sewn);
    const [rgb, height] = await studyInputs(sewn), n = sewn.size;
    const legacy = stylize(rgb, height, { ...sewn, seamlessMode: 'legacy' }).pixels;
    const open = stylize(rgb, height, { ...sewn, seamless: false }).pixels;
    const same = (a, b) => Buffer.from(a.buffer, a.byteOffset, a.length).equals(Buffer.from(b.buffer, b.byteOffset, b.length));
    const firstRowCopied = p => same(p.subarray(0, n * 4), p.subarray((n - 1) * n * 4));
    assert(!same(pixels, open), '--seamless had no effect with guache');
    assert(firstRowCopied(legacy) && !firstRowCopied(pixels), 'Guache duplicated the border with --seamless');
    pass('Guache patch per profile, painted ramp with its splitAt, untouched extract ramp via --palette-mode and --recipe, generic fallback, --palette-variant default and --seamless');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

// Opt-in painted upgrades: brushMode "residual", valueGrouping and the painted alternative palettes.
async function checkPaintedUpgrades() {
  const presets = JSON.parse(await fs.readFile('pipeline/presets.json', 'utf8'));
  const brickPreset = presets.find(p => p.id === 'brick');
  const makeScan = side => fn => {
    const w2 = side * 2, data = new Uint8ClampedArray(w2 * w2 * 4);
    for (let y = 0; y < w2; y++) for (let x = 0; x < w2; x++) {
      const c = fn(x / 2, y / 2);
      data.set(typeof c === 'number' ? [c, c, c, 255] : c, (y * w2 + x) * 4);
    }
    return data;
  };
  const hash = (x, y) => {
    let h = Math.imul(Math.floor(x) * 374761393 + Math.floor(y) * 668265263, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  // Periodic running-bond brick with speckled faces (the "pontinhos") and a recessed mortar web.
  const n = 256, scan = makeScan(n), courses = 8, ch = n / courses, cw = n / 4;
  const cellOf = (x, y) => {
    const row = Math.floor(y / ch), bx = (x + (row & 1) * cw * 0.5) % n;
    const ly = y % ch, lx = bx % cw;
    const mortar = ly < 3 || lx < 3;
    const inner = ly >= 6 && ly < ch - 3 && lx >= 6 && lx < cw - 3;
    return { row, col: Math.floor(bx / cw), mortar, inner };
  };
  const brickColor = (x, y) => {
    const { row, col, mortar } = cellOf(x, y);
    const speck = (hash(x * 2, y * 2) - 0.5) * 46, wave = 10 * Math.sin(x * Math.PI / 16) * Math.cos(y * Math.PI / 32);
    if (mortar) return [64 + speck * 0.2, 58 + speck * 0.2, 54 + speck * 0.2, 255];
    const tone = ((row * 7 + col * 13) % 5) / 4;
    return [150 + tone * 40 + speck + wave, 96 + tone * 22 + speck * 0.6 + wave, 70 + tone * 14 + speck * 0.4, 255];
  };
  const brickHeight = (x, y) => cellOf(x, y).mortar ? 30 : 170 + 40 * ((cellOf(x, y).row * 3 + cellOf(x, y).col) % 3) / 2;
  const rgb = scan(brickColor), height = scan(brickHeight);
  const faceInner = new Uint8Array(n * n), mortarCore = new Uint8Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const c = cellOf(x, y), ly = y % ch, bx = (x + (c.row & 1) * cw * 0.5) % n, lx = bx % cw;
    faceInner[y * n + x] = c.inner ? 1 : 0;
    mortarCore[y * n + x] = (ly === 1 || lx === 1) ? 1 : 0;
  }
  const base = { ...brickPreset, size: n, heightPolarity: 'normal', seamlessMode: 'periodic' };
  const run = (opts, color = rgb, h = height) => stylize(color, h, { ...base, ...opts });
  const at = (x, y) => ((y + n) % n) * n + ((x + n) % n);
  // Pixels in 1-4 px same-index components (4-connected, wrapped) and index changes between face neighbors.
  const islandShare = (idx, region) => {
    const seen = new Uint8Array(n * n), queue = new Int32Array(n * n);
    let small = 0, total = 0;
    for (let start = 0; start < n * n; start++) {
      if (seen[start]) continue;
      let size = 1, inside = region[start];
      seen[start] = 1; queue[0] = start;
      for (let head = 0; head < size; head++) {
        const i = queue[head], x = i % n, y = (i - x) / n;
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const q = at(x + dx, y + dy);
          if (!seen[q] && idx[q] === idx[start]) { seen[q] = 1; queue[size++] = q; inside += region[q]; }
        }
      }
      total += inside;
      if (size <= 4) small += inside;
    }
    return 100 * small / Math.max(1, total);
  };
  const faceNoise = idx => {
    let changes = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (!faceInner[i]) continue;
      if (faceInner[at(x + 1, y)] && idx[at(x + 1, y)] !== idx[i]) changes++;
      if (faceInner[at(x, y + 1)] && idx[at(x, y + 1)] !== idx[i]) changes++;
    }
    return changes;
  };
  // Wrap seam vs interior boundaries with the same brick geometry (every course and every brick):
  // a periodic tile gives ~1, a seam in the 3x3 mosaic gives much more.
  const seamRatio = pixels => {
    const d = (i, j) => Math.abs(pixels[i * 4] - pixels[j * 4]) + Math.abs(pixels[i * 4 + 1] - pixels[j * 4 + 1]) + Math.abs(pixels[i * 4 + 2] - pixels[j * 4 + 2]);
    let seam = 0, inner = 0, rows = 0;
    for (let k = 0; k < n; k++) seam += d((n - 1) * n + k, k) + d(k * n + n - 1, k * n);
    for (let b = ch; b < n; b += ch, rows++) for (let k = 0; k < n; k++) inner += d((b - 1) * n + k, b * n + k);
    let cols = 0, innerCols = 0;
    for (let b = cw; b < n; b += cw, cols++) for (let k = 0; k < n; k++) innerCols += d(k * n + b - 1, k * n + b);
    return seam / Math.max(1, inner / rows + innerCols / cols);
  };

  // 1. brushMode "residual".
  const legacy = run({});
  assert.deepEqual(run({ brushMode: 'legacy' }), legacy, 'Explicit legacy brush mode changed the output');
  const t0 = performance.now();
  const residual = run({ brushMode: 'residual' });
  const residualMs = performance.now() - t0;
  assert.deepEqual(run({ brushMode: 'residual' }), residual, 'Residual brush is not deterministic');
  assert.notDeepEqual(residual.indices, legacy.indices, 'Residual brush had no effect');
  assert(residual.indices.every(v => v >= 0 && v < base.palette.length), 'Residual brush escaped [0, top]');
  assert.deepEqual(run({ brushMode: 'residual', strokes: 0 }), run({ strokes: 0 }), 'Residual mode acted without strokes');
  assert.deepEqual(run({ brushMode: 'residual', paintingMode: 'off' }), run({ paintingMode: 'off' }), 'Residual mode acted with painting off');
  const legacySeam = seamRatio(legacy.pixels), residualSeam = seamRatio(residual.pixels);
  assert(residualSeam < 1.5 && residualSeam <= legacySeam * 1.25 + 0.1, `Residual brush opened a 3x3 seam (${residualSeam.toFixed(2)} vs ${legacySeam.toFixed(2)})`);
  const islands = { legacy: islandShare(legacy.indices, faceInner), residual: islandShare(residual.indices, faceInner) };
  const noise = { legacy: faceNoise(legacy.indices), residual: faceNoise(residual.indices) };
  assert(islands.residual < islands.legacy, `Residual brush did not reduce face islands (${islands.residual.toFixed(2)}% vs ${islands.legacy.toFixed(2)}%)`);
  assert(noise.residual < noise.legacy, `Residual brush did not reduce internal face noise (${noise.residual} vs ${noise.legacy})`);
  // Same picture without dithering: the wash itself must leave cleaner planes.
  const dry = { dither: 0 };
  const dryLegacy = run(dry).indices, dryResidual = run({ ...dry, brushMode: 'residual' }).indices;
  assert(faceNoise(dryResidual) < faceNoise(dryLegacy), 'Residual wash did not clean the undithered faces');

  // Periodicity: a wrapped input gives the wrapped output of the same marks on all four tile edges.
  const shift = fn => scan((x, y) => fn((x + n / 2) % n, (y + n / 2) % n));
  const half = run({ brushMode: 'residual', seamless: false }, shift(brickColor), shift(brickHeight));
  assert(seamRatio(half.pixels) < 1.5, 'Residual brush is not periodic across the tile boundary');

  // Sub-ramps and solid joints (128 px fixtures shared with checkEffects()).
  const m = 128, scan128 = makeScan(m);
  const gray = Array.from({ length: 16 }, (_, i) => '#' + i.toString(16).repeat(6));
  const plain = (color, h, opts) => stylize(color, h, { size: m, profile: 'plaster', palette: gray, relief: 0, simplify: 0, dither: 0, ...opts }).indices;
  const joint = scan128(x => x < 25 ? 25 : x >= 64 && x < 65 ? 100 : 220), jointH = scan128(x => x > 60 && x < 68 ? 55 : 255);
  const paintAll = { grout: 100, ao: 100, brush: 100, dither: 100, strokes: 100, ink: 100, volume: 100 };
  const jLegacy = plain(joint, jointH, paintAll), jResidual = plain(joint, jointH, { ...paintAll, brushMode: 'residual' });
  for (let x = 64; x < jResidual.length; x += m) {
    assert(jResidual[x] === 0 && jResidual[x - 1] > 0 && jResidual[x + 1] > 0, 'Residual brush broke the 1px grout');
    assert.equal(jResidual[x], jLegacy[x], 'Residual brush changed a joints === 2 pixel');
  }
  const metal = presets.find(r => r.id === 'metal');
  const rust = scan128(x => x < m / 2 ? 50 : [230, 80, 10, 255]);
  for (const count of [12, 13]) {
    const { palette: colors, splitAt: mid } = resizePalette(metal, count);
    const painted = plain(rust, null, { profile: 'metal', palette: colors, splitAt: mid, strokes: 100, ink: 100, volume: 100, brushMode: 'residual' });
    assert(painted.every((v, i) => v < count && (v < mid) === (i % m < m / 2)), 'Residual paint escaped its sub-ramp');
  }
  const woodPlanks = plain(scan128(() => 0), null, { profile: 'wood', grain: 85, grainAxis: 'y', strokes: 85, ink: 55, brushMode: 'residual' });
  let along = 0, across = 0;
  for (let y = 8; y < 56; y++) for (let x = 0; x < m - 1; x++) {
    if (woodPlanks[y * m + x] !== woodPlanks[(y + 1) * m + x]) along++;
    if (woodPlanks[y * m + x] !== woodPlanks[y * m + x + 1]) across++;
  }
  assert(along <= 0.65 * across || along + across === 0, 'Residual wood strokes lost the fiber direction');
  pass(`brushMode residual: deterministic, periodic (seam ${residualSeam.toFixed(2)}x vs ${legacySeam.toFixed(2)}x), clamped, joints === 2 intact; face islands ${islands.residual.toFixed(2)}% vs ${islands.legacy.toFixed(2)}%, face noise ${noise.residual} vs ${noise.legacy}; ${residualMs.toFixed(1)} ms at ${n}px`);

  // 2. valueGrouping.
  const top = base.palette.length - 1;
  const stats = idx => {
    const counts = new Array(top + 1).fill(0);
    let faces = 0, extreme = 0, mortarDark = 0, mortarTotal = 0;
    for (let i = 0; i < n * n; i++) {
      if (mortarCore[i]) { mortarTotal++; if (idx[i] <= 1) mortarDark++; }
      if (!faceInner[i]) continue;
      faces++; counts[idx[i]]++;
      if (idx[i] === 0 || idx[i] === top) extreme++;
    }
    const dominant = counts.slice(1, top).sort((a, b) => b - a).slice(0, 3).reduce((a, b) => a + b, 0);
    return { extreme: 100 * extreme / faces, dominant: 100 * dominant / faces, mortar: 100 * mortarDark / mortarTotal };
  };
  for (const brushMode of ['legacy', 'residual']) {
    const plainRun = run({ brushMode });
    assert.deepEqual(run({ brushMode, valueGrouping: 0 }), plainRun, 'valueGrouping 0 is not inert');
    const grouped = run({ brushMode, valueGrouping: 70 });
    assert.deepEqual(run({ brushMode, valueGrouping: 70 }), grouped, 'valueGrouping is not deterministic');
    assert(grouped.indices.every(v => v >= 0 && v <= top));
    const before = stats(plainRun.indices), after = stats(grouped.indices);
    assert(after.extreme < before.extreme * 0.8, `${brushMode}: grouping kept the extremes (${after.extreme.toFixed(2)}% vs ${before.extreme.toFixed(2)}%)`);
    assert(after.dominant > before.dominant, `${brushMode}: grouping did not raise the 2-3 middle tones (${after.dominant.toFixed(1)}% vs ${before.dominant.toFixed(1)}%)`);
    assert(after.mortar >= before.mortar - 2, `${brushMode}: grouping erased the mortar (${after.mortar.toFixed(1)}% vs ${before.mortar.toFixed(1)}%)`);
    pass(`valueGrouping 70 (${brushMode}): face extremes ${before.extreme.toFixed(2)}% -> ${after.extreme.toFixed(2)}%, 3 middle tones ${before.dominant.toFixed(1)}% -> ${after.dominant.toFixed(1)}%, dark mortar ${before.mortar.toFixed(1)}% -> ${after.mortar.toFixed(1)}%`);
  }
  // Accents: 1px grout, cast shadows and lit edge wear keep their extremes.
  const jGrouped = plain(joint, jointH, { ...paintAll, valueGrouping: 100 });
  for (let x = 64; x < jGrouped.length; x += m) assert(jGrouped[x] === 0 && jGrouped[x - 1] > 0 && jGrouped[x + 1] > 0, 'Value grouping broke the 1px grout');
  const midGrey = scan128((x, y) => ((x + y) & 1) ? 140 : 142);
  const pitStep = scan128((x, y) => x >= 32 && x < 96 && y >= 32 && y < 96 ? 40 : 220);
  const cast = plain(midGrey, pitStep, { volume: 100, valueGrouping: 100 });
  assert(cast[33 * m + 33] < cast[94 * m + 94], 'Value grouping removed the cast shadow');
  const ridge = t => t >= 12 && t < 40 ? 205 : 55, ridgeX = scan128(x => ridge(x)), flat = scan128(() => 128);
  const wear = { edgeWear: 100, heightPolarity: 'normal', unifiedLight: true };
  const worn = plain(flat, ridgeX, { ...wear, valueGrouping: 100 }), matte = plain(flat, ridgeX, { valueGrouping: 100 });
  assert(worn[22 * m + 13] > matte[22 * m + 13], 'Value grouping removed the lit edge wear');
  pass('valueGrouping keeps 1px grout, cast shadows and edge wear as accents');

  // 3. Painted alternative palettes.
  const expected = { brick: 12, stone: 16, wood: 12, tile: 8, metal: 12, plaster: 8 };
  assert.deepEqual(Object.keys(PAINTED_PALETTES).sort(), Object.keys(expected).sort());
  for (const [profile, length] of Object.entries(expected)) {
    const colors = PAINTED_PALETTES[profile];
    assert(isPalette([...colors]) && colors.length === length, `${profile}: invalid painted palette`);
    const patch = paletteVariantPatch(profile, 'painted');
    assert.deepEqual(patch.palette, [...colors]);
    assert.equal(patch.paletteMode, 'profile');
    assert.equal(patch.splitAt, { stone: 8, metal: 6 }[profile] ?? 0);
    assert.equal(normalizeRecipe({ profile, ...patch }).splitAt, patch.splitAt, `${profile}: splitAt not kept`);
    assert.equal(paletteVariantPatch(profile, 'default'), null);
    const preset = presets.find(p => p.id === profile);
    assert.notDeepEqual(preset.palette, patch.palette, `${profile}: preset must keep its own ramp`);
  }
  assert.deepEqual([PAINTED_PALETTES.brick[0], PAINTED_PALETTES.stone[8], PAINTED_PALETTES.metal[6], PAINTED_PALETTES.plaster.at(-1)],
    ['#241e32', '#122526', '#40222f', '#fff1ce']);
  assert.throws(() => paletteVariantPatch('brick', 'bad'), /Invalid --palette-variant/);
  const splitRust = scan128(x => x < m / 2 ? 50 : [230, 80, 10, 255]);
  for (const profile of ['stone', 'metal']) {
    const patch = paletteVariantPatch(profile, 'painted');
    const out = stylize(splitRust, null, { size: m, profile, ...patch, relief: 0, simplify: 0, dither: 0, strokes: 60, volume: 40 });
    assert(out.indices.every(v => v < patch.palette.length));
    const used = new Set(out.indices.map(v => v < patch.splitAt ? 0 : 1));
    if (profile === 'metal') assert.equal(used.size, 2, 'Painted metal lost a sub-ramp');
  }

  const dir = await fs.mkdtemp(path.join(tmpdir(), 'texellab-painted-'));
  const exec = promisify(execFile), recipeFile = path.join(dir, 'recipe.json'), png = path.join(dir, 'illustrated.png');
  const cli = (id, ...args) => exec(process.execPath, ['pipeline/cli.mjs', '--input', `public/materials/${id}/original.jpg`,
    '--height', `public/materials/${id}/height.jpg`, '--preset', id, '--size', '128', '--out', dir, ...args]);
  try {
    for (const id of ['stone', 'brick']) {
      await cli(id, '--palette-variant', 'painted', '--brush-mode', 'residual', '--value-grouping', '40');
      const saved = JSON.parse(await fs.readFile(recipeFile, 'utf8'));
      assert.deepEqual([saved.palette, saved.paletteMode, saved.splitAt, saved.brushMode, saved.valueGrouping],
        [[...PAINTED_PALETTES[id]], 'profile', id === 'stone' ? 8 : 0, 'residual', 40]);
      const [rgbIn, heightIn] = await Promise.all(['original.jpg', 'height.jpg'].map(file => decodeFile(`public/materials/${id}/${file}`, saved)));
      const result = stylize(rgbIn, heightIn, saved);
      const checked = await checkPng(png, { size: 128, palette: saved.palette });
      assert.equal(checked.sha256Rgba, sha256(result.pixels), `${id}: CLI painted render differs from the engine`);
      await cli(id, '--recipe', recipeFile);
      assert.equal(sha256(await fs.readFile(png)), checked.sha256Png, `${id}: painted recipe.json did not replay the PNG`);
    }
    await cli('wood', '--palette-variant', 'default');
    const kept = JSON.parse(await fs.readFile(recipeFile, 'utf8'));
    assert.deepEqual(kept.palette, presets.find(p => p.id === 'wood').palette);
    assert(!('brushMode' in kept) && !('valueGrouping' in kept), 'CLI wrote new fields without their flags');
    await cli('metal', '--palette-variant', 'painted', '--colors', '14');
    const resized = JSON.parse(await fs.readFile(recipeFile, 'utf8'));
    assert.deepEqual([resized.palette.length, resized.splitAt, resized.palette[0], resized.palette[7]], [14, 7, PAINTED_PALETTES.metal[0], PAINTED_PALETTES.metal[6]]);
    for (const flags of [['--palette-variant', 'bad'], ['--palette-variant'], ['--brush-mode', 'wet'], ['--brush-mode'],
      ['--value-grouping', '101'], ['--value-grouping', '-1'], ['--value-grouping', '']])
      await assert.rejects(cli('brick', ...flags), /Invalid/);
    pass('Six painted palettes validate, keep splitAt 8/6, and --palette-variant/--brush-mode/--value-grouping render, validate and replay');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

async function checkNewRecipeFeatures() {
  const presets = JSON.parse(await fs.readFile('pipeline/presets.json', 'utf8'));
  const n = 64, w = n * 2;
  const scan = fn => {
    const data = new Uint8ClampedArray(w * w * 4);
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      const c = fn(x / 2, y / 2);
      data.set(typeof c === 'number' ? [c, c, c, 255] : c, (y * w + x) * 4);
    }
    return data;
  };
  const hexToRgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const rgbToOklab = (R, G, B) => {
    const lin = v => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
    const r = lin(R), g = lin(G), b = lin(B);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };

  // 1a. paletteMode: "extract" on synthetic blue texture preserves blue (does not turn warm/yellow or greenish in darks).
  const woodPreset = presets.find(p => p.id === 'wood');
  const bluePlanks = scan((x, y) => {
    const t = 0.5 + 0.45 * Math.sin(x * Math.PI / 16) + 0.05 * Math.cos(y * Math.PI / 8);
    return [Math.round(30 + 65 * t), Math.round(68 + 82 * t), Math.round(145 + 90 * t), 255];
  });
  const blueLegacy = stylize(bluePlanks, null, { ...woodPreset, size: n, simplify: 0, relief: 0, dither: 0, strokes: 0, ink: 0, volume: 0 });
  const blueExtract = stylize(bluePlanks, null, { ...woodPreset, size: n, simplify: 0, relief: 0, dither: 0, strokes: 0, ink: 0, volume: 0, paletteMode: 'extract', hueShift: 50 });
  const blueLiteral = stylize(bluePlanks, null, { ...woodPreset, size: n, simplify: 0, relief: 0, dither: 0, strokes: 0, ink: 0, volume: 0, paletteMode: 'extract', hueShift: 0 });
  assert.equal(blueExtract.palette.length, woodPreset.palette.length);
  const avgChannel = (pixels, ch) => {
    let s = 0;
    for (let i = ch; i < pixels.length; i += 4) s += pixels[i];
    return s / (pixels.length / 4);
  };
  assert(avgChannel(blueLegacy.pixels, 0) > avgChannel(blueLegacy.pixels, 2), 'Expected legacy wood palette to turn blue warm');
  assert(avgChannel(blueExtract.pixels, 2) > avgChannel(blueExtract.pixels, 0) + 40, 'Extracted blue lost blue dominance');
  assert(avgChannel(blueExtract.pixels, 2) > avgChannel(blueExtract.pixels, 1) + 25, 'Extracted blue shifted toward green');
  for (const hex of blueExtract.palette) {
    const [r, g, b] = hexToRgb(hex);
    assert(b > r + 15 && b > g + 8, `Extracted blue stop ${hex} drifted out of blue family`);
    assert(hex !== '#000000' && hex !== '#ffffff', `Extracted stop ${hex} collapsed to pure black/white`);
  }
  const darkLab = rgbToOklab(...hexToRgb(blueExtract.palette[0]));
  const darkLitLab = rgbToOklab(...hexToRgb(blueLiteral.palette[0]));
  assert(darkLab[2] < -0.05 && darkLab[1] >= darkLitLab[1] - 0.015, 'Dark blue shifted greenish instead of cooler indigo');

  // 1b. paletteMode: "extract" on neutral gray and cool slate stays neutral (never chocolate brown or yellow).
  const plasterPreset = presets.find(p => p.id === 'plaster');
  const neutralGray = scan((x, y) => Math.round(70 + 130 * (0.5 + 0.5 * Math.sin((x + y) * Math.PI / 32))));
  for (const hueShift of [0, 50, 100]) {
    const grayOut = stylize(neutralGray, null, { ...plasterPreset, size: n, simplify: 0, relief: 0, dither: 0, strokes: 0, ink: 0, volume: 0, paletteMode: 'extract', hueShift });
    for (const hex of grayOut.palette) {
      const [r, g, b] = hexToRgb(hex);
      assert(Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b)) <= 2, `Neutral gray drifted to ${hex} at hueShift=${hueShift}`);
    }
  }
  const coolSlate = scan(x => {
    const t = x / n;
    return [Math.round(76 + 80 * t), Math.round(80 + 82 * t), Math.round(86 + 86 * t), 255];
  });
  const slateOut = stylize(coolSlate, null, { ...plasterPreset, size: n, simplify: 0, relief: 0, dither: 0, strokes: 0, ink: 0, volume: 0, paletteMode: 'extract', hueShift: 100 });
  for (const hex of slateOut.palette) {
    const [r, g, b] = hexToRgb(hex);
    assert(b >= r, `Cool slate drifted warm/brown to ${hex}`);
  }

  // 1c. delightUniform: true preserves chroma/L ratio when delight brightens a dark shaded side.
  const shadedChroma = scan(x => {
    // Dark left half vs bright right half of the same blue-indigo material (same C/L ratio).
    const dark = x < n / 2;
    return dark ? [30, 52, 118, 255] : [92, 134, 232, 255];
  });
  const targetRatio = (() => {
    const [l1, a1, b1] = rgbToOklab(30, 52, 118);
    const [l2, a2, b2] = rgbToOklab(92, 134, 232);
    return 0.5 * (Math.hypot(a1, b1) / l1 + Math.hypot(a2, b2) / l2);
  })();
  const meanChromaOverL = pixels => {
    let sum = 0, cnt = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const [L, a, b] = rgbToOklab(pixels[i], pixels[i + 1], pixels[i + 2]);
      if (L > 0.05) { sum += Math.hypot(a, b) / L; cnt++; }
    }
    return sum / cnt;
  };
  const delBase = { ...plasterPreset, size: n, simplify: 0, relief: 0, dither: 0, calm: 0, strokes: 0, ink: 0, volume: 0, delight: 90, paletteMode: 'extract', hueShift: 0 };
  const delLegacy = stylize(shadedChroma, null, { ...delBase, delightUniform: false });
  const delUniform = stylize(shadedChroma, null, { ...delBase, delightUniform: true });
  // Measure chroma/L on the dark half specifically (where delight applies gain > 1).
  const leftRatio = pixels => {
    let sum = 0, cnt = 0;
    for (let y = 0; y < n; y++) for (let x = 4; x < n / 2 - 4; x++) {
      const p = (y * n + x) * 4;
      const [L, a, b] = rgbToOklab(pixels[p], pixels[p + 1], pixels[p + 2]);
      sum += Math.hypot(a, b) / L; cnt++;
    }
    return sum / cnt;
  };
  const darkInputRatio = (() => { const [L, a, b] = rgbToOklab(30, 52, 118); return Math.hypot(a, b) / L; })();
  const errUniform = Math.abs(leftRatio(delUniform.pixels) - darkInputRatio);
  const errLegacy = Math.abs(leftRatio(delLegacy.pixels) - darkInputRatio);
  assert(errUniform < errLegacy && Math.abs(meanChromaOverL(delUniform.pixels) - targetRatio) < 0.06,
    `delightUniform did not preserve C/L ratio (uniform err=${errUniform.toFixed(4)} vs legacy err=${errLegacy.toFixed(4)})`);
  pass('paletteMode extract preserves blue, keeps neutral/slate grays unshifted, and delightUniform preserves C/L');

  // 2. splitMode: "kmeans2" in 3 edge cases:
  const metalPreset = presets.find(p => p.id === 'metal'); // 12 colors, splitAt 6
  const stonePreset = presets.find(p => p.id === 'stone');
  const metalBase = { ...metalPreset, size: n, simplify: 0, relief: 0, dither: 0, calm: 0, delight: 0, strokes: 0, ink: 0, volume: 0, grout: 0, ao: 0 };

  // (a) 1 homogeneous material (red metal plate): falls back to single ramp using the full palette.
  const redPlate = scan((x, y) => {
    const t = 0.5 + 0.45 * Math.sin(x * Math.PI / 16) * Math.cos(y * Math.PI / 16);
    return [Math.round(130 + 80 * t), Math.round(35 + 25 * t), Math.round(30 + 20 * t), 255];
  });
  const redLegacy = stylize(redPlate, null, { ...metalBase, splitMode: 'legacy' }).indices;
  const redKmeans = stylize(redPlate, null, { ...metalBase, splitMode: 'kmeans2' }).indices;
  const redSingle = stylize(redPlate, null, { ...metalBase, splitMode: 'single' }).indices;
  const legacyInSecond = redLegacy.filter(v => v >= 6).length / redLegacy.length;
  assert(legacyInSecond > 0.95, 'Expected legacy metal to misclassify homogeneous red plate as rust');
  assert.deepEqual(redKmeans, redSingle, 'Homogeneous material did not fall back to single ramp in kmeans2');
  assert(redKmeans.some(v => v < 6) && redKmeans.some(v => v >= 6), 'Fallback single ramp did not span full palette');

  // (b) 2 well-separated materials: 80/20 AND 95/5, no blowout to cream (no value*2.7+0.15).
  for (const [label, cutX] of [['80/20', Math.round(n * 0.8)], ['95/5', Math.round(n * 0.95)]]) {
    const twoMat = scan((x, y) => {
      const shade = 0.5 + 0.45 * Math.sin(y * Math.PI / 16);
      if (x < cutX) return [Math.round(65 + 70 * shade), Math.round(78 + 75 * shade), Math.round(92 + 80 * shade), 255];
      return [Math.round(135 + 85 * shade), Math.round(58 + 50 * shade), Math.round(22 + 20 * shade), 255];
    });
    const out = stylize(twoMat, null, { ...metalBase, splitMode: 'kmeans2' }).indices;
    let majOk = 0, majTot = 0, minOk = 0, minTot = 0, minSum = 0;
    const minSet = new Set();
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const v = out[y * n + x];
      assert(v >= 0 && v < metalPreset.palette.length, `${label}: out-of-range index ${v}`);
      if (x < cutX - 1) { majTot++; if (v < 6) majOk++; }
      else if (x >= cutX + 1) { minTot++; if (v >= 6) minOk++; minSum += v; minSet.add(v); }
    }
    assert(majOk / majTot > 0.98 && minOk / minTot > 0.98, `${label}: kmeans2 failed to separate groups cleanly`);
    const minMean = minSum / minTot;
    assert(minSet.size >= 3 && minMean > 6.5 && minMean < 10.2, `${label}: minority group blew out (mean=${minMean.toFixed(2)}, tones=${minSet.size})`);
  }

  // (c) 3 distinct colors: deterministic and strictly within sub-ramp bounds even with odd palette + painting.
  const threeColors = scan((x, y) => {
    const shade = 0.5 + 0.4 * Math.sin((x + y) * Math.PI / 16);
    if (x < n * 0.4) return [Math.round(35 + 50 * shade), Math.round(75 + 70 * shade), Math.round(160 + 70 * shade), 255];
    if (x < n * 0.75) return [Math.round(40 + 45 * shade), Math.round(130 + 75 * shade), Math.round(48 + 45 * shade), 255];
    return [Math.round(150 + 75 * shade), Math.round(45 + 40 * shade), Math.round(40 + 35 * shade), 255];
  });
  const oddStone = resizePalette(stonePreset, 15);
  const threeOpts = { ...stonePreset, ...oddStone, size: n, splitMode: 'kmeans2', paletteMode: 'extract', strokes: 85, ink: 65, volume: 75, dither: 60, brush: 70 };
  const threeA = stylize(threeColors, null, threeOpts);
  const threeB = stylize(threeColors, null, threeOpts);
  assert.deepEqual(threeA.indices, threeB.indices, 'kmeans2 on 3 colors was not deterministic');
  assert.deepEqual(threeA.pixels, threeB.pixels, 'kmeans2 on 3 colors pixels were not deterministic');
  assert(threeA.indices.every(v => v >= 0 && v < oddStone.palette.length), 'kmeans2 on 3 colors exceeded palette bounds');
  pass('splitMode kmeans2 handles homogeneous fallback, 80/20 & 95/5 split without blowout, and deterministic 3-color bounds');

  // 3. minSpan: 0.11 on nearly flat image (span ~0.04) vs absent/0 (legacy).
  const nearlyFlat = scan((x, y) => Math.round(126 + 8 * Math.sin(x * Math.PI / 16) * Math.cos(y * Math.PI / 16)));
  const flatPalette = Array.from({ length: 16 }, (_, i) => '#' + i.toString(16).repeat(6));
  const flatBase = { size: n, profile: 'plaster', palette: flatPalette, simplify: 0, relief: 0, dither: 0, calm: 0, delight: 0, strokes: 0, ink: 0, volume: 0 };
  const flatOmitted = stylize(nearlyFlat, null, flatBase).indices;
  const flatZero = stylize(nearlyFlat, null, { ...flatBase, minSpan: 0 }).indices;
  const flatClamped = stylize(nearlyFlat, null, { ...flatBase, minSpan: 0.11 }).indices;
  assert.deepEqual(flatOmitted, flatZero, 'Explicit minSpan: 0 differed from omitted legacy');
  const spread = arr => {
    let lo = 255, hi = 0;
    for (const v of arr) { if (v < lo) lo = v; if (v > hi) hi = v; }
    return { lo, hi, width: hi - lo };
  };
  const sLeg = spread(flatOmitted), sMin = spread(flatClamped);
  assert(sLeg.width >= 10 && sMin.lo >= 2 && sMin.hi <= 13 && sMin.width <= sLeg.width * 0.55,
    `minSpan 0.11 did not cap contrast gain on nearly flat image (legacy=${sLeg.lo}..${sLeg.hi}, minSpan=${sMin.lo}..${sMin.hi})`);
  pass(`minSpan 0.11 caps contrast on nearly flat surface (${sMin.lo}..${sMin.hi} vs legacy ${sLeg.lo}..${sLeg.hi})`);

  // 3a. brickToneMode: "balanced" on synthetic irregular sandstone/slate masonry with shallow mortar.
  const brickPreset = presets.find(p => p.id === 'brick');
  const mn = 128;
  const masonryLayout = (x, y) => {
    const row = Math.floor(y / 32);
    const shift = (row & 1) * 20;
    const bx = (x + shift) % mn, by = y % 32;
    const col = Math.floor(bx / 32);
    const lx = bx % 32;
    const isMortar = by < 2 || by >= 30 || lx < 2 || lx >= 30;
    if (isMortar) return { mortar: true, h: 28, albedo: [82, 74, 66] };
    // Mix shallow low sandstone slabs (h ~56..68), mid slabs (~125..150), and proud slabs (~215..240).
    const idx = (row * 4 + col) % 6;
    const heights = [48, 138, 228, 52, 152, 236];
    const albedos = [[164, 148, 126], [156, 138, 118], [168, 152, 130], [142, 128, 112], [178, 160, 136], [150, 136, 120]];
    const ripple = Math.round(6 * Math.sin(x * Math.PI / 8) * Math.cos(y * Math.PI / 8));
    const [ar, ag, ab] = albedos[idx];
    return { mortar: false, low: heights[idx] < 80, h: heights[idx] + ripple, albedo: [ar + ripple, ag + ripple, ab + ripple] };
  };
  const makeMasonry = (side, fn) => {
    const w2 = side * 2;
    const out = new Uint8ClampedArray(w2 * w2 * 4);
    for (let y = 0; y < w2; y++) for (let x = 0; x < w2; x++) {
      const c = fn(x / 2, y / 2);
      out.set(typeof c === 'number' ? [c, c, c, 255] : [...c, 255], (y * w2 + x) * 4);
    }
    return out;
  };
  const masonryRgb = makeMasonry(mn, (x, y) => masonryLayout(x, y).albedo);
  const masonryH = makeMasonry(mn, (x, y) => masonryLayout(x, y).h);
  const brickBase = { ...brickPreset, size: mn, simplify: 15, relief: 0, dither: 0, calm: 0, delight: 0, grout: 0, ao: 0, strokes: 0, ink: 0, volume: 0 };
  const brickOmit = stylize(masonryRgb, masonryH, brickBase);
  const brickLeg = stylize(masonryRgb, masonryH, { ...brickBase, brickToneMode: 'legacy' });
  const brickBal = stylize(masonryRgb, masonryH, { ...brickBase, brickToneMode: 'balanced' });
  assert.deepEqual(brickOmit.indices, brickLeg.indices, 'Explicit brickToneMode: legacy differed from omitted');
  const measureMasonry = idxArr => {
    let lowSum = 0, lowN = 0, lowDark = 0, mortarSum = 0, mortarN = 0, highSum = 0, highN = 0;
    const faceTones = new Set();
    for (let y = 0; y < mn; y++) for (let x = 0; x < mn; x++) {
      const info = masonryLayout(x, y);
      const t = idxArr[y * mn + x];
      if (info.mortar) { mortarSum += t; mortarN++; }
      else {
        faceTones.add(t);
        if (info.low) { lowSum += t; lowN++; if (t <= 1) lowDark++; }
        else { highSum += t; highN++; }
      }
    }
    return {
      lowMean: lowSum / lowN,
      lowDarkPct: (lowDark / lowN) * 100,
      mortarMean: mortarSum / mortarN,
      highMean: highSum / highN,
      faceToneCount: faceTones.size,
    };
  };
  const mLeg = measureMasonry(brickLeg.indices), mBal = measureMasonry(brickBal.indices);
  assert(mBal.lowDarkPct < 5 && mLeg.lowDarkPct > 90,
    `Expected balanced to rescue shallow blocks from collapsed dark tones <=1 (balanced=${mBal.lowDarkPct.toFixed(1)}%, legacy=${mLeg.lowDarkPct.toFixed(1)}%)`);
  assert(mBal.lowMean > mLeg.lowMean + 3.0,
    `Balanced did not lift shallow block luminance vs legacy (bal=${mBal.lowMean.toFixed(2)} vs leg=${mLeg.lowMean.toFixed(2)})`);
  assert(mBal.mortarMean < mBal.lowMean - 2.0 && mBal.mortarMean < mBal.highMean - 4.0,
    `Balanced lost readable mortar separation (mortar=${mBal.mortarMean.toFixed(2)}, low=${mBal.lowMean.toFixed(2)}, high=${mBal.highMean.toFixed(2)})`);
  const flatMap = makeMasonry(mn, () => 128);
  const brickNoMap = stylize(masonryRgb, null, { ...brickBase, flatBrickFallback: true, brickToneMode: 'balanced' });
  const brickFlatFallback = stylize(masonryRgb, flatMap, { ...brickBase, flatBrickFallback: true, brickToneMode: 'balanced' });
  assert.deepEqual(brickFlatFallback.indices, brickNoMap.indices, 'flatBrickFallback failed when brickToneMode is balanced');
  pass(`brickToneMode balanced rescues shallow masonry faces (low mean ${mBal.lowMean.toFixed(2)} vs legacy ${mLeg.lowMean.toFixed(2)}, dark<=1 ${mBal.lowDarkPct.toFixed(1)}% vs ${mLeg.lowDarkPct.toFixed(1)}%, mortar ${mBal.mortarMean.toFixed(2)})`);

  // 3b. oklabPaletteResize: true (8 -> 12 -> 8) preserves perceptual L progression, chroma and valid sRGB gamut.
  const vividRamp = ['#2b0b18', '#6e0e2c', '#b81a33', '#ff1f4b', '#00c8ff', '#1ea3e0', '#4d7cb8', '#cbe8ff'];
  const vividBase = { profile: 'plaster', palette: vividRamp };
  const srgbDef = resizePalette(vividBase, 12);
  const srgbOff = resizePalette({ ...vividBase, oklabPaletteResize: false }, 12);
  assert.deepEqual(srgbDef, srgbOff, 'Explicit oklabPaletteResize: false differed from omitted');
  const ok12 = resizePalette({ ...vividBase, oklabPaletteResize: true }, 12);
  const ok8 = resizePalette({ ...vividBase, palette: ok12.palette, oklabPaletteResize: true }, 8);
  assert.equal(ok12.palette.length, 12);
  assert.equal(ok8.palette.length, 8);
  assert.deepEqual([ok12.palette[0], ok12.palette.at(-1), ok8.palette[0], ok8.palette.at(-1)],
    [vividRamp[0], vividRamp.at(-1), vividRamp[0], vividRamp.at(-1)]);
  for (const hex of [...ok12.palette, ...ok8.palette]) {
    assert.match(hex, /^#[0-9a-f]{6}$/i, `Invalid hex from oklabPaletteResize: ${hex}`);
    const [r, g, b] = hexToRgb(hex);
    assert(Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b));
  }
  // Compare exact inserted stop between vivid red (#ff1f4b) and bright cyan (#00c8ff):
  // sRGB sags dramatically darker than even the darker endpoint, while OKLab hits the perceptual midpoint L.
  const rcBase = ['#100810', '#501020', '#901830', '#ff1f4b', '#00c8ff', '#40a0d0', '#80c8e8', '#e0f4ff'];
  const rcOk = resizePalette({ profile: 'plaster', palette: rcBase, oklabPaletteResize: true }, 9);
  const rcSrgb = resizePalette({ profile: 'plaster', palette: rcBase, oklabPaletteResize: false }, 9);
  const la = rgbToOklab(...hexToRgb('#ff1f4b')), lb = rgbToOklab(...hexToRgb('#00c8ff'));
  const targetL = 0.5 * (la[0] + lb[0]);
  const okMid = rgbToOklab(...hexToRgb(rcOk.palette[4]));
  const srgbMid = rgbToOklab(...hexToRgb(rcSrgb.palette[4]));
  const mOk = { err: Math.abs(okMid[0] - targetL) }, mSrgb = { err: Math.abs(srgbMid[0] - targetL) };
  assert(mOk.err < 0.005 && mSrgb.err > 0.08, `OKLab midpoint L error not better than sRGB (ok=${mOk.err.toFixed(4)} vs srgb=${mSrgb.err.toFixed(4)})`);
  assert(okMid[0] > la[0] && okMid[0] < lb[0], `OKLab midpoint L (${okMid[0].toFixed(4)}) fell outside endpoints (${la[0].toFixed(4)}..${lb[0].toFixed(4)})`);
  const mono8 = ['#1a1816', '#332f2a', '#4f4840', '#6d6458', '#8d8170', '#afa28c', '#d2c4aa', '#f2e6cb'];
  const mono12 = resizePalette({ profile: 'plaster', palette: mono8, oklabPaletteResize: true }, 12).palette;
  const monoLs = mono12.map(hex => rgbToOklab(...hexToRgb(hex))[0]);
  for (let i = 1; i < monoLs.length; i++) assert(monoLs[i] >= monoLs[i - 1] - 0.002, `OKLab L not monotonic at ${i}: ${monoLs[i - 1].toFixed(3)} -> ${monoLs[i].toFixed(3)}`);
  const okSplit = resizePalette({ ...stonePreset, oklabPaletteResize: true }, 15);
  assert.equal(okSplit.splitAt, 7);
  assert.deepEqual([okSplit.palette[0], okSplit.palette[6], okSplit.palette[7], okSplit.palette[14]],
    [stonePreset.palette[0], stonePreset.palette[stonePreset.splitAt - 1], stonePreset.palette[stonePreset.splitAt], stonePreset.palette.at(-1)]);
  pass(`oklabPaletteResize (8->12->8) keeps valid gamut, perceptual L progression (err=${mOk.err.toFixed(4)} vs sRGB ${mSrgb.err.toFixed(4)}), and split boundaries`);

  // 3c. smoothNoise: true is deterministic, strictly periodic, C1/C2-smooth at cell boundaries,
  //     produces measurable difference vs false, and preserves gradient direction (planks).
  const nBil = periodicNoise(16, 0x34a9, false);
  const nQnt = periodicNoise(16, 0x34a9, true);
  const nQnt2 = periodicNoise(16, 0x34a9, true);
  const eps = 1e-3;
  let maxPeriodErr = 0, maxSlopeBil = 0, maxSlopeQnt = 0, maxNoiseDiff = 0;
  for (let k = 0; k < 16; k++) {
    for (let j = 0; j < 16; j++) {
      const fx = k * 0.73 + 0.19, fy = j * 0.61 + 0.37;
      const v1 = nQnt(fx, fy), v2 = nQnt2(fx, fy);
      assert.equal(v1, v2, 'smoothNoise was not deterministic');
      maxPeriodErr = Math.max(maxPeriodErr, Math.abs(v1 - nQnt(fx + 16, fy + 16)), Math.abs(v1 - nQnt(fx - 16, fy - 16)));
      maxNoiseDiff = Math.max(maxNoiseDiff, Math.abs(v1 - nBil(fx, fy)));
    }
    const y = k + 0.5;
    const bilJump = Math.abs((nBil(1 + eps, y) - nBil(1, y)) - (nBil(1, y) - nBil(1 - eps, y))) / eps;
    const qntJump = Math.abs((nQnt(1 + eps, y) - nQnt(1, y)) - (nQnt(1, y) - nQnt(1 - eps, y))) / eps;
    maxSlopeBil = Math.max(maxSlopeBil, bilJump);
    maxSlopeQnt = Math.max(maxSlopeQnt, qntJump);
  }
  assert(maxPeriodErr < 1e-12, `smoothNoise broke periodicity (err=${maxPeriodErr})`);
  assert(maxNoiseDiff > 0.02, `smoothNoise barely differed from bilinear (maxDiff=${maxNoiseDiff})`);
  assert(maxSlopeQnt < maxSlopeBil * 0.02, `smoothNoise did not smooth lattice boundary creases (qnt=${maxSlopeQnt.toFixed(4)} vs bil=${maxSlopeBil.toFixed(4)})`);
  const snBase = { ...brickPreset, size: 128, strokes: 85, ink: 72, volume: 70, dither: 55, brush: 65 };
  const snLeg = stylize(masonryRgb, masonryH, { ...snBase, smoothNoise: false });
  const snQnt = stylize(masonryRgb, masonryH, { ...snBase, smoothNoise: true });
  const snQnt2 = stylize(masonryRgb, masonryH, { ...snBase, smoothNoise: true });
  assert.deepEqual(snQnt.indices, snQnt2.indices, 'stylize smoothNoise was not deterministic');
  const snChanged = snQnt.indices.reduce((sum, v, i) => sum + Number(v !== snLeg.indices[i]), 0);
  assert(snChanged > 50, `smoothNoise produced negligible pixel difference (${snChanged})`);
  const planks = makeMasonry(128, (x, y) => 128 + 80 * Math.sin(x * Math.PI / 16) + 12 * Math.sin(y * Math.PI / 32));
  const woodOpts = { ...woodPreset, size: 128, grain: 85, grainAxis: 'y', strokes: 85, ink: 60, volume: 50, dither: 0, smoothNoise: true };
  const plankIdx = stylize(planks, null, woodOpts).indices;
  const countFlips = (arr, s, step) => {
    let c = 0;
    for (let y = 0; y < s - 1; y++) for (let x = 0; x < s - 1; x++) {
      const i = y * s + x;
      if (arr[i] !== arr[i + step]) c++;
    }
    return c;
  };
  assert(countFlips(plankIdx, 128, 128) < 0.65 * countFlips(plankIdx, 128, 1), 'smoothNoise altered high-gradient direction in planks test');
  pass(`smoothNoise quintic is deterministic, periodic (err=0), C2-smooth (crease ${maxSlopeQnt.toFixed(4)} vs ${maxSlopeBil.toFixed(4)}), diff=${snChanged} px, planks axis preserved`);

  // 3d. Synthetic smoke + fast benchmark suite (256 px and quick 512 px) with modern profile combined.
  const orphanStats = (indices, side) => {
    const tot = side * side, mask = side - 1;
    const seen = new Uint8Array(tot), q = new Int32Array(tot);
    let smallPx = 0;
    for (let start = 0; start < tot; start++) {
      if (seen[start]) continue;
      const c = indices[start];
      let size = 1;
      seen[start] = 1; q[0] = start;
      for (let head = 0; head < size; head++) {
        const i = q[head], x = i & mask, y = (i - x) / side;
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nb = ((y + dy) & mask) * side + ((x + dx) & mask);
          if (!seen[nb] && indices[nb] === c) { seen[nb] = 1; q[size++] = nb; }
        }
      }
      if (size <= 4) smallPx += size;
    }
    return (smallPx / tot) * 100;
  };
  const seamRatio = (pixels, side) => {
    const pxDiff = (i, j) => Math.abs(pixels[i * 4] - pixels[j * 4]) + Math.abs(pixels[i * 4 + 1] - pixels[j * 4 + 1]) + Math.abs(pixels[i * 4 + 2] - pixels[j * 4 + 2]);
    let seamSum = 0, intSum = 0, intCnt = 0;
    for (let k = 0; k < side; k++) {
      seamSum += pxDiff(k, (side - 1) * side + k) + pxDiff(k * side, k * side + side - 1);
      intSum += pxDiff(k, side + k) + pxDiff(k * side, k * side + 1);
      intCnt += 2;
    }
    return { seamAvg: seamSum / intCnt, ratio: (seamSum / intCnt) / Math.max(1e-3, intSum / intCnt) };
  };
  const makePeriodicBrick = side => {
    const w2 = side * 2;
    const rgb = new Uint8ClampedArray(w2 * w2 * 4);
    const h = new Uint8ClampedArray(w2 * w2 * 4);
    const courses = 4;
    const ch = w2 / courses, cw = w2 / 4;
    for (let y = 0; y < w2; y++) for (let x = 0; x < w2; x++) {
      const row = Math.floor(y / ch), shift = (row & 1) * (cw * 0.5);
      const bx = (x + shift) % w2, col = Math.floor(bx / cw);
      const ly = y % ch, lx = bx % cw;
      const mortar = ly < ch * 0.08 || ly >= ch * 0.92 || lx < cw * 0.06 || lx >= cw * 0.94;
      const wave = 8 * Math.sin(x * 2 * Math.PI / w2 * 4) * Math.cos(y * 2 * Math.PI / w2 * 4);
      const seed = ((row * 7 + col * 13) % 5) / 4;
      const i = (y * w2 + x) * 4;
      if (mortar) {
        rgb.set([76 + wave * 0.4, 70 + wave * 0.4, 62 + wave * 0.4, 255], i);
        h.set([38, 38, 38, 255], i);
      } else {
        const hv = Math.round(70 + seed * 155 + wave);
        rgb.set([Math.round(138 + seed * 36 + wave), Math.round(112 + seed * 28 + wave), Math.round(92 + seed * 22 + wave), 255], i);
        h.set([hv, hv, hv, 255], i);
      }
    }
    return { rgb, h };
  };
  const modernOpts = {
    heightPolarity: 'auto', unifiedLight: true, flatBrickFallback: true, seamlessMode: 'periodic',
    paletteMode: 'extract', delightUniform: true, splitMode: 'kmeans2', minSpan: 0.11,
    linearDownsample: true, brickToneMode: 'balanced', smoothNoise: true, seamless: true,
  };
  for (const side of [256, 512]) {
    const { rgb, h } = makePeriodicBrick(side);
    const t0 = performance.now();
    const out = stylize(rgb, h, { ...brickPreset, ...modernOpts, size: side });
    const ms = performance.now() - t0;
    const orphanPct = orphanStats(out.indices, side);
    const seam = seamRatio(out.pixels, side);
    assert(out.usedColors >= 2 && out.usedColors <= brickPreset.palette.length);
    assert(out.indices.every(v => v >= 0 && v < brickPreset.palette.length));
    assert(seam.ratio < 4.0, `Unexpected seam jump at ${side}px (ratio=${seam.ratio.toFixed(2)})`);
    console.log(`BENCH modern-brick ${side}px: ${ms.toFixed(1)} ms | ${out.usedColors}/${brickPreset.palette.length} cores | ilhas(1-4px)=${orphanPct.toFixed(2)}% | seam=${seam.seamAvg.toFixed(1)} (ratio=${seam.ratio.toFixed(2)}x)`);
  }
  pass('Synthetic smoke & benchmark suite (256px + 512px) passed with modern profile combined');

  // 4. CLI flags: --palette-mode, --hue-shift, --split-mode, --min-span, --delight-uniform, --brick-tone-mode, --oklab-palette-resize, --smooth-noise.
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'texellab-cli-flags-'));
  try {
    const inputPath = path.join(dir, 'blue.png');
    await sharp(Buffer.from(bluePlanks), { raw: { width: w, height: w, channels: 4 } }).png().toFile(inputPath);
    const exec = promisify(execFile);
    const run = (...args) => exec(process.execPath, ['pipeline/cli.mjs', '--input', inputPath, '--preset', 'wood', '--size', String(n), '--out', dir, ...args]);
    for (const bad of [['--palette-mode', 'bad'], ['--hue-shift', '101'], ['--hue-shift', '-1'], ['--split-mode', 'k3'], ['--min-span', '1.5'], ['--min-span', '-0.1'], ['--brick-tone-mode', 'bad']])
      await assert.rejects(run(...bad), /Invalid/);
    await run('--palette-mode', 'extract', '--hue-shift', '35', '--split-mode', 'kmeans2', '--min-span', '0.11', '--delight', '55', '--delight-uniform', '--brick-tone-mode', 'balanced', '--oklab-palette-resize', '--smooth-noise', '--colors', '12');
    const saved = JSON.parse(await fs.readFile(path.join(dir, 'recipe.json'), 'utf8'));
    assert.deepEqual([saved.paletteMode, saved.hueShift, saved.splitMode, saved.minSpan, saved.delightUniform, saved.brickToneMode, saved.oklabPaletteResize, saved.smoothNoise, saved.palette.length],
      ['extract', 35, 'kmeans2', 0.11, true, 'balanced', true, true, 12]);
    const png1 = await fs.readFile(path.join(dir, 'illustrated.png'));
    const gplText = await fs.readFile(path.join(dir, 'palette.gpl'), 'utf8');
    const gplHexes = gplText.trim().split('\n').slice(4).map(line => '#' + line.trim().split(/\s+/).slice(0, 3).map(v => Number(v).toString(16).padStart(2, '0')).join(''));
    const checked = await checkPng(png1, { size: n, palette: gplHexes });
    assert(avgChannel(checked.pixels, 2) > avgChannel(checked.pixels, 0) + 30, 'CLI --palette-mode extract did not preserve blue');
    await run('--recipe', path.join(dir, 'recipe.json'));
    assert(png1.equals(await fs.readFile(path.join(dir, 'illustrated.png'))), 'CLI --recipe replay did not match extracted PNG');
    pass('CLI flags (including --brick-tone-mode, --oklab-palette-resize, --smooth-noise) validate, render, export GPL and replay');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }

  await checkArtDirection(scan, n);
  await checkCliStyles();
  await checkGuacheStyle();
  await checkPaintedUpgrades();

  // 5. Regression: 18/18 baselines (2.0, 2.1, 2.2) + 6/6 presets (2.6) bit-for-bit identical when new fields are absent.
  for (const version of ['2.0', '2.1', '2.2']) {
    const baseline = JSON.parse(await fs.readFile(`scripts/baseline-${version}.json`, 'utf8'));
    assert.equal(baseline.recipes.length, 6);
    for (const old of baseline.recipes) {
      const root = `public/materials/${old.id}`;
      const [rgb, height] = await Promise.all([decodeFile(`${root}/original.jpg`, old), decodeFile(`${root}/height.jpg`, old)]);
      const out = stylize(rgb, height, old);
      assert.equal(sha256(out.pixels), baseline.pixels[old.id], `Baseline ${version} ${old.id} RGBA regressed`);
      assert.equal(sha256(await encodeTile(out.pixels, old)), baseline.png[old.id], `Baseline ${version} ${old.id} PNG regressed`);
      assert.deepEqual(stylize(rgb, height, { ...old, ...artDefaults }), out, `Baseline ${version} ${old.id} changed with explicit defaults`);
    }
  }
  const baseline26 = JSON.parse(await fs.readFile('scripts/baseline-2.6.json', 'utf8'));
  assert.equal(presets.length, 6);
  for (const preset of presets) {
    const root = `public/materials/${preset.id}`;
    const [rgb, height] = await Promise.all([decodeFile(`${root}/original.jpg`, preset), decodeFile(`${root}/height.jpg`, preset)]);
    const out = stylize(rgb, height, preset);
    assert.equal(sha256(out.pixels), baseline26.pixels[preset.id], `Preset 2.6 ${preset.id} RGBA regressed`);
    assert.equal(sha256(await encodeTile(out.pixels, preset)), baseline26.png[preset.id], `Preset 2.6 ${preset.id} PNG regressed`);
    const explicit = stylize(rgb, height, { ...preset, paletteMode: 'profile', delightUniform: false, splitMode: 'legacy', minSpan: 0, brickToneMode: 'legacy', oklabPaletteResize: false, smoothNoise: false, ...artDefaults });
    assert.deepEqual(explicit, out, `Preset 2.6 ${preset.id} changed with explicit defaults`);
  }
  // Snapshot of the preset JSON and public/bundled PNG bytes from main at 16baf4f.
  const published = ['pipeline/presets.json', ...presets.flatMap(({ id }) =>
    ['illustrated', 'preview', 'mosaic'].map(file => `public/materials/${id}/${file}.png`).concat(`src/assets/materials/${id}/illustrated.png`))];
  assert.equal(sha256(Buffer.concat(await Promise.all(published.map(file => fs.readFile(file))))),
    '053a30b09a9bb3bfddf14b3bad3bcf29ac411117db905e34cfd540071fd957a2', 'Published presets or PNGs changed');
  pass('Regression: 18/18 baselines (2.0/2.1/2.2) and 6/6 presets (2.6) are bit-for-bit identical');
}
const materials = JSON.parse(await fs.readFile('src/data/materials.json', 'utf8'));
const baseline22 = JSON.parse(await fs.readFile('scripts/baseline-2.2.json', 'utf8')).recipes;
const baseKeys = r => {
  const n = normalizeRecipe(r);
  return JSON.stringify([n.profile, n.size, n.zoom, n.cropX, n.cropY, n.delight, n.calm, n.simplify, n.grain, n.grainAxis,
    n.relief, n.ao, n.grout, n.dither, n.brush, n.palette, n.splitAt, n.seamless]);
};
const bundled = async (id, file, mime) => `data:${mime};base64,` + (await fs.readFile(`src/assets/materials/${id}/${file}`)).toString('base64');
const text = bytes => new TextDecoder().decode(bytes);
const paints = [['Pinceladas', 'strokes'], ['Traço vivo', 'ink'], ['Volume por bloco', 'volume']];
let browser, page;
const errors = [];
const watch = (p, tag = '') => {
  p.on('pageerror', e => errors.push(tag + e.message));
  p.on('console', m => { if (m.type() === 'error') errors.push(tag + m.text()); });
};
const rgbaRequests = [];
const slider = (name, p = page) => p.getByRole('slider', { name, exact: true });
const importRecipe = recipe => page.getByLabel('Arquivo da receita').setInputFiles({
  name: 'recipe.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(recipe)),
});
const advanced = async (p = page, open = true) => {
  const details = p.locator('.advanced-settings');
  const isOpen = await details.evaluate(el => el.open);
  if (isOpen !== open) await details.locator('summary').click();
};
const resize = async (width, height) => {
  await page.setViewportSize({ width, height });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
};
const rendered = (p = page) => p.waitForFunction(() => {
  const image = document.querySelector('.stage-image.pixelated');
  return !document.querySelector('.processing-line') && image?.src.startsWith('blob:') && image.complete && image.naturalWidth;
}, undefined, { timeout: 20000 });
const snapshot = async () => {
  await rendered();
  return page.locator('.stage-image.pixelated').evaluate(img => {
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    return canvas.toDataURL();
  });
};
const download = async (name, button, ext) => {
  const promise = page.waitForEvent('download');
  await button.click();
  const d = await promise;
  assert(d.suggestedFilename().endsWith(ext));
  const file = 'artifacts/' + name + ext;
  await d.saveAs(file); return fs.readFile(file);
};

const studyInputs = recipe => Promise.all(['original.jpg', 'height.jpg'].map(file =>
  decodeFile(`public/materials/${recipe.id}/${file}`, recipe)));
async function assertStudyRender(recipe) {
  const png = Buffer.from((await snapshot()).split(',')[1], 'base64');
  const { sha256Rgba } = await checkPng(png, recipe);
  const [rgb, height] = await studyInputs(recipe);
  assert.equal(sha256Rgba, sha256(stylize(rgb, height, recipe).pixels), `${recipe.id}: browser edit differs from CLI RGBA`);
}
const storedRecipe = id => page.evaluate(key => JSON.parse(localStorage.getItem('texellab.2.recipes'))[key], id);
const verifiedPng = () => page.waitForFunction(() => document.querySelector('.stage-image.pixelated').src.startsWith('data:image/png;base64,'));
const exportZip = async name => {
  await page.getByRole('button', { name: 'Exportar textura', exact: true }).click();
  await page.getByRole('radio', { name: /Pacote completo/ }).check();
  return unzipSync(await download(name, page.getByRole('button', { name: 'Baixar ZIP' }), '.zip'));
};

const linearByte = Float64Array.from({ length: 256 }, (_, i) => i <= 10 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4);
const lightness = rgba => Float64Array.from({ length: rgba.length / 4 }, (_, i) => {
  const [r, g, b] = [0, 1, 2].map(c => linearByte[rgba[i * 4 + c]]);
  return 0.2104542553 * Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) +
    0.793617785 * Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) -
    0.0040720468 * Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
});
// Pixels on the 10% steepest lightness edges of the 2x source, so every render is measured at the same places.
function sourceEdges(rgba, n) {
  const source = lightness(rgba), w = n * 2, mask = w - 1;
  // Mean of a 4x4 block centered on the output pixel.
  const mean = (x, y) => {
    let sum = 0;
    for (let j = -1; j <= 2; j++) for (let i = -1; i <= 2; i++) sum += source[((2 * y + j) & mask) * w + ((2 * x + i) & mask)];
    return sum / 16;
  };
  const slope = Float64Array.from({ length: n * n }, (_, i) => {
    const x = i % n, y = (i - x) / n;
    return Math.hypot(mean(x + 1, y) - mean(x - 1, y), mean(x, y + 1) - mean(x, y - 1));
  });
  const limit = slope.slice().sort()[Math.floor(slope.length * 0.9)];
  return [...slope.keys()].filter(i => slope[i] >= limit);
}
// Reported, never asserted. loose: 4-connected, wrapped components of up to 3 px per 10,000 px. edge: mean OKLab
// lightness range (0-100) in the 3x3 window of each source edge. green: share of pixels with G 10% above R and B.
function renderStats(rgba, n, edges) {
  const total = n * n, at = (x, y) => ((y + n) % n) * n + (x + n) % n;
  const color = i => rgba[i * 4] << 16 | rgba[i * 4 + 1] << 8 | rgba[i * 4 + 2];
  const seen = new Uint8Array(total), queue = new Int32Array(total);
  let loose = 0, edge = 0, green = 0;
  for (let start = 0; start < total; start++) {
    if (rgba[start * 4 + 1] > 1.1 * Math.max(rgba[start * 4], rgba[start * 4 + 2])) green++;
    if (seen[start]) continue;
    let size = 1;
    seen[start] = 1; queue[0] = start;
    for (let head = 0; head < size; head++) {
      const x = queue[head] % n, y = (queue[head] - x) / n;
      for (const q of [at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)])
        if (!seen[q] && color(q) === color(start)) { seen[q] = 1; queue[size++] = q; }
    }
    if (size <= 3) loose++;
  }
  const light = lightness(rgba);
  for (const i of edges) {
    const x = i % n, y = (i - x) / n;
    let lo = Infinity, hi = -Infinity;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const v = light[at(x + dx, y + dy)];
      lo = Math.min(lo, v); hi = Math.max(hi, v);
    }
    edge += hi - lo;
  }
  return { loose: 1e4 * loose / total, edge: 100 * edge / edges.length, green: 100 * green / total };
}

// Applies guache from the interface and from the command line to each study, with and without the seam,
// replays the exported recipe.json, and reports how the picture changed from the published one.
async function checkGuacheStudies(stylePicker) {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'texellab-guache-ui-'));
  const cli = async (id, ...args) => {
    await promisify(execFile)(process.execPath, ['pipeline/cli.mjs', '--input', `public/materials/${id}/original.jpg`,
      '--height', `public/materials/${id}/height.jpg`, '--preset', id, '--style', 'guache', '--out', dir, ...args]);
    const recipe = JSON.parse(await fs.readFile(path.join(dir, 'recipe.json'), 'utf8'));
    return { recipe, ...await checkPng(path.join(dir, 'illustrated.png'), recipe) };
  };
  const reset = () => page.getByRole('button', { name: 'Restaurar parâmetros', exact: true }).click();
  try {
    for (const m of materials) {
      await page.getByRole('button', { name: 'Abrir ' + m.name, exact: true }).click();
      await stylePicker.selectOption('guache');
      await rendered();
      const zip = await exportZip('browser-guache'), recipe = JSON.parse(text(zip['recipe.json']));
      const styled = await checkPng(Buffer.from(zip['illustrated.png']), recipe), command = await cli(m.id);
      for (const [key, value] of Object.entries(artStylePatch(m, 'guache'))) {
        assert.deepEqual(recipe[key], value, `${m.id}: interface dropped ${key}`);
        assert.deepEqual(command.recipe[key], value, `${m.id}: CLI dropped ${key}`);
      }
      assert.deepEqual(recipe.palette, [...PAINTED_PALETTES[m.id]]);
      assert.equal(styled.sha256Rgba, command.sha256Rgba, `${m.id}: interface and CLI guache differ`);

      await reset(); await verifiedPng();
      await importRecipe(recipe); await rendered();
      const again = await exportZip('browser-guache');
      assert.deepEqual(again['illustrated.png'], zip['illustrated.png'], `${m.id}: recipe.json did not reproduce the guache PNG`);
      assert.deepEqual(JSON.parse(text(again['recipe.json'])), recipe);

      if (m.id === 'brick' || m.id === 'stone') {
        await page.getByLabel('Costurar bordas').check();
        assert.equal(await page.getByLabel('Modo da costura').inputValue(), 'periodic');
        const sewn = await cli(m.id, '--seamless');
        assert.notEqual(sewn.sha256Rgba, styled.sha256Rgba, `${m.id}: the seam changed nothing`);
        assert.equal(sha256((await checkPng(Buffer.from((await snapshot()).split(',')[1], 'base64'), recipe)).pixels), sewn.sha256Rgba,
          `${m.id}: interface and CLI guache differ with the seam on`);
      }
      await reset(); await verifiedPng();

      const edges = sourceEdges((await studyInputs(m))[0], m.size);
      const base = renderStats((await checkPng(`public/materials/${m.id}/illustrated.png`, m)).pixels, m.size, edges);
      const wash = renderStats(styled.pixels, m.size, edges);
      const change = (key, digits) => `${base[key].toFixed(digits)} -> ${wash[key].toFixed(digits)}`;
      pass(`Guache ${m.id}: interface = CLI = recipe.json replay; loose components (1-3 px) per 10k px ${change('loose', 0)}, ` +
        `edge contrast ${change('edge', 1)}${m.id === 'stone' ? `, green pixels (%) ${change('green', 1)}` : ''}`);
    }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

async function checkCliInputs() {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'texellab-smoke-'));
  try {
    const side = 256, recipe = { size: 64 };
    const checker = Buffer.from(Array.from({ length: side * side }, (_, i) => ((Math.floor(i / side) + i % side) & 1) * 255));
    const png = await sharp(checker, { raw: { width: side, height: side, channels: 1 } }).png().toBuffer();
    const input = path.join(dir, 'checker.png');
    await fs.writeFile(input, png);
    const exec = promisify(execFile);
    const run = (...args) => exec(process.execPath, ['pipeline/cli.mjs', '--input', input, '--size', '64', '--out', dir, ...args]);
    const savedRecipe = async () => JSON.parse(await fs.readFile(path.join(dir, 'recipe.json'), 'utf8'));
    for (const [args, value] of [[[], 55], [['--seamless'], 55], [['40'], 40]]) {
      await run('--delight', ...args);
      assert.equal((await savedRecipe()).delight, value);
    }
    for (const bad of ['-1', 'abc', '101', 'Infinity', ''])
      await assert.rejects(run('--delight', bad), error => error.code === 1 && /Invalid --delight.*0 to 100/.test(error.stderr));
    pass('CLI Delight defaults to 55 only when omitted and rejects explicit invalid values');

    const [legacy, explicitOff, linear] = await Promise.all([
      decodeFile(input, recipe), decodeFile(input, { ...recipe, linearDownsample: false }),
      decodeFile(input, { ...recipe, linearDownsample: true }),
    ]);
    assert(legacy.equals(explicitOff), 'Explicit false changed legacy CLI sampling');
    const luma = value => {
      const v = value / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    const mean = rgba => rgba.reduce((sum, v, i) => sum + (i % 4 === 0 ? luma(v) : 0), 0) / (rgba.length / 4);
    assert(Math.abs(mean(linear) - 0.5) < 0.005 && Math.abs(mean(legacy) - 0.5) > 0.2);
    await run('--linear-downsample');
    const saved = await savedRecipe();
    assert.equal(saved.linearDownsample, true);
    const output = await checkPng(path.join(dir, 'illustrated.png'), saved);
    assert.equal(output.sha256Rgba, sha256(stylize(linear, null, saved).pixels));
    pass(`Linear checkerboard luminance ${mean(linear).toFixed(3)} vs legacy ${mean(legacy).toFixed(3)}; false and omitted are identical`);
    return { source: `data:image/png;base64,${png.toString('base64')}`, recipe, linearHash: sha256(linear) };
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

try {
  const checker = await checkCliInputs();
  await checkNewRecipeFeatures();
  if (process.argv.includes('--engine-only')) {
    console.log(`PASS engine/CLI/regression suite (${results.length} checks)`);
    process.exit(0);
  }
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  watch(page);
  page.on('request', request => {
    const { pathname } = new URL(request.url());
    if (pathname.endsWith('.rgba.gz')) rgbaRequests.push(pathname);
  });
  const painting = page.getByRole('switch', { name: 'Pintura orgânica' });
  const countPicker = page.getByLabel('Quantidade de cores');
  const swatches = page.locator('.palette-strip input[type=color]');
  const readPalette = () => swatches.evaluateAll(inputs => inputs.map(input => input.value));
  if (!process.env.BASE_URL) built = await preview({ preview: localServer, logLevel: 'error' });
  await page.goto(process.env.BASE_URL || built.resolvedUrls.local[0]);
  await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('.version').innerText(), 'v2.6');
  assert.equal(await page.locator('.material-card').count(), 6);
  assert.deepEqual(rgbaRequests, [], 'Prepared RGBA loaded on initial view');
  await advanced();
  for (const m of materials) {
    await page.getByRole('button', { name: 'Abrir ' + m.name, exact: true }).click();
    assert.equal(await page.locator('.file-name strong').textContent(), m.name);
    assert.equal(await page.locator('.stage-image.pixelated').getAttribute('src'), await bundled(m.id, 'illustrated.png', 'image/png'));
    assert.equal(await page.getByLabel('Resolução de saída').inputValue(), String(m.size));
    assert.equal(await page.getByRole('button', { name: `Recorte ${m.zoom || 1}×`, exact: true }).getAttribute('aria-pressed'), 'true');
    for (const [name, key] of [...paints, ['Delight', 'delight'], ['Zona morta', 'calm'], ['Simplificação', 'simplify'], ['Veios', 'grain'],
      ['Relevo', 'relief'], ['Oclusão ambiental', 'ao'], ['Rejunte', 'grout'], ['Dithering', 'dither'], ['Brush Carvão', 'brush']])
      assert.equal(await slider(name).inputValue(), String(m[key] || 0));
    assert.equal(await countPicker.inputValue(), String(m.palette.length));
    assert.deepEqual(await readPalette(), m.palette);
    assert.equal(await page.getByLabel('Costurar bordas').isChecked(), m.seamless);
    if (m.grainAxis === 'local') assert.equal(await page.getByRole('button', { name: 'Veios locais' }).getAttribute('aria-pressed'), 'true');

    const studyRequests = () => rgbaRequests.filter(url => url.includes(`/materials/${m.id}/`));
    assert.equal(studyRequests().length, 0, `${m.id}: prepared RGBA loaded on selection`);
    const reset = () => page.getByRole('button', { name: 'Restaurar parâmetros', exact: true }).click();
    if (m.id === 'tile') {
      await page.getByRole('group', { name: /Posição do recorte/ }).focus();
      await page.keyboard.press('ArrowRight'); await rendered();
      await reset();
      await page.getByLabel('Resolução de saída').selectOption('64'); await rendered();
      await reset();
      assert.equal(studyRequests().length, 0, 'A changed crop or size requested a preset buffer');
    }
    for (const strokes of m.id === 'wood' ? [25, 35] : [25]) {
      await slider('Pinceladas').fill(String(strokes));
      await assertStudyRender({ ...m, strokes });
    }
    assert.equal(studyRequests().length, 1, `${m.id}: prepared RGBA was not cached across edits`);
    if (m.id === 'wood') {
      const linear = { ...m, strokes: 25, linearDownsample: true };
      await importRecipe(linear);
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('texellab.2.recipes')).wood?.linearDownsample);
      await assertStudyRender(linear);
      assert.equal(studyRequests().filter(url => url.endsWith('engine-2x-linear.rgba.gz')).length, 1);
    }
    await reset();

    const reference = page.getByLabel('Referência da comparação');
    await reference.selectOption('2.2');
    const old = await bundled(m.id, 'illustrated-2.2.png', 'image/png');
    const currentPng = await bundled(m.id, 'illustrated.png', 'image/png');
    assert.equal(await page.locator('.archived-image').getAttribute('src'), old);
    await painting.click();
    assert.equal(await painting.getAttribute('aria-checked'), 'false');
    for (const [name] of paints) assert.equal(await slider(name).inputValue(), '0');
    const old22 = baseline22.find(r => r.id === m.id);
    if (baseKeys(m) === baseKeys(old22)) {
      assert.equal(await page.locator('.stage-image.pixelated').getAttribute('src'), old);
    } else {
      await rendered();
      assert.notEqual(await page.locator('.stage-image.pixelated').getAttribute('src'), currentPng);
    }
    await painting.click();
    assert.equal(await page.locator('.stage-image.pixelated').getAttribute('src'), currentPng);
    await reference.selectOption('original');
  }
  pass('Six real materials switch original, verified output, and every preset parameter');
  pass('Six worker edits match CLI RGBA exactly; buffers are lazy, reused, and selected by crop, size and sampling mode');
  pass('Reference picker shows exact 2.2 PNG bytes and master paint switch toggles and recovers 2.6');
  await advanced(page, false);
  await page.getByRole('button', { name: 'Abrir Tijolo aparente', exact: true }).click();
  const divider = page.getByRole('slider', { name: 'Divisor entre original e ilustrada' });
  await page.locator('.comparison-stage').scrollIntoViewIfNeeded();
  await divider.focus(); await page.keyboard.press('ArrowRight'); assert.equal(await divider.getAttribute('aria-valuenow'), '52');
  const bounds = await page.locator('.comparison-stage').boundingBox();
  await page.mouse.move(bounds.x + bounds.width * 0.52, bounds.y + bounds.height / 2); await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.3, bounds.y + bounds.height / 2, { steps: 6 }); await page.mouse.up();
  assert.equal(await divider.getAttribute('aria-valuenow'), '30'); pass('Comparison divider works with pointer and keyboard');
  await page.getByRole('button', { name: 'Mosaico', exact: true }).click(); assert.equal(await page.locator('.mosaic-square img').count(), 9);
  const cells = await page.locator('.mosaic-square img').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()));
  assert(cells[0].width > 0 && cells[0].height === cells[0].width);
  for (let i = 0; i < cells.length; i++) {
    if (i % 3) assert.equal(cells[i].left, cells[i - 1].right);
    if (i >= 3) assert.equal(cells[i].top, cells[i - 3].bottom);
  }
  await page.getByRole('button', { name: 'Ampliar visualizador' }).click(); assert(await page.getByRole('dialog').isVisible());
  await page.getByRole('dialog').getByRole('button', { name: 'Resultado', exact: true }).click(); await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('dialog').count(), 0); pass('Mosaic, isolated result, expanded view, and Escape');

  // Every control, old and new, drives a real render.
  await advanced();
  await page.getByLabel('Resolução de saída').selectOption('128');
  for (const [name, value] of [['Simplificação', '80'], ['Relevo', '65'], ['Dithering', '78'], ['Delight', '30'], ['Zona morta', '40'],
    ['Rejunte', '50'], ['Veios', '60'], ['Brush Carvão', '0'], ['Oclusão ambiental', '0']])
    await slider(name).fill(value);
  await page.getByRole('button', { name: 'Veios horizontais', exact: true }).click();
  await page.getByRole('button', { name: 'Recorte 2×', exact: true }).click();
  const cropMap = page.getByRole('group', { name: /Posição do recorte/ });
  await cropMap.focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowUp');
  for (const count of [8, 9, 16]) {
    await countPicker.selectOption(String(count));
    assert.equal(await swatches.count(), count);
    assert.equal(await page.locator('.palette-row').count(), count === 8 ? 1 : 2);
  }
  await page.getByLabel('Cor 1 da paleta', { exact: true }).fill('#203040');
  await page.getByLabel('Cor 16 da paleta', { exact: true }).fill('#ffeac7');
  const palette = await readPalette();
  assert.equal(palette[0], '#203040'); assert.equal(palette[15], '#ffeac7');
  const horizontal = await snapshot();
  await page.getByRole('button', { name: 'Veios locais', exact: true }).click();
  const local = await snapshot();
  assert(local !== horizontal, 'Local axis did not update the image');
  await slider('Brush Carvão').fill('94');
  const painted = await snapshot();
  assert(painted !== local, 'Charcoal did not update the image');
  await slider('Oclusão ambiental').fill('67');
  const shaded = await snapshot();
  assert(shaded !== painted, 'AO did not update the image');
  pass('Local axis, charcoal and ambient occlusion independently update the live pixels');
  await slider('Dithering').fill('0');
  await painting.click();
  let last = await snapshot();
  const values = [82, 64, 85];
  for (const [i, [name]] of paints.entries()) {
    await slider(name).fill(String(values[i]));
    const changed = await snapshot();
    assert(changed !== last, `${name} did not change pixels without dithering`);
    last = changed;
  }
  await painting.click(); await painting.click();
  for (const [i, [name]] of paints.entries()) assert.equal(await slider(name).inputValue(), String(values[i]));
  await slider('Dithering').fill('78');
  await page.getByLabel('Costurar bordas').check();
  const finished = await snapshot();
  pass('Paint strokes, variable ink and block shading work with no dithering and survive toggling');
  await page.getByRole('button', { name: 'Exportar textura', exact: true }).click();
  const png = await download('browser-result', page.getByRole('button', { name: 'Baixar PNG' }), '.png');
  const { pixels: exportPixels } = await checkPng(png, { size: 128, palette });
  await page.getByRole('button', { name: 'Exportar textura', exact: true }).click();
  await page.getByRole('radio', { name: /Paleta de cores/ }).check();
  const gpl = await download('browser-palette', page.getByRole('button', { name: 'Baixar GPL' }), '.gpl');
  checkGpl(gpl, palette);
  pass('Edited 16-color ramp exported as exact PNG and standalone GPL');
  await page.getByRole('button', { name: 'Exportar textura', exact: true }).click();
  await page.getByRole('radio', { name: /Pacote completo/ }).check();
  const archive = unzipSync(await download('browser-package', page.getByRole('button', { name: 'Baixar ZIP' }), '.zip'));
  assert.equal(Object.keys(archive).length, 6);
  const saved = JSON.parse(text(archive['recipe.json']));
  assert.deepEqual([saved.strokes, saved.ink, saved.volume], values);
  assert.deepEqual([saved.size, saved.simplify, saved.relief, saved.dither, saved.delight, saved.calm, saved.grout, saved.grain, saved.grainAxis,
    saved.zoom, saved.cropX, saved.cropY, saved.brush, saved.ao, saved.seamless], [128, 80, 65, 78, 30, 40, 50, 60, 'local', 2, 0.75, 0.375, 94, 67, true]);
  assert.deepEqual(saved.palette, palette);
  assert(png.equals(archive['illustrated.png']) && gpl.equals(archive['palette.gpl']));
  await checkMosaic(archive['mosaic-3x3.png'], exportPixels, saved);
  assert.equal((await sharp(archive['preview-4x.png']).metadata()).width, 512);
  assert(archive['source.json']);
  pass('Complete ZIP matches the PNG, GPL, all settings and each pixel of the seamless 3x3 mosaic');
  await page.reload(); await page.waitForLoadState('networkidle');
  await advanced();
  for (const [i, [name]] of paints.entries()) assert.equal(await slider(name).inputValue(), String(values[i]));
  assert.equal(await page.getByLabel('Resolução de saída').inputValue(), '128');
  assert.equal(await page.getByRole('button', { name: 'Recorte 2×', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await slider('Zona morta').inputValue(), '40');
  assert.equal(await slider('Brush Carvão').inputValue(), '94');
  assert.equal(await slider('Oclusão ambiental').inputValue(), '67');
  assert.deepEqual(await readPalette(), palette);
  assert.equal(await page.getByRole('button', { name: 'Veios locais' }).getAttribute('aria-pressed'), 'true');
  assert((await snapshot()) === finished, 'Reload changed the rendered pixels');
  await page.getByRole('button', { name: 'Restaurar parâmetros', exact: true }).click();
  assert.equal(await page.getByLabel('Resolução de saída').inputValue(), '256');
  assert.deepEqual(await readPalette(), materials[0].palette);
  assert.equal(await slider('Brush Carvão').inputValue(), String(materials[0].brush));
  for (const [name, key] of paints) assert.equal(await slider(name).inputValue(), String(materials[0][key]));
  assert.equal(await page.getByRole('button', { name: 'Recorte 1×', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('group', { name: /Posição do recorte/ }).count(), 0);
  pass('Settings persist and reset restores the tested preset');

  await importRecipe({ ...saved, volume: 200 });
  await page.getByRole('alert').filter({ hasText: 'volume' }).waitFor();
  await importRecipe({ ...saved, profile: 'tile' });
  await page.getByRole('alert').filter({ hasText: 'perfil' }).waitFor();
  assert.equal(await page.locator('.stage-image.pixelated').getAttribute('src'), await bundled('brick', 'illustrated.png', 'image/png'));
  await importRecipe(saved);
  assert.equal(await snapshot(), finished, 'The exported recipe did not restore the edited pixels');
  const original20 = JSON.parse(await fs.readFile('scripts/baseline-2.0.json', 'utf8')).recipes.find(m => m.id === 'brick');
  const short = { ...original20, size: 64, palette: original20.palette.slice(0, 6), delight: true };
  await importRecipe(short);
  await page.waitForFunction(() => document.querySelector('.color-count select').value === '6');
  await rendered();
  assert.deepEqual(await readPalette(), short.palette);
  assert.equal(await slider('Delight').inputValue(), '55');
  await importRecipe(original20);
  await page.waitForFunction(() => document.querySelector('.stage-image.pixelated').src.startsWith('data:image/png;base64,'));
  assert.equal(await page.locator('.stage-image.pixelated').getAttribute('src'), await bundled('brick', 'illustrated-2.0.png', 'image/png'));
  for (const [name] of paints) assert.equal(await slider(name).inputValue(), '0');
  const original22 = baseline22.find(m => m.id === 'brick');
  await importRecipe({ ...original22, strokes: 90, ink: 72, volume: 78 });
  await rendered();
  await painting.click();
  await page.waitForFunction(() => document.querySelector('.stage-image.pixelated').src.startsWith('data:image/png;base64,'));
  assert.equal(await page.locator('.stage-image.pixelated').getAttribute('src'), await bundled('brick', 'illustrated-2.2.png', 'image/png'));
  await page.getByRole('button', { name: 'Restaurar parâmetros', exact: true }).click();
  pass('JSON import restores 2.0, 2.2 toggle parity, short ramps and 2.6 and rejects incompatible or invalid recipes');

  const options = { heightPolarity: 'normal', unifiedLight: true, flatBrickFallback: true, seamlessMode: 'periodic', paintingMode: 'on', linearDownsample: true };
  await importRecipe({ ...saved, ...options, unifiedLight: 'true' });
  await page.getByRole('alert').filter({ hasText: 'unifiedLight' }).waitFor();
  await importRecipe({ ...saved, ...options, linearDownsample: 'true' });
  await page.getByRole('alert').filter({ hasText: 'linearDownsample' }).waitFor();
  await importRecipe({ ...saved, ...options, strokes: 0, ink: 0, volume: 0 });
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('texellab.2.recipes')).brick?.paintingMode === 'on');
  assert.equal(await painting.getAttribute('aria-checked'), 'true');
  for (const [name] of paints) assert.equal(await slider(name).inputValue(), '0');
  await slider('Pinceladas').fill('25');
  const forced = await snapshot();
  await page.getByRole('button', { name: 'Exportar textura', exact: true }).click();
  await page.getByRole('radio', { name: /Pacote completo/ }).check();
  const optedInZip = unzipSync(await download('browser-opt-in', page.getByRole('button', { name: 'Baixar ZIP' }), '.zip'));
  const optedInRecipe = JSON.parse(text(optedInZip['recipe.json']));
  for (const [key, value] of Object.entries(options)) assert.equal(optedInRecipe[key], value, `Dropped ${key} on export`);
  const periodicPng = await checkPng(optedInZip['illustrated.png'], optedInRecipe);
  await checkMosaic(optedInZip['mosaic-3x3.png'], periodicPng.pixels, optedInRecipe);
  await page.reload(); await page.waitForLoadState('networkidle');
  await advanced();
  assert.equal(await snapshot(), forced, 'Reload changed the opted-in recipe');
  await painting.click();
  assert.equal(await painting.getAttribute('aria-checked'), 'false');
  assert.equal(await slider('Pinceladas').inputValue(), '25');
  assert.notEqual(await snapshot(), forced);
  await painting.click();
  assert.equal(await snapshot(), forced);
  await page.getByRole('button', { name: 'Restaurar parâmetros', exact: true }).click();
  pass('Opt-in JSON fields round-trip, periodic mosaics export, and the explicit paint switch retains amounts');

  // Painted alternative palette, residual brush and value grouping from the UI, with a recipe.json round-trip.
  const variantPicker = page.getByLabel('Variante da paleta');
  assert.equal(await variantPicker.inputValue(), 'default');
  await variantPicker.selectOption('painted');
  await rendered();
  assert.deepEqual(await readPalette(), [...PAINTED_PALETTES.brick]);
  await page.getByLabel('Modo das pinceladas').selectOption('residual');
  await slider('Agrupamento de valores').fill('45');
  const paintedView = await snapshot();
  await page.getByRole('button', { name: 'Exportar textura', exact: true }).click();
  await page.getByRole('radio', { name: /Pacote completo/ }).check();
  const paintedZip = unzipSync(await download('browser-painted', page.getByRole('button', { name: 'Baixar ZIP' }), '.zip'));
  const paintedRecipe = JSON.parse(text(paintedZip['recipe.json']));
  assert.deepEqual([paintedRecipe.palette, paintedRecipe.paletteMode, paintedRecipe.splitAt, paintedRecipe.brushMode, paintedRecipe.valueGrouping],
    [[...PAINTED_PALETTES.brick], 'profile', 0, 'residual', 45]);
  await checkPng(paintedZip['illustrated.png'], paintedRecipe);
  await assertStudyRender({ ...paintedRecipe, id: 'brick' });
  await importRecipe({ ...paintedRecipe, brushMode: 'wet' });
  await page.getByRole('alert').filter({ hasText: 'brushMode' }).waitFor();
  await importRecipe({ ...paintedRecipe, valueGrouping: 140 });
  await page.getByRole('alert').filter({ hasText: 'valueGrouping' }).waitFor();
  await variantPicker.selectOption('default');
  await rendered();
  assert.deepEqual(await readPalette(), materials[0].palette);
  await importRecipe(paintedRecipe);
  // The file is read asynchronously and the previous blob is still on screen.
  await page.waitForFunction(() => document.querySelector('.palette-variant select').value === 'painted');
  assert.equal(await snapshot(), paintedView, 'The painted recipe.json did not restore the pixels');
  assert.equal(await variantPicker.inputValue(), 'painted');
  assert.equal(await page.getByLabel('Modo das pinceladas').inputValue(), 'residual');
  assert.equal(await slider('Agrupamento de valores').inputValue(), '45');
  await page.getByRole('button', { name: 'Restaurar parâmetros', exact: true }).click();
  await page.getByRole('button', { name: 'Abrir Pedra com musgo', exact: true }).click();
  await variantPicker.selectOption('painted');
  await rendered();
  assert.deepEqual(await page.locator('.palette-row').evaluateAll(rows => rows.map(row => row.childElementCount)), [8, 8]);
  const paintedStone = await page.evaluate(() => JSON.parse(localStorage.getItem('texellab.2.recipes')).stone);
  assert.deepEqual([paintedStone.palette, paintedStone.splitAt, paintedStone.paletteMode], [[...PAINTED_PALETTES.stone], 8, 'profile']);
  await page.getByRole('button', { name: 'Restaurar parâmetros', exact: true }).click();
  await page.getByRole('button', { name: 'Abrir Tijolo aparente', exact: true }).click();
  pass('UI painted palette (brick + stone splitAt 8), residual brush and value grouping match the CLI and round-trip through recipe.json');

  await slider('Traço vivo').fill('37');
  const beforeStyle = await snapshot();
  const stylePicker = page.getByLabel('Direção de arte');
  await stylePicker.selectOption('warcraft3');
  assert.equal(await slider('Traço vivo').inputValue(), '42');
  assert.equal(await slider('Desgaste de aresta').inputValue(), '45');
  assert.equal(await slider('Variação por peça').inputValue(), '40');
  assert.equal(await page.getByLabel('Modo Kuwahara').inputValue(), 'soft4');
  assert.equal(await page.getByLabel('Modo de paleta').inputValue(), 'profile');
  assert.equal(await page.getByLabel('Rampas irmãs').inputValue(), '4');
  await page.getByLabel('Rampas irmãs').selectOption('2');
  await rendered();
  await page.getByRole('button', { name: 'Exportar textura', exact: true }).click();
  await page.getByRole('radio', { name: /Pacote completo/ }).check();
  const styleZip = unzipSync(await download('browser-art-direction', page.getByRole('button', { name: 'Baixar ZIP' }), '.zip'));
  const styledRecipe = JSON.parse(text(styleZip['recipe.json'])), brickPreset = materials.find(m => m.id === 'brick');
  assert.deepEqual(styledRecipe.palette, brickPreset.palette, 'Browser JSON must keep the base ramp');
  assert.deepEqual([styledRecipe.edgeWear, styledRecipe.pieceVariation, styledRecipe.pieceVariationRamps, styledRecipe.kuwaharaMode], [45, 40, 2, 'soft4']);
  const [styleRgb, styleHeight] = await studyInputs(brickPreset);
  const styleRender = stylize(styleRgb, styleHeight, styledRecipe);
  assert.equal(styleRender.palette.length, brickPreset.palette.length * 2);
  checkGpl(styleZip['palette.gpl'], styleRender.palette);
  const stylePng = await checkPng(styleZip['illustrated.png'], { size: styledRecipe.size, palette: styleRender.palette });
  assert.equal(stylePng.sha256Rgba, sha256(styleRender.pixels), 'Browser styled PNG differs from CLI RGBA');
  await importRecipe({ ...styledRecipe, pieceVariationRamps: 3 });
  await page.getByRole('alert').filter({ hasText: 'pieceVariationRamps' }).waitFor();
  await page.getByRole('button', { name: 'Desfazer estilo', exact: true }).click();
  assert.equal(await snapshot(), beforeStyle, 'Undo did not recover the previous edit');
  await importRecipe(styledRecipe);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('texellab.2.recipes')).brick?.pieceVariation === 40);
  const replay = await checkPng(Buffer.from((await snapshot()).split(',')[1], 'base64'), { size: styledRecipe.size, palette: styleRender.palette });
  assert.equal(replay.sha256Rgba, stylePng.sha256Rgba, 'Browser style JSON replay changed pixels');
  await page.getByRole('button', { name: 'Restaurar parâmetros', exact: true }).click();
  pass('Browser art shortcut, individual controls, full GPL/small JSON, replay and undo on a study');

  assert.equal(await stylePicker.locator('option[value=guache]').textContent(), 'Guache limpo (Proposta)');
  for (const target of [stylePicker, stylePicker.locator('option[value=guache]')])
    assert.match(await target.getAttribute('title'), /TROCA a paleta/, 'Nothing warns that guache replaces the palette');
  await checkGuacheStudies(stylePicker);

  // Undo gives back the whole recipe: an edited odd ramp, its splitAt and every value that guache overwrites.
  const polarity = page.getByLabel('Polaridade da altura');
  const undoStyle = page.getByRole('button', { name: 'Desfazer estilo', exact: true });
  await page.getByRole('button', { name: 'Abrir Pedra com musgo', exact: true }).click();
  await countPicker.selectOption('15');
  await page.getByLabel('Cor 15 da paleta', { exact: true }).fill('#b5ce86');
  await slider('Traço vivo').fill('37');
  await slider('Variação por peça').fill('22');
  await polarity.selectOption('normal');
  const beforeGuache = await snapshot(), editedStone = await storedRecipe('stone');
  assert.deepEqual([editedStone.palette.length, editedStone.splitAt, editedStone.heightPolarity, editedStone.ink, editedStone.pieceVariation], [15, 7, 'normal', 37, 22]);
  await stylePicker.selectOption('guache');
  await rendered();
  const guachedStone = await storedRecipe('stone');
  assert.deepEqual(guachedStone, { ...editedStone, ...artStylePatch(editedStone, 'guache') }, 'Guache changed a field outside its patch');
  assert.deepEqual([guachedStone.palette, guachedStone.splitAt], [[...PAINTED_PALETTES.stone], 8]);
  await undoStyle.click();
  assert.equal(await snapshot(), beforeGuache, 'Undo did not restore the pixels');
  assert.deepEqual(await storedRecipe('stone'), editedStone, 'Undo did not restore the whole recipe');
  assert.equal(await undoStyle.count(), 0);
  await page.getByRole('button', { name: 'Restaurar parâmetros', exact: true }).click();
  // Same over an extracted ramp, which guache must not replace.
  await page.getByRole('button', { name: 'Abrir Tijolo aparente', exact: true }).click();
  await page.getByLabel('Modo de paleta').selectOption('extract');
  await page.getByLabel('Modo de tom do tijolo').selectOption('balanced');
  await rendered();
  const extractedBrick = await storedRecipe('brick');
  await stylePicker.selectOption('guache');
  await rendered();
  const extractedGuache = await storedRecipe('brick');
  assert.deepEqual([extractedGuache.palette, extractedGuache.splitAt, extractedGuache.paletteMode, extractedGuache.brickToneMode, extractedGuache.brushMode],
    [brickPreset.palette, 0, 'extract', 'balanced', 'residual']);
  await undoStyle.click();
  assert.deepEqual(await storedRecipe('brick'), extractedBrick, 'Undo did not restore the extracted recipe');
  await page.getByRole('button', { name: 'Restaurar parâmetros', exact: true }).click();
  pass('Guache undo restores the whole recipe (deep equal), with an odd edited ramp and its splitAt; extract keeps its ramp; tooltips announce the palette swap');

  // Height polarity, seam mode and linear downsampling have their own controls.
  const stonePreset = materials.find(m => m.id === 'stone');
  const sew = page.getByLabel('Costurar bordas'), seamMode = page.getByLabel('Modo da costura'), linearBox = page.getByLabel('Reduzir em luz linear');
  await page.getByRole('button', { name: 'Abrir Pedra com musgo', exact: true }).click();
  assert.deepEqual([await polarity.inputValue(), await linearBox.isChecked(), await seamMode.count()], ['', false, 0]);
  for (const heightPolarity of ['auto', 'normal', 'inverted']) {
    await polarity.selectOption(heightPolarity);
    await assertStudyRender({ ...stonePreset, heightPolarity });
    assert.equal((await storedRecipe('stone')).heightPolarity, heightPolarity);
  }
  await polarity.selectOption({ label: 'Legado (heurística por passe)' });
  await verifiedPng();
  assert(!('heightPolarity' in await storedRecipe('stone')), 'Legacy polarity must be a missing key');
  await linearBox.check();
  await assertStudyRender({ ...stonePreset, linearDownsample: true });
  await linearBox.uncheck();
  await verifiedPng();
  await sew.check();
  assert.equal(await seamMode.inputValue(), 'legacy');
  await assertStudyRender({ ...stonePreset, seamless: true });
  const legacySeam = await snapshot();
  await seamMode.selectOption('periodic');
  await assertStudyRender({ ...stonePreset, seamless: true, seamlessMode: 'periodic' });
  assert.notEqual(await snapshot(), legacySeam, 'Seam mode had no effect with the seam on');
  await sew.uncheck();
  assert.equal(await seamMode.count(), 0, 'Seam mode is only meaningful with the seam on');
  await assertStudyRender({ ...stonePreset, seamlessMode: 'periodic' });
  const { sha256Rgba: unsewn } = await checkPng(Buffer.from((await snapshot()).split(',')[1], 'base64'), stonePreset);
  assert.equal(unsewn, (await checkPng('public/materials/stone/illustrated.png', stonePreset)).sha256Rgba, 'Seam mode changed a preset without the seam');
  await page.getByRole('button', { name: 'Restaurar parâmetros', exact: true }).click();
  pass('Height polarity (legacy = missing key), linear downsampling and seam mode controls match the CLI and only appear when they apply');

  await page.getByRole('button', { name: 'Abrir Pedra com musgo', exact: true }).click();
  await countPicker.selectOption('15');
  await page.getByLabel('Cor 15 da paleta', { exact: true }).fill('#b5ce86');
  await rendered();
  assert.deepEqual(await page.locator('.palette-row').evaluateAll(rows => rows.map(row => row.childElementCount)), [7, 8]);
  const odd = await page.evaluate(() => JSON.parse(localStorage.getItem('texellab.2.recipes')).stone);
  assert.equal(odd.splitAt, 7); assert.equal(odd.palette.length, 15); assert.equal(odd.palette.at(-1), '#b5ce86');
  await page.getByRole('button', { name: 'Restaurar parâmetros', exact: true }).click();
  pass('Odd two-material ramps keep both groups and the last editable swatch');

  // The tile preset ships with a 4x crop: the comparison shows that block and the export is the verified PNG.
  await page.getByRole('button', { name: 'Abrir Azulejo floral', exact: true }).click();
  assert.equal(await slider('Variação por peça').count(), 0);
  assert(await page.getByRole('group', { name: /Posição do recorte/ }).isVisible());
  await page.waitForFunction(() => document.querySelector('.stage-image:not(.pixelated)')?.getAttribute('src')?.startsWith('blob:'));
  assert((await page.locator('.label-left').textContent()).includes('4×'));
  await page.getByRole('button', { name: 'Exportar textura', exact: true }).click();
  const tile = await download('tile-result', page.getByRole('button', { name: 'Baixar PNG' }), '.png');
  assert(tile.equals(await fs.readFile('public/materials/tile/illustrated.png')));
  await page.getByRole('button', { name: 'Recorte 1×', exact: true }).click(); await rendered();
  assert.equal(await page.getByRole('group', { name: /Posição do recorte/ }).count(), 0);
  await page.getByRole('button', { name: 'Restaurar parâmetros', exact: true }).click();
  pass('Crop picker, cropped comparison, and the 2x2 tile preset exported bit for bit');

  await page.getByRole('button', { name: 'Ver biblioteca', exact: true }).click();
  await page.getByLabel('Buscar material').fill('azulejo'); assert.equal(await page.locator('.large-card').count(), 1);
  await page.getByRole('button', { name: 'Originais', exact: true }).click();
  assert.equal(await page.locator('.large-card img').getAttribute('src'), await bundled('tile', 'original.webp', 'image/webp'));
  await page.getByLabel('Buscar material').fill('no-matching-texture'); assert(await page.getByText('Nenhum material encontrado').isVisible());
  await page.getByRole('button', { name: 'Limpar filtros' }).click();
  await page.getByLabel('Filtrar categoria').selectOption('Metal'); assert.equal(await page.locator('.large-card').count(), 1);
  await page.getByText('Fontes e licenças', { exact: true }).click(); assert.equal(await page.locator('.sources-list a').count(), 6);
  const collection = unzipSync(await download('collection', page.getByRole('link', { name: 'Baixar coleção CC0' }), '.zip'));
  for (const m of materials) {
    assert(collection[`${m.id}/illustrated.png`] && (collection[`${m.id}/original.jpg`] || collection[`${m.id}/original.webp`]));
    const settings = JSON.parse(text(collection[`${m.id}/recipe.json`]));
    assert.deepEqual([settings.strokes, settings.ink, settings.volume], [m.strokes, m.ink, m.volume]);
    assert.deepEqual([settings.brush, settings.ao, settings.palette], [m.brush, m.ao, m.palette]);
    checkGpl(collection[`${m.id}/palette.gpl`], m.palette);
  }
  pass('Library search, category filters, original images, source credits, and the collection download');
  await page.getByRole('link', { name: 'Pipeline', exact: true }).click();
  await page.getByLabel('Material do pipeline').selectOption('3');
  await page.getByRole('button', { name: /05\s?Relevo seletivo/ }).click();
  assert(await page.locator('#step-4').isVisible());
  await page.getByRole('button', { name: /06\s?Rejunte e bordas/ }).click();
  assert(await page.locator('#step-5').isVisible());
  for (const [i, name] of ['Volume por bloco', 'Pinceladas', 'Traço vivo', 'Trama e carvão'].entries()) {
    await page.getByRole('button', { name: new RegExp(name) }).click();
    assert(await page.locator(`#step-${i + 6}`).isVisible());
  }
  await page.getByRole('button', { name: 'Ver relatório de testes' }).click(); assert.equal(await page.locator('.report-table>div').count(), 6);
  const report = JSON.parse(text(await download('test-report', page.getByRole('link', { name: 'Baixar relatório JSON' }), '.json')));
  assert.equal(report.tests.length, 6);
  assert(report.tests.every((t, i) => t.mosaic === '9 identical tiles' &&
    t.oppositeEdges === (materials[i].seamless && materials[i].seamlessMode !== 'periodic' ? 'identical' : 'periodic')));
  assert.equal(report.engine, 'TexelLab 2.6');
  for (const file of ['src/data/test-report.json', 'public/downloads/test-report.json'])
    assert.deepEqual(report, JSON.parse(await fs.readFile(file, 'utf8')));
  for (const m of materials) {
    const entry = report.tests.find(t => t.material === m.name);
    const [rgb, height] = await studyInputs(m);
    const result = stylize(rgb, height, m);
    const published = await checkPng(`public/materials/${m.id}/illustrated.png`, m);
    const bundledPng = await checkPng(`src/assets/materials/${m.id}/illustrated.png`, m);
    assert.equal(entry.sha256Rgba, published.sha256Rgba, `${m.id}: stale RGBA hash in report`);
    assert.equal(entry.sha256Rgba, bundledPng.sha256Rgba);
    assert.equal(entry.sha256Rgba, sha256(result.pixels));
    assert.equal(entry.sha256Png, published.sha256Png, `${m.id}: stale published PNG hash in report`);
    assert.equal(entry.sha256PngCli, sha256(await encodeTile(result.pixels, m)), `${m.id}: stale CLI PNG hash in report`);
    for (const [, key] of paints) {
      const without = stylize(rgb, height, { ...m, [key]: 0 }).indices;
      const changedPixels = result.indices.reduce((count, index, i) => count + Number(index !== without[i]), 0);
      assert.deepEqual(entry.painting[key], { amount: m[key], changedPixels }, `${m.id}: stale ${key} count in report`);
    }
  }
  pass('Reported hashes and painting counts match published PNGs and current CLI renders for all six studies');
  for (const version of ['2.0', '2.1', '2.2'])
    assert.equal(report.compatibility.filter(t => t.recipe === version && t.pixels === 'identical' && t.png === 'identical').length, 6);
  await page.keyboard.press('Escape');
  const scriptZip = unzipSync(await download('pipeline-download', page.getByRole('link', { name: 'Baixar o script' }), '.zip'));
  for (const file of ['engine.mjs', 'resample.mjs', 'cli.mjs', 'browser.mjs', 'worker.mjs', 'presets.json', 'README.md'])
    assert.equal(text(scriptZip[file]).trim(), (await fs.readFile('pipeline/' + file, 'utf8')).trim(), file + ' differs from the repository');
  pass('Annotated pipeline, material anatomy, test report, and a runnable script identical to the repository');
  await page.getByRole('link', { name: 'Laboratório', exact: true }).click();
  await page.getByRole('button', { name: 'Importar textura', exact: true }).click();
  await page.getByLabel('Arquivo da textura').setInputFiles({ name: 'invalido.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') });
  assert(await page.getByRole('alert').isVisible());
  await page.getByLabel('Arquivo da textura').setInputFiles('public/materials/wood/original.jpg');
  await page.getByLabel('Nome do material').fill('Madeira de teste');
  await page.getByLabel('Perfil de material').selectOption('wood');
  assert(await page.getByRole('radio', { name: /Extrair da foto/ }).isChecked(), 'ImportDialog did not default to Extrair da foto');
  assert(await page.getByRole('radio', { name: /Usar paleta do perfil/ }).isVisible(), 'ImportDialog missing profile palette option');
  await page.getByLabel('Aproximar bordas para repetição').check();
  const requestsBeforeUpload = rgbaRequests.length;
  await page.getByRole('button', { name: 'Abrir no laboratório' }).click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('texellab.2.materials') || '[]')[0]?.result?.startsWith('data:image/png'), undefined, { timeout: 20000 });
  const uploadedMeta = await page.evaluate(() => JSON.parse(localStorage.getItem('texellab.2.materials') || '[]')[0]);
  assert.deepEqual([uploadedMeta.paletteMode, uploadedMeta.delightUniform, uploadedMeta.splitMode, uploadedMeta.minSpan], ['extract', true, 'kmeans2', 0.11]);
  assert.equal(rgbaRequests.length, requestsBeforeUpload, 'A local photo requested a prepared study buffer');
  assert.equal(await page.locator('.material-card').count(), 7);
  assert.equal(await page.locator('.file-name strong').textContent(), 'Madeira de teste');
  await advanced();
  for (const [name, key] of paints) assert.equal(await slider(name).inputValue(), String(materials.find(m => m.id === 'wood')[key]));
  assert.equal(await slider('Delight').inputValue(), '55'); assert.equal(await slider('Veios').inputValue(), '85');
  assert(await sew.isChecked());
  assert.deepEqual([uploadedMeta.seamless, uploadedMeta.seamlessMode, await seamMode.inputValue()], [true, 'periodic', 'periodic']);
  assert.equal(await polarity.count(), 0, 'Height polarity shown for a photo without a height map');
  // New imports blend opposite edges without copying them; the legacy mode still matches both borders exactly.
  const unmatchedBorder = async () => {
    await page.getByRole('button', { name: 'Exportar textura', exact: true }).click();
    const uploaded = await download('uploaded-result', page.getByRole('button', { name: 'Baixar PNG' }), '.png');
    const pixels = await sharp(uploaded).removeAlpha().raw().toBuffer();
    let count = 0;
    for (let i = 0; i < 256; i++) for (let c = 0; c < 3; c++)
      count += Number(pixels[(i * 256) * 3 + c] !== pixels[(i * 256 + 255) * 3 + c]) + Number(pixels[i * 3 + c] !== pixels[(255 * 256 + i) * 3 + c]);
    return count;
  };
  assert(await unmatchedBorder() > 0, 'A new import duplicated its border');
  await seamMode.selectOption('legacy');
  await rendered();
  assert.equal(await unmatchedBorder(), 0, 'The legacy seam did not match the borders');
  await seamMode.selectOption('periodic');
  pass('Upload validation, extract-by-default import options, real photo processing, persistent material, and optional matched borders');
  await stylePicker.selectOption('quake');
  assert.equal(await page.getByLabel('Modo de paleta').inputValue(), 'extract');
  assert.equal(await slider('Hue shift').inputValue(), '25');
  await rendered();
  await page.getByRole('button', { name: 'Desfazer estilo', exact: true }).click();
  assert.equal(await slider('Hue shift').inputValue(), '50');
  pass('Quake keeps the imported-photo palette mode and undo restores its hue shift');
  const uploadedRecipe = await storedRecipe(uploadedMeta.id);
  await stylePicker.selectOption('guache');
  await rendered();
  const uploadedGuache = await storedRecipe(uploadedMeta.id);
  assert.deepEqual([uploadedGuache.paletteMode, uploadedGuache.palette, uploadedGuache.brushMode], ['extract', uploadedMeta.palette, 'residual']);
  await undoStyle.click();
  assert.deepEqual(await storedRecipe(uploadedMeta.id), uploadedRecipe, 'Undo did not restore the imported recipe');
  await page.getByRole('button', { name: 'Importar textura', exact: true }).click();
  await page.getByLabel('Arquivo da textura').setInputFiles('public/materials/plaster/original.jpg');
  await page.getByLabel('Aproximar bordas para repetição').uncheck();
  await page.getByRole('button', { name: 'Abrir no laboratório' }).click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('texellab.2.materials'))[1]?.result, undefined, { timeout: 20000 });
  const unsewnMeta = await page.evaluate(() => JSON.parse(localStorage.getItem('texellab.2.materials'))[1]);
  assert.deepEqual([unsewnMeta.seamless, unsewnMeta.seamlessMode, await seamMode.count()], [false, 'periodic', 0]);
  await sew.check();
  assert.equal(await seamMode.inputValue(), 'periodic');
  pass('Guache keeps the extracted ramp of an imported photo, and imports start in the periodic seam mode even with the seam off');

  // A material saved by version 2.0 (boolean delight, no 2.1 fields) keeps its stored picture and neutral parameters.
  const legacyWood = JSON.parse(await fs.readFile('scripts/baseline-2.1.json', 'utf8')).recipes.find(m => m.id === 'wood');
  await page.evaluate(wood => {
    const [m] = JSON.parse(localStorage.getItem('texellab.2.materials'));
    for (const key of ['zoom', 'cropX', 'cropY', 'calm', 'grain', 'grainAxis', 'grout', 'brush', 'ao', 'strokes', 'ink', 'volume',
      'paletteMode', 'hueShift', 'delightUniform', 'splitMode', 'minSpan', 'seamlessMode', 'extractedPalette']) delete m[key];
    localStorage.setItem('texellab.2.materials', JSON.stringify([{ ...m, id: 'local-legacy', name: 'Legado 2.0', delight: true, seamless: false }]));
    localStorage.setItem('texellab.2.recipes', JSON.stringify({ wood, plaster: { profile: 'plaster', size: 256, simplify: 70, relief: 27, dither: 12, palette: ['#484238', '#645647', '#817357', '#9e906a', '#b4a781', '#c7bf99', '#dad0af', '#e9e0c6'], seamless: false, delight: false } }));
  }, legacyWood);
  await page.reload(); await page.waitForLoadState('networkidle');
  await advanced();
  await page.getByRole('button', { name: 'Abrir Legado 2.0', exact: true }).click();
  for (const [name] of paints) assert.equal(await slider(name).inputValue(), '0');
  assert((await page.locator('.stage-image.pixelated').getAttribute('src')).startsWith('data:image/png'));
  assert.equal(await slider('Delight').inputValue(), '55'); assert.equal(await slider('Zona morta').inputValue(), '0'); assert.equal(await slider('Veios').inputValue(), '0');
  assert.equal(await slider('Brush Carvão').inputValue(), '0'); assert.equal(await slider('Oclusão ambiental').inputValue(), '0');
  await page.getByRole('button', { name: 'Abrir Reboco antigo', exact: true }).click(); await rendered();
  assert.equal(await slider('Simplificação').inputValue(), '70'); assert.equal(await slider('Zona morta').inputValue(), '0'); assert.equal(await slider('Delight').inputValue(), '0');
  await page.getByRole('button', { name: 'Abrir Madeira rústica', exact: true }).click();
  assert.deepEqual(await readPalette(), legacyWood.palette);
  assert.equal(await slider('Brush Carvão').inputValue(), '0'); assert.equal(await slider('Oclusão ambiental').inputValue(), '0');
  assert.equal(await slider('Veios').inputValue(), '85'); assert.equal(await slider('Delight').inputValue(), '20');
  assert(!await page.getByLabel('Costurar bordas').isChecked());
  pass('2.0 and 2.1 materials retain palette, legacy parameters and neutral new stages');

  for (const version of ['2.0', '2.1', '2.2']) {
    const baseline = JSON.parse(await fs.readFile(`scripts/baseline-${version}.json`, 'utf8'));
    await page.evaluate(recipes => {
      localStorage.setItem('texellab.2.recipes', JSON.stringify(Object.fromEntries(recipes.map(r => [r.id, r]))));
    }, baseline.recipes);
    await page.reload(); await page.waitForLoadState('networkidle');
    for (const r of baseline.recipes) {
      await page.getByRole('button', { name: 'Abrir ' + r.name, exact: true }).click();
      for (const [name] of paints) assert.equal(await slider(name).inputValue(), '0');
      const src = await page.locator('.stage-image.pixelated').getAttribute('src');
      assert(src.startsWith('data:image/png;base64,'), `${version} ${r.name}: missing verified preset`);
      assert.equal(sha256(Buffer.from(src.split(',')[1], 'base64')), baseline.png[r.id]);
    }
  }
  pass('All 18 exact legacy recipes reopen with the original PNG bytes, without browser resampling');

  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.waitForLoadState('networkidle');
  for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844], [320, 740]]) {
    await resize(width, height);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Overflow at ${width}`);
    if (width === 1440) await page.screenshot({ path: 'artifacts/lab-desktop.png' });
    if (width === 390) await page.screenshot({ path: 'artifacts/lab-mobile.png', fullPage: true });
  }
  await page.getByRole('button', { name: 'Abrir Pedra com musgo', exact: true }).click();
  await advanced();
  for (const width of [1440, 1024, 768, 390, 320]) {
    await resize(width, 850);
    assert(await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.palette-row')];
      return document.documentElement.scrollWidth <= innerWidth && rows.length === 2 &&
        rows.every(row => row.childElementCount === 8 && [...row.children].every(c => c.clientWidth >= 24)) &&
        [...document.querySelectorAll('.inspector-section')].every(el => el.scrollWidth <= el.clientWidth);
    }), `16-swatch inspector overflow at ${width}`);
  }
  pass('No horizontal overflow with 16 editable colors at five desktop, tablet, and mobile widths');

  // The built page is one file: opened from disk, with no server, it still shows and reprocesses the materials.
  const alone = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  watch(alone, 'standalone: ');
  await alone.goto('file://' + path.resolve('dist/index.html')); await alone.waitForLoadState('networkidle');
  assert.equal(await alone.locator('.material-card').count(), 6);
  assert.equal(await alone.evaluate(() => [...document.images].filter(i => !i.complete || !i.naturalWidth).length), 0);
  await alone.getByRole('button', { name: 'Abrir Reboco antigo', exact: true }).click();
  await advanced(alone);
  await slider('Zona morta', alone).fill('80'); await rendered(alone);
  await alone.close();
  pass('Standalone index.html opened from disk shows every image and renders locally');

  // Vite serves public/ before transformed modules in development. Exercise the worker
  // and the raw CLI imports here, not just in the single-file production build.
  const dev = await createServer({ server: { ...localServer, hmr: false }, logLevel: 'error' });
  try {
    await dev.listen();
    const live = await browser.newPage({ reducedMotion: 'reduce' });
    watch(live, 'dev: ');
    let workers = 0;
    live.on('worker', () => workers++);
    await live.goto(dev.resolvedUrls.local[0]);
    await live.getByLabel('Quantidade de cores').selectOption('16');
    await advanced(live);
    await slider('Brush Carvão', live).fill('100'); await rendered(live);
    assert(workers > 0);
    const [legacy, off, linear] = await live.evaluate(async ({ source, recipe }) => {
      const { decode } = await import('/pipeline/browser.mjs?import');
      const digest = async settings => {
        const bytes = await decode(source, settings, recipe.size * 2);
        return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
      };
      return Promise.all([digest(recipe), digest({ ...recipe, linearDownsample: false }), digest({ ...recipe, linearDownsample: true })]);
    }, checker);
    assert.equal(legacy, off, 'Explicit false changed the legacy Canvas sample');
    assert.equal(linear, checker.linearHash, 'Linear Canvas sample differs from CLI with the same source');
    assert.notEqual(linear, legacy);
    pass('Browser and CLI use the same linear sampler with identical input; legacy Canvas output is unchanged');
    await live.close();
    pass('Development server loads the CLI as text and reprocesses through a Web Worker');
  } finally { await dev.close(); }

  assert.deepEqual(errors, []); pass('No browser runtime or console errors');
  await fs.writeFile('artifacts/ui-tests.json', JSON.stringify({ passed: results.length, tests: results, errors }, null, 2));
} finally { await browser?.close(); await built?.close(); }
