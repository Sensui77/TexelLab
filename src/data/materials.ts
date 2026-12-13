import data from './materials.json'
import type { Material } from '../types'

// The inputs and the verified results travel inside the page (scripts/render-materials.mjs writes them),
// so the built index.html needs no other file to show and reprocess the six studies.
const files = import.meta.glob<string>('../assets/materials/*/*.{webp,png}', { eager: true, import: 'default' })
const file = (id: string, name: string) => files[`../assets/materials/${id}/${name}`]

export const presets: Material[] = data.map(m => ({
  ...m,
  original: file(m.id, 'original.webp'),
  heightMap: file(m.id, 'height.webp'),
  result: file(m.id, 'illustrated.png'),
}))
