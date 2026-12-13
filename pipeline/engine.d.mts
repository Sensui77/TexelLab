export interface EngineRecipe {
  size: number
  profile: string
  palette: string[]
  name?: string
  simplify?: number
  relief?: number
  dither?: number
  delight?: number | boolean
  calm?: number
  grain?: number
  grainAxis?: string
  grout?: number
  zoom?: number
  cropX?: number
  cropY?: number
  seamless?: boolean
}

export interface CropOptions { zoom?: number; cropX?: number; cropY?: number }

export const ENGINE_VERSION: string

export function normalizeRecipe<T extends object>(recipe: T): T & {
  simplify: number; relief: number; dither: number; delight: number; calm: number; grain: number; grout: number
  grainAxis: 'auto' | 'x' | 'y'; zoom: 1 | 2 | 4; cropX: number; cropY: number; seamless: boolean
}

export function cropRect(width: number, height: number, recipe?: CropOptions): { left: number; top: number; side: number }

export function stylize(rgba: ArrayLike<number>, heightRgba: ArrayLike<number> | null, recipe: EngineRecipe):
  { pixels: Uint8ClampedArray; indices: Uint8Array; usedColors: number }

export function gpl(palette: string[], name?: string): string
