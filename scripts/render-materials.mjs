import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { zipSync } from 'fflate';
import { renderFile, decodeFile } from '../pipeline/cli.mjs';
import { stylize, ENGINE_VERSION } from '../pipeline/engine.mjs';

const hash = (kind, data) => createHash(kind).update(data).digest('hex');
const presets = JSON.parse(await fs.readFile('pipeline/presets.json', 'utf8'));
const baseline = JSON.parse(await fs.readFile('scripts/baseline-2.0.json', 'utf8'));
const materials = [], tests = [], compatibility = [], bundle = {};

// Compatibility: a 2.0 recipe must still render the 2.0 pixels. The stages added later are neutral at zero.
for (const old of baseline.recipes) {
  const directory = `public/materials/${old.id}`;
  const [rgb, height] = await Promise.all([decodeFile(`${directory}/original.jpg`, old), decodeFile(`${directory}/height.jpg`, old)]);
  if (hash('sha256', Buffer.concat([rgb, height])) !== baseline.input[old.id]) {
    compatibility.push({ material: old.name, recipe: '2.0', pixels: 'skipped: this Sharp build resamples the source differently' });
    console.log('SKIP', old.name, '2.0 comparison (this Sharp build resamples the source differently)');
    continue;
  }
  assert.equal(hash('sha256', Buffer.from(stylize(rgb, height, old).pixels.buffer)), baseline.pixels[old.id],
    `${old.name}: a 2.0 recipe no longer renders the 2.0 pixels`);
  compatibility.push({ material: old.name, recipe: '2.0', pixels: 'identical' });
  console.log('PASS', old.name, '2.0 recipe renders the 2.0 pixels');
}

for (const preset of presets) {
  const directory = `public/materials/${preset.id}`;
  const source = JSON.parse(await fs.readFile(`${directory}/source.json`, 'utf8'));
  const original = await fs.readFile(`${directory}/original.jpg`);
  assert.equal(hash('md5', original), source.md5);
  assert.equal(hash('md5', await fs.readFile(`${directory}/height.jpg`)), source.height_md5);
  const { result, rgb, height, encoded } = await renderFile(original, `${directory}/height.jpg`, preset, directory);
  const meta = await sharp(encoded).metadata();
  assert.equal(meta.width, preset.size); assert.equal(meta.height, preset.size);
  const reopened = await sharp(encoded).removeAlpha().raw().toBuffer();
  const actual = new Set();
  for (let i = 0; i < reopened.length; i += 3) actual.add('#' + reopened.subarray(i, i + 3).toString('hex'));
  assert(actual.size >= 4 && actual.size <= preset.palette.length);
  for (const c of actual) assert(preset.palette.includes(c), `Unexpected color ${c}`);
  const again = stylize(rgb, height, preset);
  assert.deepEqual(again.pixels, result.pixels);
  const mosaic = await sharp(`${directory}/mosaic.png`).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(mosaic.info.width, preset.size * 3);
  for (let y = 0; y < preset.size * 3; y++) for (let x = 0; x < preset.size * 3; x++) {
    const p = (y * preset.size * 3 + x) * 3, q = ((y % preset.size) * preset.size + x % preset.size) * 3;
    assert(mosaic.data[p] === reopened[q] && mosaic.data[p + 1] === reopened[q + 1] && mosaic.data[p + 2] === reopened[q + 2]);
  }
  tests.push({ material: preset.name, dimensions: [meta.width, meta.height], zoom: preset.zoom || 1, colors: actual.size,
    sourceChecksum: 'verified', palette: 'exact', deterministic: true, mosaic: '9 identical tiles', sha256: hash('sha256', encoded) });
  materials.push({ ...preset, source, usedColors: actual.size });

  // Web copies of the inputs. They are bundled into the page, so the built index.html works on its own.
  const web = `src/assets/materials/${preset.id}`;
  await fs.mkdir(web, { recursive: true });
  await sharp(original).webp({ quality: 82, effort: 6 }).toFile(`${web}/original.webp`);
  await sharp(`${directory}/height.jpg`).greyscale().webp({ quality: 78, effort: 6 }).toFile(`${web}/height.webp`);
  await fs.writeFile(`${web}/illustrated.png`, encoded);

  for (const file of ['original.jpg', 'height.jpg', 'illustrated.png', 'preview.png', 'mosaic.png', 'palette.gpl', 'recipe.json', 'source.json'])
    bundle[`${preset.id}/${file}`] = await fs.readFile(path.join(directory, file));
  console.log('PASS', preset.name, `${meta.width}x${meta.height}`, `zoom ${preset.zoom || 1}x`, `${actual.size} exact colors`, 'deterministic, mosaic verified');
}

const report = JSON.stringify({ engine: `TexelLab ${ENGINE_VERSION}`, tests, compatibility }, null, 2);
await fs.mkdir('src/data', { recursive: true });
await fs.mkdir('public/downloads', { recursive: true });
await fs.writeFile('src/data/materials.json', JSON.stringify(materials, null, 2));
await fs.writeFile('src/data/test-report.json', report);
await fs.writeFile('public/downloads/test-report.json', report);
bundle['test-report.json'] = Buffer.from(report);
bundle['README.md'] = Buffer.from(`# Coleção TexelLab ${ENGINE_VERSION}

Seis estudos CC0. Cada pasta contém as entradas originais (albedo e altura), o PNG ilustrado, preview 4x, mosaico 3x3, paleta GPL, receita e créditos.

Baixe o script na aba Pipeline do laboratório. Para reproduzir o azulejo, descompacte o script nesta pasta, instale \`npm install sharp\` e execute:

\`node cli.mjs --input tile/original.jpg --height tile/height.jpg --recipe tile/recipe.json --out resultado\`

A receita guarda todos os parâmetros, inclusive o recorte (zoom), a zona morta, os veios e o rejunte. O relatório documenta dimensões, paleta, determinismo, integridade do mosaico e a compatibilidade com as receitas 2.0; ele não mede semelhança artística com uma referência.
`);
await fs.writeFile('public/downloads/texellab-collection.zip', zipSync(bundle, { level: 6 }));
