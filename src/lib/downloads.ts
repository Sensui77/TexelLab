import { strToU8, zipSync, type Zippable } from 'fflate'
import guide from '../../pipeline/README.md?raw'
import presets from '../../pipeline/presets.json?raw'
import report from '../data/test-report.json'
import type { Material } from '../types'
import { getRecipe } from '../types'
import { makePreview, paletteText, saveBlob } from './files'

// Explicit import keeps Vite's dev server from serving public/pipeline/*.mjs as executable JS.
const scripts = import.meta.glob<string>('../../pipeline/*.mjs', { query: '?import&raw', import: 'default', eager: true })

const text = (value: unknown) => strToU8(typeof value === 'string' ? value : JSON.stringify(value, null, 2))
const bytes = async (source: string | Blob) =>
  new Uint8Array(await (typeof source === 'string' ? await (await fetch(source)).blob() : source).arrayBuffer())
const zip = (files: Zippable, name: string) =>
  saveBlob(new Blob([new Uint8Array(zipSync(files, { level: 6 })).buffer], { type: 'application/zip' }), name)

// Packed from the very sources that run in this page, so the script can never be out of date.
export function downloadPipeline() {
  const files: Zippable = { 'presets.json': text(presets), 'README.md': text(guide) }
  for (const [path, source] of Object.entries(scripts)) files[path.split('/').pop()!] = text(source)
  zip(files, 'texellab-pipeline.zip')
}

export function downloadReport() {
  saveBlob(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), 'test-report.json')
}

// A full deployment serves the collection with the untouched 1K sources.
// A standalone index.html builds it from the copies that travel inside the page.
export async function downloadCollection(materials: Material[]) {
  if (location.protocol !== 'file:') {
    try {
      const response = await fetch('./downloads/texellab-collection.zip')
      const archive = response.ok ? new Uint8Array(await response.arrayBuffer()) : null
      if (archive && archive.length > 100000 && archive[0] === 0x50 && archive[1] === 0x4b)
        return saveBlob(new Blob([archive.buffer], { type: 'application/zip' }), 'texellab-collection.zip')
    } catch { /* Not served here. */ }
  }
  const files: Zippable = {
    'test-report.json': text(report),
    'README.md': text(`# Coleção TexelLab

Seis estudos CC0. Cada pasta contém o albedo e o mapa de altura (cópias WebP em 1K), o PNG ilustrado, preview 4x, mosaico 3x3, paleta GPL, receita e créditos. Os arquivos de origem, com seus checksums, estão nos endereços de cada source.json.

Baixe o script na aba Pipeline do laboratório. Para reproduzir o azulejo, descompacte o script nesta pasta, instale \`npm install sharp@0.35.6\` e execute:

\`node cli.mjs --input tile/original.webp --height tile/height.webp --recipe tile/recipe.json --out resultado\`

A receita inclui pinceladas, traço vivo, volume por bloco, recorte, zona morta, veios, oclusão, rejunte, carvão e todas as cores da rampa. Os hashes do relatório referem-se aos arquivos de origem; a partir das cópias WebP o resultado pode diferir em alguns pixels.
`),
  }
  for (const m of materials) {
    const [original, height, illustrated, preview, mosaic] = await Promise.all([
      bytes(m.original), m.heightMap ? bytes(m.heightMap) : null, bytes(m.result),
      makePreview(m.result, m.size, false).then(bytes), makePreview(m.result, m.size, true).then(bytes),
    ])
    files[`${m.id}/original.webp`] = original
    if (height) files[`${m.id}/height.webp`] = height
    files[`${m.id}/illustrated.png`] = illustrated
    files[`${m.id}/preview.png`] = preview
    files[`${m.id}/mosaic.png`] = mosaic
    files[`${m.id}/palette.gpl`] = text(paletteText(m.palette, m.name))
    files[`${m.id}/recipe.json`] = text({ id: m.id, name: m.name, category: m.category, ...getRecipe(m) })
    files[`${m.id}/source.json`] = text(m.source)
  }
  zip(files, 'texellab-collection.zip')
}
