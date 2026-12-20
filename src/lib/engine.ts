import EngineWorker from '../../pipeline/worker.mjs?import&worker&inline'
import { loadPreparedRgba, renderTexture, type RenderJob } from '../../pipeline/browser.mjs'
import { cropRect, ENGINE_VERSION } from '../../pipeline/engine.mjs'
import type { Recipe } from '../types'
import { loadImage } from './files'

export { ENGINE_VERSION }

type RenderResult = Awaited<ReturnType<typeof renderTexture>>

const inputs = new Map<string, Promise<Uint8ClampedArray | undefined>>()
function preparedInput(url: string, size: number) {
  if (location.protocol === 'file:' || typeof DecompressionStream === 'undefined') return Promise.resolve(undefined)
  const existing = inputs.get(url)
  if (existing) return existing
  const pending = loadPreparedRgba(url, size).catch(() => { inputs.delete(url); return undefined })
  inputs.set(url, pending)
  return pending
}

// The worker keeps the page responsive. If the browser refuses to start it,
// the same engine runs on the page. Returns a function that cancels the job.
export function render(job: RenderJob, done: (result: RenderResult | null) => void, preparedUrl?: string) {
  let active = true, worker: Worker | null = null
  const finish = (result: RenderResult | null) => { if (active) { active = false; done(result) } }
  const start = (input: RenderJob) => {
    if (!active) return
    const onPage = () => {
      worker?.terminate(); worker = null
      if (active) renderTexture(input).then(finish, () => finish(null))
    }
    try {
      worker = new EngineWorker()
      worker.onmessage = ({ data }: MessageEvent<RenderResult & { error?: string }>) => {
        worker?.terminate(); worker = null
        if (data.error) onPage(); else finish(data)
      }
      worker.onerror = onPage
      // Clone, rather than transfer, so the cache survives each canceled or completed job.
      worker.postMessage(input)
    } catch { onPage() }
  }
  if (preparedUrl) preparedInput(preparedUrl, job.recipe.size * 2).then(preparedRgba => start({ ...job, preparedRgba }))
  else start(job)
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
