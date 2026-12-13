import type { EngineRecipe } from './engine.mjs'

export interface RenderJob { source: string; height: string | null; recipe: EngineRecipe }

export function decode(source: string, recipe: EngineRecipe, size: number): Promise<Uint8ClampedArray>

export function renderTexture(job: RenderJob): Promise<{ blob: Blob; colors: number }>
