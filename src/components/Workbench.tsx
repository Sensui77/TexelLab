import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { ArrowLeftRight, Check, ChevronDown, ChevronLeft, ChevronRight, Columns2, Download, Expand, FileImage, Grid3X3, Image as ImageIcon, LoaderCircle, LocateFixed, MoveHorizontal, MoveVertical, RotateCcw, Scan, SlidersHorizontal, Spline } from 'lucide-react'
import { resizePalette } from '../../pipeline/engine.mjs'
import type { GrainAxis, Material, Recipe, View } from '../types'

interface PreviewProps {
  material: Material; recipe: Recipe; result: string; original: string; busy: boolean; index: number
  view: View; onView: (v: View) => void; onExpand?: () => void; expanded?: boolean
}

export function Preview({ material, recipe, result, original, busy, index, view, onView, onExpand, expanded }: PreviewProps) {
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
        {view === 'compare' && <img className="stage-image" src={original} alt={`${material.name}, textura original`} draggable={false} style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />}
        {view === 'compare' && split > 10 && <span className="stage-label label-left"><span className="label-dot" />ORIGINAL{recipe.zoom > 1 ? ` · ${recipe.zoom}×` : ''}</span>}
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
      <div className="preview-meta">{view === 'mosaic' ? '3 × 3 tiles' : `${recipe.size} × ${recipe.size} px`}{recipe.zoom > 1 && view !== 'mosaic' && <span className="meta-zoom">recorte {recipe.zoom}×</span>}<span className="footer-cross">+</span></div>
    </div>
  </section>
}

function RangeField({ name, label = name, value, onChange, hint }: { name: string; label?: string; value: number; onChange: (n: number) => void; hint: string }) {
  return <label className="range-field" title={hint}><span className="field-heading"><span>{label}</span><output>{value}<span>%</span></output></span>
    <input type="range" min="0" max="100" value={value} aria-label={name} aria-description={hint} onChange={e => onChange(Number(e.target.value))} style={{ '--fill': `${value}%` } as CSSProperties} /></label>
}

// Chooses which block of the source becomes the tile. Positions snap to sixteenths of the image,
// which keeps the frame on the grid of regular tiles.
function CropField({ image, recipe, onChange }: { image: string; recipe: Recipe; onChange: (x: number, y: number) => void }) {
  const map = useRef<HTMLDivElement>(null), drag = useRef<number | null>(null)
  const free = 1 - 1 / recipe.zoom, side = 100 / recipe.zoom, steps = free * 16
  const snap = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * steps) / steps
  const update = (x: number, y: number) => { if (x !== recipe.cropX || y !== recipe.cropY) onChange(x, y) }
  function place(e: PointerEvent<HTMLDivElement>) {
    if (!map.current) return
    const rect = map.current.getBoundingClientRect()
    update(snap(((e.clientX - rect.left) / rect.width - 0.5 / recipe.zoom) / free), snap(((e.clientY - rect.top) / rect.height - 0.5 / recipe.zoom) / free))
  }
  function nudge(e: KeyboardEvent<HTMLDivElement>) {
    const moves: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
    const step = moves[e.key]
    if (!step) return
    e.preventDefault()
    update(snap(recipe.cropX + step[0] / steps), snap(recipe.cropY + step[1] / steps))
  }
  const centered = recipe.cropX === 0.5 && recipe.cropY === 0.5
  return <div className="crop-field">
    <div className="crop-map" ref={map} tabIndex={0} role="group" aria-label="Posição do recorte. Use as setas para mover." onKeyDown={nudge}
      onPointerDown={e => { drag.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); place(e) }}
      onPointerMove={e => { if (drag.current === e.pointerId) place(e) }}
      onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
      <img src={image} alt="" draggable={false} />
      <span className="crop-window" style={{ left: `${(100 - side) * recipe.cropX}%`, top: `${(100 - side) * recipe.cropY}%`, width: `${side}%`, height: `${side}%` }} />
    </div>
    <div className="crop-copy"><strong>BLOCO DE 1/{recipe.zoom} DO LADO</strong>Arraste o quadro para escolher o trecho que vira o tile.
      <button type="button" onClick={() => update(0.5, 0.5)} disabled={centered}><LocateFixed size={12} />Centralizar</button></div>
  </div>
}

const axes: { id: GrainAxis; title: string; icon?: typeof MoveHorizontal; label?: string }[] = [
  { id: 'auto', title: 'Detectar o eixo dos veios', label: 'Auto' },
  { id: 'x', title: 'Veios horizontais', icon: MoveHorizontal },
  { id: 'y', title: 'Veios verticais', icon: MoveVertical },
  { id: 'local', title: 'Veios locais', icon: Spline, label: 'Local' },
]

function PaletteField({ recipe, onChange }: { recipe: Recipe; onChange: (patch: Partial<Recipe>) => void }) {
  const { palette, splitAt } = recipe
  const count = palette.length, cut = splitAt || Math.floor(count / 2)
  const rows = count <= 8 ? [palette] : [palette.slice(0, cut), palette.slice(cut)]
  return <div className="palette-field" role="group" aria-label="Rampa de cores">
    <div className="field-heading"><span>Rampa de cores</span>
      <span className="select-wrap color-count"><select aria-label="Quantidade de cores" value={count}
        onChange={e => onChange(resizePalette(recipe, Number(e.target.value)))}>
        {Array.from({ length: 9 }, (_, i) => <option key={i} value={i + 8}>{i + 8} cores</option>)}
      </select><ChevronDown size={11} /></span>
    </div>
    <div className="palette-strip">{rows.map((colors, row) => <div className="palette-row" key={row}>
      {colors.map((hex, col) => {
        const i = row * cut + col
        return <label key={i} style={{ background: hex }} title={`Editar cor ${i + 1}: ${hex}`}>
          <input type="color" aria-label={`Cor ${i + 1} da paleta`} value={hex}
            onChange={e => onChange({ palette: palette.map((color, index) => i === index ? e.target.value : color) })} />
        </label>
      })}
    </div>)}</div>
  </div>
}

export function Inspector({ material, recipe, busy, onChange, onReset, onExport }: {
  material: Material; recipe: Recipe; busy: boolean; onChange: (r: Recipe) => void; onReset: () => void; onExport: () => void
}) {
  const set = (patch: Partial<Recipe>) => onChange({ ...recipe, ...patch })
  return <aside className="inspector panel" aria-label="Parâmetros da textura">
    <div className="panel-bar"><h2><SlidersHorizontal size={16} />Parâmetros</h2>
      <button className="reset-button" onClick={onReset} title="Restaurar parâmetros do material" aria-label="Restaurar parâmetros"><RotateCcw size={14} /></button></div>
    <div className="inspector-body">
      <div className="inspector-section" role="group" aria-label="Entrada">
        <h3 className="section-label">Entrada</h3>
        <label className="field-stack"><span>Resolução</span><span className="select-wrap"><select aria-label="Resolução de saída" value={recipe.size} onChange={e => set({ size: Number(e.target.value) })}>
          {[64, 128, 256, 512].map(n => <option key={n} value={n}>{n} × {n} px</option>)}</select><ChevronDown size={12} /></span></label>
        <div className="field-stack" title="Usa só um bloco da origem antes de reduzir. Em padrões densos, 2× ou 4× em 64 ou 128 px dão a leitura graúda de pixel art."><span>Recorte</span>
          <div className="segmented" role="group" aria-label="Recorte do tile">{[1, 2, 4].map(z => <button key={z} type="button" aria-pressed={recipe.zoom === z}
            aria-label={`Recorte ${z}×`} onClick={() => set({ zoom: z })}>{z}×</button>)}</div></div>
        {recipe.zoom > 1 && <CropField image={material.original} recipe={recipe} onChange={(cropX, cropY) => set({ cropX, cropY })} />}
      </div>
      <div className="inspector-section" role="group" aria-label="Formas">
        <h3 className="section-label">Formas</h3>
        <RangeField name="Delight" value={recipe.delight} onChange={delight => set({ delight })} hint="Uniformiza variações amplas de brilho, para que um tijolo mais escuro ou uma mancha não carimbe o mosaico. Acima de 55% o raio também encurta." />
        <RangeField name="Zona morta" value={recipe.calm} onChange={calm => set({ calm })} hint="Achata o que é calmo: diferenças de cor e de altura abaixo do limiar colapsam na cor dominante antes do filtro." />
        <RangeField name="Simplificação" value={recipe.simplify} onChange={simplify => set({ simplify })} hint="Agrupa a superfície em formas maiores sem apagar as bordas de cor." />
        <RangeField name="Veios" value={recipe.grain} onChange={grain => set({ grain })} hint="Alonga a pincelada. Acima de zero, escolha um eixo fixo, automático ou local." />
        {recipe.grain > 0 && <div className="field-row"><span>Eixo dos veios</span>
          <div className="segmented axes" role="group" aria-label="Eixo dos veios">{axes.map(({ id, title, icon: Icon, label }) => <button key={id} type="button"
            aria-pressed={recipe.grainAxis === id} aria-label={title} title={id === 'local' ? 'Seguir a tangente de cada borda' : title}
            onClick={() => set({ grainAxis: id })}>{Icon && <Icon size={13} />}{label}</button>)}</div></div>}
      </div>
      <div className="inspector-section" role="group" aria-label="Acabamento">
        <h3 className="section-label">Acabamento</h3>
        <RangeField name="Relevo" value={recipe.relief} onChange={relief => set({ relief })} hint="Controla a luz direcional nas quinas do material." />
        <RangeField name="Oclusão ambiental" label="Oclusão (AO)" value={recipe.ao} onChange={ao => set({ ao })} hint="Escurece suavemente as cavidades pela altura ou luminosidade, sem traçar linhas." />
        <RangeField name="Dithering" value={recipe.dither} onChange={dither => set({ dither })} hint="Alarga a faixa de transição entre tons vizinhos onde atuam o Bayer e o carvão." />
        <RangeField name="Brush Carvão" value={recipe.brush} onChange={brush => set({ brush })} hint="Substitui a trama Bayer por cerdas secas ao longo das bordas. A largura da faixa depende do Dithering." />
        {recipe.dither === 0 && recipe.brush > 0 && <p className="brush-hint">Aumente o Dithering para ver o carvão.</p>}
        <RangeField name="Rejunte" value={recipe.grout} onChange={grout => set({ grout })} hint="Limpa os pixels intermediários das bordas e traça uma linha contínua de 1 px nos vales estreitos." />
        <label className="check-field" title="Aproxima as bordas opostas em uma faixa de 6%. Útil quando o recorte não repete sozinho; confira no mosaico.">
          <input type="checkbox" checked={recipe.seamless} onChange={e => set({ seamless: e.target.checked })} /><span>Costurar bordas</span></label>
      </div>
      <PaletteField recipe={recipe} onChange={set} />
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
