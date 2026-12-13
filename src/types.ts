export type Page = 'lab' | 'pipeline' | 'library'
export type View = 'compare' | 'mosaic' | 'result'

export interface Recipe {
  profile: string
  size: number
  simplify: number
  dither: number
  relief: number
  palette: string[]
  seamless?: boolean
  delight?: boolean
}

export interface Material extends Recipe {
  id: string
  name: string
  category: string
  original: string
  heightMap: string | null
  result: string
  usedColors: number
  custom?: boolean
  source: { name: string; source: string; url: string; authors: string[]; license: string; color_url?: string }
}

export function getRecipe(m: Material): Recipe {
  return { profile: m.profile, size: m.size, simplify: m.simplify, relief: m.relief,
    dither: m.dither, palette: [...m.palette], seamless: m.seamless ?? false, delight: m.delight ?? false }
}