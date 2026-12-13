import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';
import sharp from 'sharp';
import { unzipSync } from 'fflate';

const base = process.env.BASE_URL || 'http://localhost:4173';
await fs.mkdir('artifacts', { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
const errors = [];
const watch = (p, tag = '') => {
  p.on('pageerror', e => errors.push(tag + e.message));
  p.on('console', m => { if (m.type() === 'error') errors.push(tag + m.text()); });
};
watch(page);
const results = [];
const pass = (name) => { results.push(name); console.log('PASS', name); };
const materials = JSON.parse(await fs.readFile('src/data/materials.json', 'utf8'));
const bundled = async (id, file, mime) => `data:${mime};base64,` + (await fs.readFile(`src/assets/materials/${id}/${file}`)).toString('base64');
const text = bytes => new TextDecoder().decode(bytes);
const slider = (name, p = page) => p.getByRole('slider', { name, exact: true });
const rendered = (p = page) => p.waitForFunction(() => document.querySelector('.stage-image.pixelated')?.getAttribute('src')?.startsWith('blob:'), undefined, { timeout: 20000 });
const download = async (name, button, ext) => {
  const promise = page.waitForEvent('download');
  await button.click();
  const d = await promise;
  assert(d.suggestedFilename().endsWith(ext));
  const file = 'artifacts/' + name + ext;
  await d.saveAs(file); return fs.readFile(file);
};
try {
  await page.goto(base); await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('.material-card').count(), 6);
  for (const m of materials) {
    await page.getByRole('button', { name: 'Abrir ' + m.name, exact: true }).click();
    assert.equal(await page.locator('.file-name strong').textContent(), m.name);
    assert.equal(await page.locator('.stage-image.pixelated').getAttribute('src'), await bundled(m.id, 'illustrated.png', 'image/png'));
    assert.equal(await page.getByLabel('Resolução de saída').inputValue(), String(m.size));
    assert.equal(await page.getByRole('button', { name: `Recorte ${m.zoom || 1}×`, exact: true }).getAttribute('aria-pressed'), 'true');
    for (const [name, key] of [['Delight', 'delight'], ['Zona morta', 'calm'], ['Veios', 'grain'], ['Rejunte', 'grout']])
      assert.equal(await slider(name).inputValue(), String(m[key] || 0));
  }
  pass('Six real materials switch original, verified output, and every preset parameter');
  await page.getByRole('button', { name: 'Abrir Tijolo aparente', exact: true }).click();
  const divider = page.getByRole('slider', { name: 'Divisor entre original e ilustrada' });
  await divider.focus(); await page.keyboard.press('ArrowRight'); assert.equal(await divider.getAttribute('aria-valuenow'), '52');
  const bounds = await page.locator('.comparison-stage').boundingBox();
  await page.mouse.move(bounds.x + bounds.width * 0.52, bounds.y + bounds.height / 2); await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.3, bounds.y + bounds.height / 2, { steps: 6 }); await page.mouse.up();
  assert.equal(await divider.getAttribute('aria-valuenow'), '30'); pass('Comparison divider works with pointer and keyboard');
  await page.getByRole('button', { name: 'Mosaico', exact: true }).click(); assert.equal(await page.locator('.mosaic-square img').count(), 9);
  await page.getByRole('button', { name: 'Ampliar visualizador' }).click(); assert(await page.getByRole('dialog').isVisible());
  await page.getByRole('dialog').getByRole('button', { name: 'Resultado', exact: true }).click(); await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('dialog').count(), 0); pass('Mosaic, isolated result, expanded view, and Escape');

  // Every control, old and new, drives a real render.
  await page.getByLabel('Resolução de saída').selectOption('128');
  for (const [name, value] of [['Simplificação', '80'], ['Relevo', '65'], ['Dithering', '30'], ['Delight', '30'], ['Zona morta', '40'], ['Rejunte', '50'], ['Veios', '60']])
    await slider(name).fill(value);
  await page.getByRole('button', { name: 'Veios horizontais', exact: true }).click();
  await page.getByRole('button', { name: 'Recorte 2×', exact: true }).click();
  const cropMap = page.getByRole('group', { name: /Posição do recorte/ });
  await cropMap.focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowUp');
  await page.getByLabel('Cor 1 da paleta', { exact: true }).fill('#203040');
  await rendered();
  await page.getByRole('button', { name: 'Exportar textura', exact: true }).click();
  const png = await download('browser-result', page.getByRole('button', { name: 'Baixar PNG' }), '.png');
  const meta = await sharp(png).metadata(); assert.equal(meta.width, 128); assert.equal(meta.height, 128);
  const raw = await sharp(png).removeAlpha().raw().toBuffer(), palette = ['#203040', ...materials[0].palette.slice(1)];
  for (let i = 0; i < raw.length; i += 3) assert(palette.includes('#' + raw.subarray(i, i + 3).toString('hex')));
  pass('All live parameters render a real 128px output using the edited palette');
  await page.getByRole('button', { name: 'Exportar textura', exact: true }).click();
  await page.getByRole('radio', { name: /Pacote completo/ }).check();
  const archive = unzipSync(await download('browser-package', page.getByRole('button', { name: 'Baixar ZIP' }), '.zip'));
  assert.equal(Object.keys(archive).length, 6);
  const saved = JSON.parse(text(archive['recipe.json']));
  assert.deepEqual([saved.size, saved.simplify, saved.relief, saved.dither, saved.delight, saved.calm, saved.grout, saved.grain, saved.grainAxis, saved.zoom, saved.cropX, saved.cropY],
    [128, 80, 65, 30, 30, 40, 50, 60, 'x', 2, 0.75, 0.375]);
  assert.equal((await sharp(archive['mosaic-3x3.png']).metadata()).width, 384);
  assert.equal((await sharp(archive['preview-4x.png']).metadata()).width, 512);
  assert(text(archive['palette.gpl']).includes(' 32  48  64'));
  pass('Complete download contains matching PNGs, GPL, source, and a recipe with crop, delight, dead zone, grain, and joints');
  await page.reload(); await page.waitForLoadState('networkidle');
  assert.equal(await page.getByLabel('Resolução de saída').inputValue(), '128');
  assert.equal(await page.getByRole('button', { name: 'Recorte 2×', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await slider('Zona morta').inputValue(), '40');
  await page.getByRole('button', { name: 'Restaurar parâmetros', exact: true }).click();
  assert.equal(await page.getByLabel('Resolução de saída').inputValue(), '256');
  assert.equal(await page.getByRole('button', { name: 'Recorte 1×', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('group', { name: /Posição do recorte/ }).count(), 0);
  pass('Settings persist and reset restores the tested preset');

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
  for (const m of materials) assert(collection[`${m.id}/illustrated.png`] && collection[`${m.id}/recipe.json`] && (collection[`${m.id}/original.jpg`] || collection[`${m.id}/original.webp`]));
  pass('Library search, category filters, original images, source credits, and the collection download');
  await page.getByRole('link', { name: 'Pipeline', exact: true }).click();
  await page.getByLabel('Material do pipeline').selectOption('3');
  await page.getByRole('button', { name: /05\s?Relevo seletivo/ }).click();
  assert(await page.locator('#step-4').isVisible());
  await page.getByRole('button', { name: /06\s?Rejunte e bordas/ }).click();
  assert(await page.locator('#step-5').isVisible());
  await page.getByRole('button', { name: 'Ver relatório de testes' }).click(); assert.equal(await page.locator('.report-table>div').count(), 6);
  const report = JSON.parse(text(await download('test-report', page.getByRole('link', { name: 'Baixar relatório JSON' }), '.json')));
  assert.equal(report.tests.length, 6); assert.equal(report.compatibility.length, 6);
  await page.keyboard.press('Escape');
  const scriptZip = unzipSync(await download('pipeline-download', page.getByRole('link', { name: 'Baixar o script' }), '.zip'));
  for (const file of ['engine.mjs', 'cli.mjs', 'browser.mjs', 'worker.mjs', 'presets.json', 'README.md'])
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
  await page.getByRole('button', { name: 'Abrir no laboratório' }).click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('texellab.2.materials') || '[]')[0]?.result?.startsWith('data:image/png'), undefined, { timeout: 20000 });
  assert.equal(await page.locator('.material-card').count(), 7);
  assert.equal(await page.locator('.file-name strong').textContent(), 'Madeira de teste');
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
  await page.evaluate(() => {
    const [m] = JSON.parse(localStorage.getItem('texellab.2.materials'));
    for (const key of ['zoom', 'cropX', 'cropY', 'calm', 'grain', 'grainAxis', 'grout']) delete m[key];
    localStorage.setItem('texellab.2.materials', JSON.stringify([{ ...m, id: 'local-legacy', name: 'Legado 2.0', delight: true, seamless: false }]));
    localStorage.setItem('texellab.2.recipes', JSON.stringify({ plaster: { profile: 'plaster', size: 256, simplify: 70, relief: 27, dither: 12, palette: ['#484238', '#645647', '#817357', '#9e906a', '#b4a781', '#c7bf99', '#dad0af', '#e9e0c6'], seamless: false, delight: false } }));
  });
  await page.reload(); await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Abrir Legado 2.0', exact: true }).click();
  assert((await page.locator('.stage-image.pixelated').getAttribute('src')).startsWith('data:image/png'));
  assert.equal(await slider('Delight').inputValue(), '55'); assert.equal(await slider('Zona morta').inputValue(), '0'); assert.equal(await slider('Veios').inputValue(), '0');
  await page.getByRole('button', { name: 'Abrir Reboco antigo', exact: true }).click(); await rendered();
  assert.equal(await slider('Simplificação').inputValue(), '70'); assert.equal(await slider('Zona morta').inputValue(), '55'); assert.equal(await slider('Delight').inputValue(), '20');
  pass('Materials and recipes stored by version 2.0 still open: neutral new stages, tuned presets keep the user changes');

  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.waitForLoadState('networkidle');
  for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844], [320, 740]]) {
    await page.setViewportSize({ width, height }); await page.waitForTimeout(70);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Overflow at ${width}`);
    if (width === 1440) await page.screenshot({ path: 'artifacts/lab-desktop.png' });
    if (width === 390) await page.screenshot({ path: 'artifacts/lab-mobile.png', fullPage: true });
  }
  pass('No horizontal overflow at five desktop, tablet, and mobile widths');

  // The built page is one file: opened from disk, with no server, it still shows and reprocesses the materials.
  const alone = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  watch(alone, 'standalone: ');
  await alone.goto('file://' + path.resolve('dist/index.html')); await alone.waitForLoadState('networkidle');
  assert.equal(await alone.locator('.material-card').count(), 6);
  assert.equal(await alone.evaluate(() => [...document.images].filter(i => !i.complete || !i.naturalWidth).length), 0);
  await alone.getByRole('button', { name: 'Abrir Reboco antigo', exact: true }).click();
  await slider('Zona morta', alone).fill('80'); await rendered(alone);
  await alone.close();
  pass('Standalone index.html opened from disk shows every image and renders locally');

  assert.deepEqual(errors, []); pass('No browser runtime or console errors');
  await fs.writeFile('artifacts/ui-tests.json', JSON.stringify({ passed: results.length, tests: results, errors }, null, 2));
} finally { await browser.close(); }
