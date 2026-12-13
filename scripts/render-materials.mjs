import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { zipSync } from 'fflate';
import { renderFile } from '../public/pipeline/cli.mjs';
import { stylize } from '../public/pipeline/engine.mjs';

const presets = JSON.parse(await fs.readFile('public/pipeline/presets.json', 'utf8'));
const materials = [], tests = [], bundle = {};
for (const preset of presets) {
  const directory = `public/materials/${preset.id}`;
  const source = JSON.parse(await fs.readFile(`${directory}/source.json`, 'utf8'));
  const original = await fs.readFile(`${directory}/original.jpg`);
  assert.equal(createHash('md5').update(original).digest('hex'), source.md5);
  assert.equal(createHash('md5').update(await fs.readFile(`${directory}/height.jpg`)).digest('hex'), source.height_md5);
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
  const test = { material: preset.name, dimensions: [meta.width, meta.height], colors: actual.size,
    sourceChecksum: 'verified', palette: 'exact', deterministic: true, mosaic: '9 identical tiles', sha256: createHash('sha256').update(encoded).digest('hex') };
  tests.push(test);
  materials.push({ ...preset, source, usedColors: actual.size, original: `/materials/${preset.id}/original.jpg`,
    heightMap: `/materials/${preset.id}/height.jpg`, result: `/materials/${preset.id}/illustrated.png` });
  for (const file of ['original.jpg', 'height.jpg', 'illustrated.png', 'preview.png', 'mosaic.png', 'palette.gpl', 'recipe.json', 'source.json'])
    bundle[`${preset.id}/${file}`] = await fs.readFile(path.join(directory, file));
  console.log('PASS', preset.name, `${meta.width}x${meta.height}`, `${actual.size} exact colors`, 'deterministic, mosaic verified');
}
await fs.mkdir('src/data', { recursive: true });
await fs.mkdir('public/downloads', { recursive: true });
await fs.writeFile('src/data/materials.json', JSON.stringify(materials, null, 2));
await fs.writeFile('public/downloads/test-report.json', JSON.stringify({ engine: 'TexelLab 2.0', tests }, null, 2));
bundle['test-report.json'] = await fs.readFile('public/downloads/test-report.json');
bundle['README.md'] = Buffer.from('# Coleção TexelLab\n\nSeis estudos CC0. Cada pasta contém as entradas originais (albedo e altura), o PNG ilustrado, preview 4x, mosaico 3x3, paleta GPL, receita e créditos.\n\nBaixe o script na aba Pipeline do laboratório. Para reproduzir o tijolo, descompacte o script nesta pasta, instale `npm install sharp` e execute:\n\n`node cli.mjs --input brick/original.jpg --height brick/height.jpg --recipe brick/recipe.json --out resultado`\n\nA receita e o mapa de altura da coleção permitem repetir o processo sem buscar arquivos externos. O relatório documenta dimensões, paleta, determinismo e integridade do mosaico; ele não mede semelhança artística com uma referência.\n');
await fs.writeFile('public/downloads/texellab-collection.zip', zipSync(bundle, { level: 6 }));
const pipeline = {};
for (const file of ['engine.mjs', 'cli.mjs', 'presets.json', 'README.md']) pipeline[file] = await fs.readFile('public/pipeline/' + file);
await fs.writeFile('public/downloads/texellab-pipeline.zip', zipSync(pipeline, { level: 6 }));