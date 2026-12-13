import EngineWorker from '../../pipeline/worker.mjs?import&worker&inline'
import { renderTexture } from '../../pipeline/browser.mjs'
import { cropRect, ENGINE_VERSION } from '../../pipeline/engine.mjs'
import type { Recipe } from '../types'
import { loadImage } from './files'

export { ENGINE_VERSION }

export interface RenderJob { source: string; height: string | null; recipe: Recipe }
export interface RenderResult { blob: Blob; colors: number }

// The worker keeps the page responsive. If the browser refuses to start it,
// the same engine runs on the page. Returns a function that cancels the job.
export function render(job: RenderJob, done: (result: RenderResult | null) => void) {
  let active = true, worker: Worker | null = null
  const finish = (result: RenderResult | null) => { if (active) { active = false; done(result) } }
  const onPage = () => {
    worker?.terminate(); worker = null
    if (active) renderTexture(job).then(finish, () => finish(null))
  }
  try {
    worker = new EngineWorker()
    worker.onmessage = ({ data }: MessageEvent<RenderResult & { error?: string }>) => {
      worker?.terminate(); worker = null
      if (data.error) onPage(); else finish(data)
    }
    worker.onerror = onPage
    worker.postMessage(job)
  } catch { onPage() }
  return () => { active = false; worker?.terminate() }
}

// The part of the source that the recipe turns into the tile, for an honest side-by-side comparison.
export async function cropOriginal(url: string, crop: Pick<Recipe, 'zoom' | 'cropX' | 'cropY'>) {
  const image = await loadImage(url)
  const { left, top, side } = cropRect(image.naturalWidth, image.naturalHeight, crop)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = Math.min(1024, Math.max(256, side))
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, left, top, side, side, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(Error('Falha no recorte.')), 'image/jpeg', 0.92))
  return URL.createObjectURL(blob)
}
