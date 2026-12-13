import data from './materials.json'
import legacy from './legacy.json'
import { mergeRecipe, type Material, type Recipe } from '../types'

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

export const recipeKey = (id: string, recipe: Recipe) => id + JSON.stringify(recipe)

// Only an exact normalized match can reuse a verified PNG. Any change goes to the worker.
export const legacyRenders = new Map(legacy.map(({ recipe, file: asset, colors }) => {
  const material = presets.find(m => m.id === recipe.id)!
  return [recipeKey(material.id, mergeRecipe(material, recipe)), { url: file(material.id, asset), colors }]
}))
