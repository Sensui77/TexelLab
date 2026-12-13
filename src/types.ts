export type Page = 'lab' | 'pipeline' | 'library'
export type View = 'compare' | 'mosaic' | 'result'
export type GrainAxis = 'auto' | 'x' | 'y'

export interface Recipe {
  profile: string
  size: number
  zoom: number
  cropX: number
  cropY: number
  delight: number
  calm: number
  simplify: number
  grain: number
  grainAxis: GrainAxis
  relief: number
  grout: number
  dither: number
  palette: string[]
  seamless: boolean
}

export interface Material {
  id: string
  name: string
  category: string
  profile: string
  size: number
  simplify: number
  dither: number
  relief: number
  palette: string[]
  zoom?: number
  cropX?: number
  cropY?: number
  delight?: number | boolean
  calm?: number
  grain?: number
  grainAxis?: string
  grout?: number
  seamless?: boolean
  original: string
  heightMap: string | null
  result: string
  usedColors: number
  custom?: boolean
  source: { name: string; source: string; url: string; authors: string[]; license: string; color_url?: string }
}

const percent = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0 }
const unit = (v: unknown) => { const n = v == null ? NaN : Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.5 }

// The material's own recipe. A material saved by version 2.0 has none of the 2.1 fields:
// they stay neutral and `delight: true` equals 55, so its stored result is still the right picture.
export function getRecipe(m: Material): Recipe {
  return {
    profile: m.profile, size: m.size, zoom: m.zoom === 2 || m.zoom === 4 ? m.zoom : 1, cropX: unit(m.cropX), cropY: unit(m.cropY),
    delight: m.delight === true ? 55 : percent(m.delight), calm: percent(m.calm), simplify: m.simplify,
    grain: percent(m.grain), grainAxis: m.grainAxis === 'x' || m.grainAxis === 'y' ? m.grainAxis : 'auto',
    relief: m.relief, grout: percent(m.grout), dither: m.dither, palette: [...m.palette], seamless: m.seamless ?? false,
  }
}

// A recipe stored by 2.0 keeps what the user changed and takes every new field from the material.
export function mergeRecipe(m: Material, stored?: Partial<Record<keyof Recipe, unknown>> | null): Recipe {
  const base = getRecipe(m)
  if (!stored || typeof stored !== 'object') return base
  const amount = (key: 'delight' | 'calm' | 'simplify' | 'grain' | 'relief' | 'grout' | 'dither') =>
    typeof stored[key] === 'number' ? percent(stored[key]) : base[key]
  const place = (key: 'cropX' | 'cropY') => typeof stored[key] === 'number' ? unit(stored[key]) : base[key]
  return {
    profile: base.profile,
    size: [64, 128, 256, 512].includes(stored.size as number) ? stored.size as number : base.size,
    zoom: stored.zoom === 1 || stored.zoom === 2 || stored.zoom === 4 ? stored.zoom : base.zoom,
    cropX: place('cropX'), cropY: place('cropY'),
    delight: amount('delight'), calm: amount('calm'), simplify: amount('simplify'), grain: amount('grain'),
    grainAxis: stored.grainAxis === 'auto' || stored.grainAxis === 'x' || stored.grainAxis === 'y' ? stored.grainAxis : base.grainAxis,
    relief: amount('relief'), grout: amount('grout'), dither: amount('dither'),
    palette: Array.isArray(stored.palette) && stored.palette.length === base.palette.length ? stored.palette.map(String) : base.palette,
    seamless: typeof stored.seamless === 'boolean' ? stored.seamless : base.seamless,
  }
}
