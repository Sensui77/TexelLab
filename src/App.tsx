import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Check, CheckCheck, ChevronRight, Cpu, ExternalLink, Layers3, Upload, X } from 'lucide-react'
import baseData from './data/materials.json'
import type { Material, Page, Recipe, View } from './types'
import { getRecipe } from './types'
import { Brand } from './components/Brand'
import { Inspector, MaterialCard, Preview } from './components/Workbench'
import { ExportDialog, ImportDialog, ReportDialog } from './components/Dialogs'
import { LibraryPage, PipelinePage } from './components/Pages'
import { Modal } from './components/Modal'

const presets: Material[] = baseData
const pageHash: Record<Page, string> = { lab: 'laboratorio', library: 'biblioteca', pipeline: 'pipeline' }
const pageFromHash = (): Page => window.location.hash === '#biblioteca' ? 'library' : window.location.hash === '#pipeline' ? 'pipeline' : 'lab'
const readLocal = <T,>(key: string, fallback: T): T => {
  try { return JSON.parse(localStorage.getItem('texellab.2.' + key) || 'null') ?? fallback } catch { return fallback }
}

export default function App() {
  const [page, setPage] = useState<Page>(pageFromHash)
  const [custom, setCustom] = useState<Material[]>(() => readLocal('materials', []))
  const [recipes, setRecipes] = useState<Record<string, Recipe>>(() => readLocal('recipes', {}))
  const [activeId, setActiveId] = useState('brick'), [view, setView] = useState<View>('compare')
  const [dialog, setDialog] = useState<'import' | 'export' | 'expand' | 'report' | null>(null)
  const [toast, setToast] = useState('')
  const [rendered, setRendered] = useState({ key: '', url: '', colors: 0, error: '' })
  const materials = useMemo(() => [...presets, ...custom], [custom])
  const material = materials.find(m => m.id === activeId) || presets[0]
  const index = materials.indexOf(material)
  const recipe = useMemo(() => recipes[material.id] || getRecipe(material), [recipes, material])
  const defaultResult = Boolean(material.result) && JSON.stringify(recipe) === JSON.stringify(getRecipe(material))
  const renderKey = material.id + JSON.stringify(recipe)
  const current = !defaultResult && rendered.key === renderKey
  const busy = !defaultResult && !current
  const result = current && rendered.url ? rendered.url : material.result || material.original
  const colors = current ? rendered.colors : material.usedColors
  const error = current ? rendered.error : ''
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
    catch { notify('Armazenamento cheio. A textura continua disponível nesta sessão.') }
  }, [custom, notify])
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(''), 3400)
    return () => window.clearTimeout(t)
  }, [toast])
  useEffect(() => {
    setRendered({ key: '', url: '', colors: 0, error: '' })
    if (defaultResult) return
    let worker: Worker | null = null, active = true, objectUrl = ''
    const fail = (message: string) => { if (active) setRendered({ key: renderKey, url: '', colors: 0, error: message }) }
    const timer = window.setTimeout(() => {
      try {
        worker = new Worker('/pipeline/worker.mjs', { type: 'module' })
        worker.onmessage = ({ data }) => {
          if (!active) return
          if (data.error) { fail('Falha no processamento. Restaure os parâmetros ou importe a imagem novamente.'); return }
          objectUrl = URL.createObjectURL(data.blob)
          setRendered({ key: renderKey, url: objectUrl, colors: data.colors, error: '' })
          if (material.custom && !material.result && JSON.stringify(recipe) === JSON.stringify(getRecipe(material))) {
            const reader = new FileReader()
            reader.onload = () => { if (active) setCustom(items => items.map(m => m.id === material.id ? { ...m, result: String(reader.result), usedColors: data.colors } : m)) }
            reader.readAsDataURL(data.blob)
          }
          worker?.terminate()
        }
        worker.onerror = () => fail('Seu navegador não conseguiu iniciar o motor local. Tente um navegador atualizado.')
        worker.postMessage({ source: material.original, height: material.heightMap, recipe })
      } catch { fail('Motor local indisponível. Os seis exemplos prontos ainda podem ser explorados.') }
    }, 90)
    return () => { active = false; clearTimeout(timer); worker?.terminate(); if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [defaultResult, material, recipe, renderKey])

  function navigate(next: Page) {
    setPage(next); setDialog(null)
    if (window.location.hash !== '#' + pageHash[next]) window.location.hash = pageHash[next]
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  function select(m: Material) {
    setActiveId(m.id)
    if (page !== 'lab') navigate('lab')
    else if (window.innerWidth <= 680) document.querySelector('.workbench')?.scrollIntoView({
      block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  }
  function updateRecipe(next: Recipe) { setRecipes(p => ({ ...p, [material.id]: next })) }
  function reset() { setRecipes(p => { const next = { ...p }; delete next[material.id]; return next }); notify('Parâmetros originais restaurados.') }
  const previewProps = { material, recipe, result, busy, index, view, onView: setView }
  const nav = [{ id: 'lab' as const, name: 'Laboratório' }, { id: 'library' as const, name: 'Biblioteca' }, { id: 'pipeline' as const, name: 'Pipeline' }]
  return <div className="app-shell">
    <header className="site-header"><div className="header-inner"><Brand onClick={() => navigate('lab')} /><span className="header-separator" />
      <nav className="main-nav" aria-label="Navegação principal">{nav.map(item => <a key={item.id} href={'#' + pageHash[item.id]} onClick={e => { e.preventDefault(); navigate(item.id) }} aria-current={page === item.id ? 'page' : undefined} className={page === item.id ? 'current' : ''}>{item.name}</a>)}</nav>
      <div className="system-status"><span className="system-dot" /><span>Motor ativo</span><span className="version">v2.0</span></div></div></header>
    <main className="main-container">
      {page === 'lab' && <div className="page-content">
        <div className="page-intro"><div><div className="eyebrow"><span className="eyebrow-dashes">//</span>ESTÚDIO DE MATERIAIS</div><h1>Laboratório de texturas<span className="title-period">.</span></h1>
          <p>Transforme superfícies reais em texturas com acabamento ilustrado.</p></div>
          <button className="button button-secondary import-button" onClick={() => setDialog('import')}><Upload size={15} />Importar textura</button></div>
        <div className="workbench"><Preview {...previewProps} onExpand={() => setDialog('expand')} /><Inspector recipe={recipe} onChange={updateRecipe} busy={busy || Boolean(error)} onReset={reset} onExport={() => setDialog('export')} /></div>
        {error && <div className="error-message" role="alert">{error} <button onClick={reset}>Restaurar parâmetros</button></div>}
        <section className="material-section"><div className="collection-heading"><div className="section-heading"><Layers3 size={19} /><h2>Biblioteca de materiais</h2><span className="count-badge">{String(materials.length).padStart(2, '0')}</span></div>
          <button className="text-button view-library" onClick={() => navigate('library')}>Ver biblioteca<ArrowUpRight size={14} /></button></div>
          <div className="material-grid">{materials.map((m, i) => <MaterialCard key={m.id} material={m} index={i} selected={m.id === material.id} onClick={() => select(m)} />)}</div>
        </section>
        <div className="collection-footnote"><span><span className="tiny-dot" />Selecione um material para explorar</span>
          <button onClick={() => setDialog('report')}><CheckCheck size={14} />6 amostras testadas<ChevronRight size={12} /></button></div>
      </div>}
      {page === 'library' && <LibraryPage materials={materials} onSelect={select} onImport={() => setDialog('import')} />}
      {page === 'pipeline' && <PipelinePage materials={presets} onReport={() => setDialog('report')} />}
      <footer className="site-footer"><div><Cpu size={13} /><span>Processamento local</span><span className="footer-divider">/</span><span className="footer-engine">TexelLab Engine 2.0</span></div>
        <div className="source-credit">Texturas CC0<span className="footer-divider">/</span><a href="https://polyhaven.com/textures" target="_blank" rel="noreferrer">Poly Haven<ExternalLink size={10} /></a><span className="credit-plus">+</span><a href="https://www.texturecan.com/details/537/" target="_blank" rel="noreferrer">TextureCan<ExternalLink size={10} /></a></div></footer>
    </main>
    {dialog === 'export' && <ExportDialog material={material} recipe={recipe} result={result} colors={colors} notify={notify} onClose={() => setDialog(null)} />}
    {dialog === 'import' && <ImportDialog presets={presets} onClose={() => setDialog(null)} onImport={m => { setCustom(p => [...p, m]); setActiveId(m.id); setView('compare'); navigate('lab'); notify('Textura importada. Preparando a ilustração.') }} />}
    {dialog === 'expand' && <Modal title={material.name} eyebrow="INSPEÇÃO / VISTA AMPLIADA" wide onClose={() => setDialog(null)}><Preview {...previewProps} expanded /><p className="expanded-caption">{view === 'compare' ? 'Arraste o divisor ou use as setas do teclado para comparar.' : view === 'mosaic' ? 'Verifique o ritmo das formas e a continuidade entre os nove tiles.' : 'Resultado exibido com ampliação nearest, sem suavização.'}</p></Modal>}
    {dialog === 'report' && <ReportDialog materials={presets} onClose={() => setDialog(null)} />}
    {toast && <div className="toast" role="status"><span><Check size={13} /></span>{toast}<button onClick={() => setToast('')} aria-label="Dispensar aviso"><X size={13} /></button></div>}
  </div>
}
