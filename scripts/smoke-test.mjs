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
import { normalizeRecipe, stylize } from '../pipeline/engine.mjs';
import { checkGpl, checkMosaic, checkPng, sha256 } from './check-output.mjs';

const localServer = { host: '127.0.0.1', port: 0, open: false };
let built;
await fs.mkdir('artifacts', { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
const errors = [];
const watch = (p, tag = '') => {
  p.on('pageerror', e => errors.push(tag + e.message));
  p.on('console', m => { if (m.type() === 'error') errors.push(tag + m.text()); });
};
watch(page);
const rgbaRequests = [];
page.on('request', request => {
  const { pathname } = new URL(request.url());
  if (pathname.endsWith('.rgba.gz')) rgbaRequests.push(pathname);
});
const results = [];
const pass = (name) => { results.push(name); console.log('PASS', name); };
const materials = JSON.parse(await fs.readFile('src/data/materials.json', 'utf8'));
const baseline22 = JSON.parse(await fs.readFile('scripts/baseline-2.2.json', 'utf8')).recipes;
const baseKeys = r => {
  const n = normalizeRecipe(r);
  return JSON.stringify([n.profile, n.size, n.zoom, n.cropX, n.cropY, n.delight, n.calm, n.simplify, n.grain, n.grainAxis,
    n.relief, n.ao, n.grout, n.dither, n.brush, n.palette, n.splitAt, n.seamless]);
};
const bundled = async (id, file, mime) => `data:${mime};base64,` + (await fs.readFile(`src/assets/materials/${id}/${file}`)).toString('base64');
const text = bytes => new TextDecoder().decode(bytes);
const slider = (name, p = page) => p.getByRole('slider', { name, exact: true });
const importRecipe = recipe => page.getByLabel('Arquivo da receita').setInputFiles({
  name: 'recipe.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(recipe)),
});
const paints = [['Pinceladas', 'strokes'], ['Traço vivo', 'ink'], ['Volume por bloco', 'volume']];
const painting = page.getByRole('switch', { name: 'Pintura orgânica' });
const advanced = async (p = page, open = true) => {
  const details = p.locator('.advanced-settings');
  const isOpen = await details.evaluate(el => el.open);
  if (isOpen !== open) await details.locator('summary').click();
};
const countPicker = page.getByLabel('Quantidade de cores');
const swatches = page.locator('.palette-strip input[type=color]');
const readPalette = () => swatches.evaluateAll(inputs => inputs.map(input => input.value));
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
  await page.getByLabel('Aproximar bordas para repetição').check();
  const requestsBeforeUpload = rgbaRequests.length;
  await page.getByRole('button', { name: 'Abrir no laboratório' }).click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('texellab.2.materials') || '[]')[0]?.result?.startsWith('data:image/png'), undefined, { timeout: 20000 });
  assert.equal(rgbaRequests.length, requestsBeforeUpload, 'A local photo requested a prepared study buffer');
  assert.equal(await page.locator('.material-card').count(), 7);
  assert.equal(await page.locator('.file-name strong').textContent(), 'Madeira de teste');
  await advanced();
  for (const [name, key] of paints) assert.equal(await slider(name).inputValue(), String(materials.find(m => m.id === 'wood')[key]));
  assert.equal(await slider('Delight').inputValue(), '55'); assert.equal(await slider('Veios').inputValue(), '85');
  assert(await page.getByLabel('Costurar bordas').isChecked());
  await page.getByRole('button', { name: 'Exportar textura', exact: true }).click();
  const uploaded = await download('uploaded-result', page.getByRole('button', { name: 'Baixar PNG' }), '.png');
  const pixels = await sharp(uploaded).removeAlpha().raw().toBuffer();
  for (let i = 0; i < 256; i++) for (let c = 0; c < 3; c++) {
    assert.equal(pixels[(i * 256) * 3 + c], pixels[(i * 256 + 255) * 3 + c]);
    assert.equal(pixels[i * 3 + c], pixels[(255 * 256 + i) * 3 + c]);
  }
  pass('Upload validation, real photo processing, persistent material, and optional matched borders');

  // A material saved by version 2.0 (boolean delight, no 2.1 fields) keeps its stored picture and neutral parameters.
  const legacyWood = JSON.parse(await fs.readFile('scripts/baseline-2.1.json', 'utf8')).recipes.find(m => m.id === 'wood');
  await page.evaluate(wood => {
    const [m] = JSON.parse(localStorage.getItem('texellab.2.materials'));
    for (const key of ['zoom', 'cropX', 'cropY', 'calm', 'grain', 'grainAxis', 'grout', 'brush', 'ao', 'strokes', 'ink', 'volume']) delete m[key];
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
} finally { await browser.close(); await built?.close(); }
