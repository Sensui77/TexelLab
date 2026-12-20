import { strToU8, zipSync } from 'fflate'
import { gpl, isPalette, normalizeRecipe } from '../../pipeline/engine.mjs'
import { mergeRecipe, type Material, type Recipe } from '../types'

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export async function loadImage(url: string): Promise<HTMLImageElement> {
  const img = new Image()
  img.src = url
  await img.decode()
  return img
}

// The same GPL writer as the CLI.
export const paletteText = (palette: string[], name: string) => gpl(palette, name)

export async function openRecipe(file: File, material: Material) {
  if (file.size > 128 * 1024) throw Error('Escolha um arquivo recipe.json de até 128 KB.')
  let saved: Partial<Record<keyof Recipe, unknown>>
  try { saved = JSON.parse(await file.text()) }
  catch { throw Error('Não foi possível ler o JSON da receita.') }
  if (!saved || typeof saved.profile !== 'string' || typeof saved.size !== 'number' || !isPalette(saved.palette))
    throw Error('Selecione o arquivo recipe.json exportado pelo TexelLab.')
  if (saved.profile !== material.profile) throw Error('Abra um material do mesmo perfil da receita e tente novamente.')

  // Old recipes must not inherit any controls from the current edit. Reject a
  // malformed supplied value instead of silently replacing it with its default.
  const recipe = mergeRecipe(material, { ...normalizeRecipe({}), ...saved })
  for (const key of Object.keys(recipe) as (keyof Recipe)[]) {
    const value = saved[key]
    if (value === undefined || key === 'palette' || (key === 'delight' && typeof value === 'boolean')) continue
    if (value !== recipe[key]) throw Error(`Valor inválido na receita: ${key}.`)
  }
  return recipe
}

export async function makePreview(url: string, n: number, tile: boolean) {
  const img = await loadImage(url)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = n * (tile ? 3 : 4)
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  if (tile) for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) ctx.drawImage(img, x * n, y * n, n, n)
  else ctx.drawImage(img, 0, 0, n * 4, n * 4)
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(Error('Falha ao exportar.')), 'image/png'))
}

export async function exportMaterial(kind: string, material: Material, recipe: Recipe, url: string, activePalette = recipe.palette) {
  const name = material.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
  if (kind === 'gpl') return saveBlob(new Blob([paletteText(activePalette, material.name)], { type: 'text/plain' }), name + '.gpl')
  if (kind === 'mosaic') return saveBlob(await makePreview(url, recipe.size, true), name + '-3x3.png')
  const response = await fetch(url)
  if (!response.ok) throw Error('Falha ao ler o resultado.')
  const image = await response.blob()
  if (kind === 'png') return saveBlob(image, `${name}-${recipe.size}.png`)
  const [preview, mosaic] = await Promise.all([makePreview(url, recipe.size, false), makePreview(url, recipe.size, true)])
  const archive = zipSync({
    'illustrated.png': new Uint8Array(await image.arrayBuffer()),
    'preview-4x.png': new Uint8Array(await preview.arrayBuffer()),
    'mosaic-3x3.png': new Uint8Array(await mosaic.arrayBuffer()),
    'palette.gpl': strToU8(paletteText(activePalette, material.name)),
    'recipe.json': strToU8(JSON.stringify({ name: material.name, ...recipe }, null, 2)),
    'source.json': strToU8(JSON.stringify(material.source, null, 2)),
  }, { level: 4 })
  saveBlob(new Blob([new Uint8Array(archive).buffer], { type: 'application/zip' }), name + '-texellab.zip')
}

export async function prepareUpload(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw Error('Escolha uma imagem PNG, JPG ou WebP.')
  if (file.size > 16 * 1024 * 1024) throw Error('A imagem deve ter no máximo 16 MB.')
  const url = URL.createObjectURL(file)
  try {
    const image = await loadImage(url)
    if (Math.min(image.naturalWidth, image.naturalHeight) < 16) throw Error('Use uma imagem de pelo menos 16 px por lado.')
    const side = Math.min(image.naturalWidth, image.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = Math.min(1024, side)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.9)
  } finally { URL.revokeObjectURL(url) }
}
