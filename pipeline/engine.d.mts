export type GrainAxis = 'auto' | 'x' | 'y' | 'local'
export type HeightPolarity = 'auto' | 'normal' | 'inverted'
export type SeamlessMode = 'legacy' | 'periodic'
export type PaintingMode = 'auto' | 'on' | 'off'
export type PaletteMode = 'profile' | 'extract'
export type SplitMode = 'legacy' | 'single' | 'kmeans2'
export type BrickToneMode = 'legacy' | 'balanced'
export type KuwaharaMode = 'legacy' | 'soft4'
export type ArtStyle = 'quake' | 'bof3' | 'warcraft3' | 'guache'
export type BrushMode = 'legacy' | 'residual'
export type PaletteVariant = 'default' | 'painted'

export interface EngineRecipe {
  size: number
  profile: string
  palette: string[]
  splitAt?: number
  name?: string
  simplify?: number
  relief?: number
  dither?: number
  brush?: number
  ao?: number
  strokes?: number
  ink?: number
  volume?: number
  delight?: number | boolean
  calm?: number
  grain?: number
  grainAxis?: GrainAxis
  grout?: number
  zoom?: number
  cropX?: number
  cropY?: number
  seamless?: boolean
  heightPolarity?: HeightPolarity
  unifiedLight?: boolean
  flatBrickFallback?: boolean
  seamlessMode?: SeamlessMode
  paintingMode?: PaintingMode
  linearDownsample?: boolean
  paletteMode?: PaletteMode
  hueShift?: number
  delightUniform?: boolean
  splitMode?: SplitMode
  minSpan?: number
  brickToneMode?: BrickToneMode
  oklabPaletteResize?: boolean
  smoothNoise?: boolean
  edgeWear?: number
  pieceVariation?: number
  pieceVariationRamps?: 2 | 4
  kuwaharaMode?: KuwaharaMode
  brushMode?: BrushMode
  valueGrouping?: number
}

export interface CropOptions { zoom?: number; cropX?: number; cropY?: number }

export const ENGINE_VERSION: string

interface NormalizedFields {
  strokes: number; ink: number; volume: number
  simplify: number; relief: number; dither: number; delight: number; calm: number; grain: number; grout: number
  brush: number; ao: number; splitAt: number; grainAxis: GrainAxis; zoom: 1 | 2 | 4; cropX: number; cropY: number; seamless: boolean
  heightPolarity: HeightPolarity | undefined; unifiedLight: boolean; flatBrickFallback: boolean
  seamlessMode: SeamlessMode; paintingMode: PaintingMode
  paletteMode: PaletteMode; hueShift: number | undefined; delightUniform: boolean
  splitMode: SplitMode; minSpan: number
  brickToneMode: BrickToneMode; oklabPaletteResize: boolean; smoothNoise: boolean
  edgeWear: number; pieceVariation: number; pieceVariationRamps: 2 | 4; kuwaharaMode: KuwaharaMode
  brushMode: BrushMode; valueGrouping: number
}

export function normalizeRecipe<T extends object>(recipe: T): Omit<T, keyof NormalizedFields> & NormalizedFields
export function supportsPieceVariation(profile: string): boolean
export function artStylePatch(recipe: Pick<EngineRecipe, 'profile' | 'paletteMode'>, style: ArtStyle): Partial<Pick<EngineRecipe,
  'ink' | 'dither' | 'kuwaharaMode' | 'heightPolarity' | 'unifiedLight' | 'flatBrickFallback' | 'seamlessMode' |
  'brickToneMode' | 'smoothNoise' | 'edgeWear' | 'pieceVariation' | 'pieceVariationRamps' | 'hueShift' |
  'brushMode' | 'valueGrouping' | 'palette' | 'splitAt' | 'paletteMode'>>
export const PAINTED_PALETTES: Readonly<Record<'brick' | 'stone' | 'wood' | 'tile' | 'metal' | 'plaster', readonly string[]>>
export const PAINTED_SPLIT_AT: Readonly<{ stone: 8; metal: 6 }>
export function paletteVariantPatch(profile: string, variant: PaletteVariant): { palette: string[]; splitAt: number; paletteMode: 'profile' } | null
export function isPalette(colors: unknown): colors is string[]
export function resizePalette(recipe: Pick<EngineRecipe, 'palette' | 'profile' | 'splitAt' | 'oklabPaletteResize'>, count: number): { palette: string[]; splitAt: number }
export function periodicNoise(n: number, seed: number, smooth?: boolean): (x: number, y: number) => number

export function cropRect(width: number, height: number, recipe?: CropOptions): { left: number; top: number; side: number }

export function stylize(rgba: ArrayLike<number>, heightRgba: ArrayLike<number> | null, recipe: EngineRecipe):
  { pixels: Uint8ClampedArray; indices: Uint8Array; usedColors: number; palette: string[] }

export function gpl(palette: string[], name?: string): string
