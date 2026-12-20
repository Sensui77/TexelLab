import type { EngineRecipe } from './engine.mjs'

export interface RenderJob { source: string; height: string | null; recipe: EngineRecipe; preparedRgba?: Uint8ClampedArray }

export function decode(source: string, recipe: EngineRecipe, size: number): Promise<Uint8ClampedArray>
export function loadPreparedRgba(url: string, size: number): Promise<Uint8ClampedArray>

export function renderTexture(job: RenderJob): Promise<{ blob: Blob; colors: number; palette: string[] }>
