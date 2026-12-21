import { isPalette, normalizeRecipe, type BrickToneMode, type BrushMode, type EngineRecipe, type GrainAxis, type PaletteMode, type SplitMode } from '../pipeline/engine.mjs'

export type Page = 'lab' | 'pipeline' | 'library'
export type View = 'compare' | 'mosaic' | 'result'
export type { BrickToneMode, BrushMode, GrainAxis, PaletteMode, SplitMode }

type RecipeOptions = Pick<EngineRecipe, 'heightPolarity' | 'unifiedLight' | 'flatBrickFallback' | 'seamlessMode' | 'paintingMode' | 'linearDownsample' |
  'paletteMode' | 'hueShift' | 'delightUniform' | 'splitMode' | 'minSpan' | 'brickToneMode' | 'oklabPaletteResize' | 'smoothNoise' |
  'edgeWear' | 'pieceVariation' | 'pieceVariationRamps' | 'kuwaharaMode' | 'brushMode' | 'valueGrouping'>

export interface Recipe extends RecipeOptions {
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
  ao: number
  grout: number
  dither: number
  brush: number
  strokes: number
  ink: number
  volume: number
  palette: string[]
  splitAt: number
  seamless: boolean
}

export interface Material extends RecipeOptions {
  id: string
  name: string
  category: string
  profile: string
  size: number
  simplify: number
  dither: number
  relief: number
  palette: string[]
  splitAt?: number
  zoom?: number
  cropX?: number
  cropY?: number
  delight?: number | boolean
  calm?: number
  grain?: number
  grainAxis?: string
  grout?: number
  ao?: number
  brush?: number
  strokes?: number
  ink?: number
  volume?: number
  seamless?: boolean
  original: string
  heightMap: string | null
  result: string
  usedColors: number
  extractedPalette?: string[]
  custom?: boolean
  source: { name: string; source: string; url: string; authors: string[]; license: string; color_url?: string }
}

export function getRecipe(m: Material): Recipe {
  return mergeRecipe(m)
}

// Stored recipes belong to their original engine, not to today's preset. Normalize absent
// passes to zero in the same way as the CLI, including boolean Delight from 2.0.
export function mergeRecipe(m: Material, stored?: Partial<Record<keyof Recipe, unknown>> | null): Recipe {
  const source = stored && typeof stored === 'object' ? stored : m
  const { zoom, cropX, cropY, delight, calm, grain, grainAxis, grout, ao, brush, strokes, ink, volume, splitAt, seamless,
    heightPolarity, unifiedLight, flatBrickFallback, seamlessMode, paintingMode,
    paletteMode, hueShift, delightUniform, splitMode, minSpan, brickToneMode, oklabPaletteResize, smoothNoise,
    edgeWear, pieceVariation, pieceVariationRamps, kuwaharaMode, brushMode, valueGrouping } = normalizeRecipe(source)
  const amount = (key: 'simplify' | 'relief' | 'dither') => {
    const value = source[key]
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : m[key]
  }
  return {
    profile: m.profile,
    size: typeof source.size === 'number' && [64, 128, 256, 512].includes(source.size) ? source.size : m.size,
    zoom, cropX, cropY, delight, calm, simplify: amount('simplify'), grain, grainAxis,
    relief: amount('relief'), ao, grout, dither: amount('dither'), brush, strokes, ink, volume, splitAt, seamless,
    heightPolarity, unifiedLight, flatBrickFallback, seamlessMode, paintingMode,
    paletteMode, hueShift, delightUniform, splitMode, minSpan,
    brickToneMode, oklabPaletteResize, smoothNoise, edgeWear, pieceVariation, pieceVariationRamps, kuwaharaMode,
    brushMode, valueGrouping,
    linearDownsample: source.linearDownsample === true,
    palette: [...(isPalette(source.palette) ? source.palette : m.palette)],
  }
}
