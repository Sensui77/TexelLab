import { useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { ArrowLeftRight, Check, ChevronDown, ChevronLeft, ChevronRight, Columns2, Download, Expand, FileImage, Grid3X3, Image as ImageIcon, LoaderCircle, RotateCcw, Scan, SlidersHorizontal } from 'lucide-react'
import type { Material, Recipe, View } from '../types'

interface PreviewProps {
  material: Material; recipe: Recipe; result: string; busy: boolean; index: number
  view: View; onView: (v: View) => void; onExpand?: () => void; expanded?: boolean
}

export function Preview({ material, recipe, result, busy, index, view, onView, onExpand, expanded }: PreviewProps) {
  const [split, setSplit] = useState(50)
  const stage = useRef<HTMLDivElement>(null)
  const pointer = useRef<number | null>(null)
  function move(e: PointerEvent<HTMLDivElement>) {
    if (!stage.current) return
    const rect = stage.current.getBoundingClientRect()
    setSplit(Math.max(0, Math.min(100, (e.clientX - rect.left) / rect.width * 100)))
  }
  const views = [{ id: 'compare' as const, text: 'Comparar', icon: Columns2 },
    { id: 'result' as const, text: 'Resultado', icon: ImageIcon }, { id: 'mosaic' as const, text: 'Mosaico', icon: Grid3X3 }]
  return <section className={`preview-panel panel ${expanded ? 'expanded-preview' : ''}`} aria-label="Visualizador de textura">
    <div className="panel-bar preview-bar"><h2><Scan size={17} />Visualizador</h2>
      <div className="view-actions"><div className="view-tabs" aria-label="Modo de visualização">
        {views.map(({ id, text, icon: Icon }) => <button key={id} className={view === id ? 'active' : ''} onClick={() => onView(id)}
          aria-pressed={view === id} aria-label={text} title={text}><Icon size={13} /><span>{text}</span></button>)}
      </div>{onExpand && <button className="expand-button" onClick={onExpand} aria-label="Ampliar visualizador" title="Ampliar visualizador"><Expand size={16} /></button>}</div>
    </div>
    <div className={`preview-stage ${view === 'compare' ? 'comparison-stage' : ''} ${view === 'mosaic' ? 'mosaic-stage' : ''}`} ref={stage}
      onPointerDown={e => { if (view !== 'compare') return; pointer.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); move(e) }}
      onPointerMove={e => { if (pointer.current === e.pointerId && view === 'compare') move(e) }}
      onPointerUp={() => { pointer.current = null }} onPointerCancel={() => { pointer.current = null }}>
      {view === 'mosaic' ? <><div className="mosaic-square">{Array.from({ length: 9 }, (_, i) => <img key={i} src={result} alt={i === 0 ? `Mosaico de ${material.name}` : ''} draggable={false} />)}</div>
        <span className="stage-label label-right"><Grid3X3 size={11} />MOSAICO 3 × 3</span></> : <>
        <img className="stage-image pixelated" src={result} alt={`${material.name}, versão ilustrada`} draggable={false} />
        {view === 'compare' && <img className="stage-image" src={material.original} alt={`${material.name}, textura original`} draggable={false} style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />}
        {view === 'compare' && split > 10 && <span className="stage-label label-left"><span className="label-dot" />ORIGINAL</span>}
        {(view === 'result' || split < 88) && <span className="stage-label label-right processed-label"><span className="label-dot" />ILUSTRADA</span>}
        {view === 'compare' && <div className="split-rule" style={{ left: `${split}%` }}>
          <div className="split-handle" role="slider" tabIndex={0} aria-label="Divisor entre original e ilustrada" aria-valuenow={Math.round(split)} aria-valuemin={0} aria-valuemax={100}
            aria-valuetext={`${Math.round(split)}% de textura original`} onKeyDown={e => {
              if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
                e.preventDefault(); setSplit(s => e.key === 'Home' ? 0 : e.key === 'End' ? 100 : Math.max(0, Math.min(100, s + (e.key === 'ArrowRight' ? 2 : -2))))
              }
            }}><ChevronLeft size={15} /><ChevronRight size={15} /></div>
        </div>}
      </>}
      {busy && <div className="processing-line" aria-label="Processando textura" />}
    </div>
    <div className="preview-footer"><div className="file-name"><FileImage size={15} /><strong>{material.name}</strong><span className="file-id">MAT_{String(index + 1).padStart(3, '0')}</span></div>
      <div className="preview-meta">{view === 'mosaic' ? '3 × 3 tiles' : `${recipe.size} × ${recipe.size} px`}<span className="footer-cross">+</span></div>
    </div>
  </section>
}

function RangeField({ name, value, onChange, hint }: { name: string; value: number; onChange: (n: number) => void; hint: string }) {
  return <label className="range-field" title={hint}><span className="field-heading"><span>{name}</span><output>{value}<span>%</span></output></span>
    <input type="range" min="0" max="100" value={value} aria-label={name} onChange={e => onChange(Number(e.target.value))} style={{ '--fill': `${value}%` } as CSSProperties} /></label>
}

export function Inspector({ recipe, busy, onChange, onReset, onExport }: {
  recipe: Recipe; busy: boolean; onChange: (r: Recipe) => void; onReset: () => void; onExport: () => void
}) {
  return <aside className="inspector panel" aria-label="Parâmetros da textura">
    <div className="panel-bar"><h2><SlidersHorizontal size={16} />Parâmetros</h2>
      <button className="reset-button" onClick={onReset} title="Restaurar parâmetros do material" aria-label="Restaurar parâmetros"><RotateCcw size={14} /></button></div>
    <div className="inspector-body">
      <label className="resolution-row"><span>Resolução</span><span className="select-wrap"><select aria-label="Resolução de saída" value={recipe.size} onChange={e => onChange({ ...recipe, size: Number(e.target.value) })}>
        {[64, 128, 256, 512].map(n => <option key={n} value={n}>{n} × {n} px</option>)}</select><ChevronDown size={12} /></span></label>
      <div className="range-group">
        <RangeField name="Simplificação" value={recipe.simplify} onChange={simplify => onChange({ ...recipe, simplify })} hint="Agrupa a superfície em formas maiores sem apagar as bordas de cor." />
        <RangeField name="Relevo" value={recipe.relief} onChange={relief => onChange({ ...recipe, relief })} hint="Controla a luz direcional nas quinas do material." />
        <RangeField name="Dithering" value={recipe.dither} onChange={dither => onChange({ ...recipe, dither })} hint="Alarga a faixa de transição tramada entre tons vizinhos." />
      </div>
      <div className="palette-field"><div className="field-heading"><span>Rampa de cores</span><span className="color-count">{recipe.palette.length} cores</span></div>
        <div className="palette-strip">{recipe.palette.map((hex, i) => <label key={i} style={{ background: hex }} title={`Editar cor ${i + 1}: ${hex}`}>
          <input type="color" aria-label={`Cor ${i + 1} da paleta`} value={hex} onChange={e => onChange({ ...recipe, palette: recipe.palette.map((c, k) => i === k ? e.target.value : c) })} /></label>)}</div>
      </div>
      <button className="button button-primary export-button" onClick={onExport} disabled={busy}>{busy ? <LoaderCircle size={16} className="spin" /> : <Download size={16} />}{busy ? 'Processando…' : 'Exportar textura'}</button>
    </div>
  </aside>
}

export function MaterialCard({ material, index, selected, onClick, original = false, large = false }: {
  material: Material; index: number; selected?: boolean; onClick: () => void; original?: boolean; large?: boolean
}) {
  return <button className={`material-card ${selected ? 'selected' : ''} ${large ? 'large-card' : ''}`} onClick={onClick}
    aria-label={`Abrir ${material.name}`} aria-pressed={selected} style={{ '--order': index } as CSSProperties}>
    <div className={`thumb thumb-${material.profile}`}><img src={original ? material.original : material.result || material.original} className={original ? '' : 'pixelated'} alt="" />
      <span className="material-index">{String(index + 1).padStart(2, '0')}</span>
      {selected && <span className="selected-check"><Check size={12} strokeWidth={3} /></span>}
      {large && <span className="open-material"><ArrowLeftRight size={13} />Comparar</span>}
    </div>
    <div className="material-caption"><h3>{material.name}</h3><span>{material.category}</span></div>
  </button>
}