import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, Check, CheckCheck, ChevronRight, Cpu, ExternalLink, Layers3, Upload, X } from 'lucide-react'
import { legacyRenders, presets, recipeKey } from './data/materials'
import type { Material, Page, Recipe, View } from './types'
import { getRecipe, mergeRecipe } from './types'
import { cropOriginal, ENGINE_VERSION, render } from './lib/engine'
import { Brand } from './components/Brand'
import { Inspector, MaterialCard, Preview } from './components/Workbench'
import { ExportDialog, ImportDialog, ReportDialog } from './components/Dialogs'
import { LibraryPage, PipelinePage } from './components/Pages'
import { Modal } from './components/Modal'

const pageHash: Record<Page, string> = { lab: 'laboratorio', library: 'biblioteca', pipeline: 'pipeline' }
const pageFromHash = (): Page => window.location.hash === '#biblioteca' ? 'library' : window.location.hash === '#pipeline' ? 'pipeline' : 'lab'
const readLocal = <T,>(key: string, fallback: T): T => {
  try { return JSON.parse(localStorage.getItem('texellab.2.' + key) || 'null') ?? fallback } catch { return fallback }
}
const nothing = { key: '', id: '', url: '', colors: 0, palette: [] as string[], error: '' }

export default function App() {
  const [page, setPage] = useState<Page>(pageFromHash)
  const [custom, setCustom] = useState<Material[]>(() => readLocal('materials', []))
  const [recipes, setRecipes] = useState<Record<string, Partial<Recipe>>>(() => readLocal('recipes', {}))
  const [activeId, setActiveId] = useState('brick'), [view, setView] = useState<View>('compare')
  const [reference, setReference] = useState('original')
  const [dialog, setDialog] = useState<'import' | 'export' | 'expand' | 'report' | null>(null)
  const [toast, setToast] = useState('')
  const [rendered, setRendered] = useState(nothing)
  const [cropped, setCropped] = useState({ id: '', url: '' })
  const liveUrl = useRef('')
  const materials = useMemo(() => [...presets, ...custom], [custom])
  const material = materials.find(m => m.id === activeId) || presets[0]
  const index = materials.indexOf(material)
  const recipe = useMemo(() => mergeRecipe(material, recipes[material.id]), [recipes, material])
  const baseRecipe = useMemo(() => getRecipe(material), [material])
  const renderKey = recipeKey(material.id, recipe)
  const legacy = legacyRenders.get(renderKey)
  const defaultResult = Boolean(legacy) || (Boolean(material.result) && renderKey === recipeKey(material.id, baseRecipe))
  const preparedUrl = !material.custom && material.heightMap &&
    recipe.size === baseRecipe.size && recipe.zoom === baseRecipe.zoom && recipe.cropX === baseRecipe.cropX && recipe.cropY === baseRecipe.cropY
    ? `./materials/${material.id}/engine-2x${recipe.linearDownsample ? '-linear' : ''}.rgba.gz` : undefined
  const current = !defaultResult && rendered.key === renderKey
  const busy = !defaultResult && !current
  // While a new render is on its way, the last one of this material stays on screen.
  const result = defaultResult ? legacy?.url ?? material.result : rendered.id === material.id && rendered.url ? rendered.url : material.result || material.original
  const colors = current ? rendered.colors : legacy?.colors ?? material.usedColors
  const activePalette = current && rendered.palette.length ? rendered.palette
    : defaultResult && !legacy && material.extractedPalette?.length ? material.extractedPalette : recipe.palette
  const editablePalette = recipe.paletteMode === 'extract' ? activePalette.slice(0, recipe.palette.length) : recipe.palette
  const error = current ? rendered.error : ''
  // With a crop, the comparison shows the same block of the source that became the tile.
  const original = recipe.zoom > 1 && cropped.id === material.id && cropped.url ? cropped.url : material.original
  const notify = useCallback((text: string) => setToast(text), [])

  useEffect(() => {
    const update = () => { setPage(pageFromHash()); setDialog(null) }
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  useEffect(() => {
    try { localStorage.setItem('texellab.2.recipes', JSON.stringify(recipes)) } catch { /* Settings still work without browser storage. */ }
  }, [recipes])
  useEffect(() => {
    try { localStorage.setItem('texellab.2.materials', JSON.stringify(custom)) }
    // Storage can be full or, inside a sandboxed frame, not available at all. Only worth a notice when there is something to keep.
    catch { if (custom.length) notify('Não foi possível guardar no navegador. A textura continua disponível nesta sessão.') }
  }, [custom, notify])
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(''), 3400)
    return () => window.clearTimeout(t)
  }, [toast])
  useEffect(() => {
    if (defaultResult) return
    let cancel = () => {}
    const timer = window.setTimeout(() => {
      cancel = render({ source: material.original, height: material.heightMap, recipe }, output => {
        if (!output) {
          setRendered({ ...nothing, key: renderKey, id: material.id, error: 'Falha no processamento. Restaure os parâmetros ou importe a imagem novamente.' })
          return
        }
        const url = URL.createObjectURL(output.blob), previous = liveUrl.current
        liveUrl.current = url
        setRendered({ key: renderKey, id: material.id, url, colors: output.colors, palette: output.palette, error: '' })
        if (previous) window.setTimeout(() => URL.revokeObjectURL(previous), 4000)
        if (material.custom && !material.result && renderKey === recipeKey(material.id, baseRecipe)) {
          const reader = new FileReader()
          reader.onload = () => setCustom(items => items.map(m => m.id === material.id
            ? { ...m, result: String(reader.result), usedColors: output.colors, extractedPalette: output.palette } : m))
          reader.readAsDataURL(output.blob)
        }
      }, preparedUrl)
    }, 90)
    return () => { window.clearTimeout(timer); cancel() }
  }, [baseRecipe, defaultResult, material, preparedUrl, recipe, renderKey])
  useEffect(() => {
    if (recipe.zoom === 1) return
    let active = true, url = ''
    cropOriginal(material.original, { zoom: recipe.zoom, cropX: recipe.cropX, cropY: recipe.cropY }).then(next => {
      if (!active) { URL.revokeObjectURL(next); return }
      url = next; setCropped({ id: material.id, url: next })
    }, () => { /* The full image remains as the comparison. */ })
    return () => {
      active = false
      // Forget the crop when its URL expires, or reopening the material later would load a dead image.
      if (url) window.setTimeout(() => { setCropped(last => last.url === url ? { id: '', url: '' } : last); URL.revokeObjectURL(url) }, 4000)
    }
  }, [material.id, material.original, recipe.zoom, recipe.cropX, recipe.cropY])

  function navigate(next: Page) {
    setPage(next); setDialog(null)
    if (window.location.hash !== '#' + pageHash[next]) window.location.hash = pageHash[next]
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  function select(m: Material) {
    if (material.id !== m.id) setReference('original')
    setActiveId(m.id)
    if (page !== 'lab') navigate('lab')
    else if (window.innerWidth <= 680) document.querySelector('.workbench')?.scrollIntoView({
      block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  }
  function updateRecipe(next: Recipe) { setRecipes(p => ({ ...p, [material.id]: next })) }
  function reset() { setRecipes(p => { const next = { ...p }; delete next[material.id]; return next }); notify('Parâmetros originais restaurados.') }
  const previewProps = { material, recipe, result, original, busy, index, view, onView: setView, reference, onReference: setReference }
  const nav = [{ id: 'lab' as const, name: 'Laboratório' }, { id: 'library' as const, name: 'Biblioteca' }, { id: 'pipeline' as const, name: 'Pipeline' }]
  return <div className="app-shell">
    <header className="site-header"><div className="header-inner"><Brand onClick={() => navigate('lab')} /><span className="header-separator" />
      <nav className="main-nav" aria-label="Navegação principal">{nav.map(item => <a key={item.id} href={'#' + pageHash[item.id]} onClick={e => { e.preventDefault(); navigate(item.id) }} aria-current={page === item.id ? 'page' : undefined} className={page === item.id ? 'current' : ''}>{item.name}</a>)}</nav>
      <div className="system-status"><span className="system-dot" /><span>{busy ? 'Processando' : 'Motor ativo'}</span><span className="version">v{ENGINE_VERSION}</span></div></div></header>
    <main className="main-container">
      {page === 'lab' && <div className="page-content">
        <div className="page-intro lab-intro"><div><h1>Laboratório de texturas<span className="title-period">.</span></h1>
          <p>Transforme fotografias em texturas com acabamento de pintura à mão.</p></div>
          <button className="button button-secondary import-button" onClick={() => setDialog('import')}><Upload size={16} />Importar textura</button></div>
        <div className="workbench">
          <Preview {...previewProps} onExpand={() => setDialog('expand')} />
          <Inspector material={material} recipe={recipe} displayPalette={editablePalette} onChange={updateRecipe} busy={busy || Boolean(error)}
            onReset={reset} onExport={() => setDialog('export')} notify={notify} />
        </div>
        {error && <div className="error-message" role="alert">{error} <button onClick={reset}>Restaurar parâmetros</button></div>}
        <section className="material-section"><div className="collection-heading"><div className="section-heading"><Layers3 size={19} /><h2>Biblioteca de materiais</h2><span className="count-badge">{String(materials.length).padStart(2, '0')}</span></div>
          <button className="text-button view-library" onClick={() => navigate('library')}>Ver biblioteca<ArrowUpRight size={14} /></button></div>
          <div className="material-grid">{materials.map((m, i) => <MaterialCard key={m.id} material={m} index={i} selected={m.id === material.id} onClick={() => select(m)} />)}</div>
        </section>
        <div className="collection-footnote"><span><span className="tiny-dot" />Selecione um material para explorar</span>
          <button onClick={() => setDialog('report')}><CheckCheck size={14} />6 amostras testadas<ChevronRight size={12} /></button></div>
      </div>}
      {page === 'library' && <LibraryPage materials={materials} onSelect={select} onImport={() => setDialog('import')} notify={notify} />}
      {page === 'pipeline' && <PipelinePage materials={presets} onReport={() => setDialog('report')} />}
      <footer className="site-footer"><div><Cpu size={13} /><span>Processamento local</span><span className="footer-divider">/</span><span className="footer-engine">TexelLab Engine {ENGINE_VERSION}</span></div>
        <div className="source-credit">Texturas CC0<span className="footer-divider">/</span><a href="https://polyhaven.com/textures" target="_blank" rel="noreferrer">Poly Haven<ExternalLink size={10} /></a><span className="credit-plus">+</span><a href="https://www.texturecan.com/details/537/" target="_blank" rel="noreferrer">TextureCan<ExternalLink size={10} /></a></div></footer>
    </main>
    {dialog === 'export' && <ExportDialog material={material} recipe={recipe} result={result} colors={colors} activePalette={activePalette} notify={notify} onClose={() => setDialog(null)} />}
    {dialog === 'import' && <ImportDialog presets={presets} onClose={() => setDialog(null)} onImport={m => { setCustom(p => [...p, m]); setActiveId(m.id); setView('compare'); navigate('lab'); notify('Textura importada. Preparando a ilustração.') }} />}
    {dialog === 'expand' && <Modal title={material.name} eyebrow="INSPEÇÃO / VISTA AMPLIADA" wide onClose={() => setDialog(null)}><Preview {...previewProps} expanded /><p className="expanded-caption">{view === 'compare' ? 'Arraste o divisor ou use as setas do teclado para comparar.' : view === 'mosaic' ? 'Verifique o ritmo das formas e a continuidade entre os nove tiles.' : 'Resultado exibido com ampliação nearest, sem suavização.'}</p></Modal>}
    {dialog === 'report' && <ReportDialog materials={presets} onClose={() => setDialog(null)} />}
    {toast && <div className="toast" role="status"><span><Check size={13} /></span>{toast}<button onClick={() => setToast('')} aria-label="Dispensar aviso"><X size={13} /></button></div>}
  </div>
}
