import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { ArrowLeftRight, Check, ChevronDown, ChevronLeft, ChevronRight, Columns2, Download, Expand, FileImage, FileJson, Grid3X3, Image as ImageIcon, LoaderCircle, LocateFixed, MoveHorizontal, MoveVertical, Paintbrush, RotateCcw, Scan, Settings2, SlidersHorizontal, Spline } from 'lucide-react'
import { artStylePatch, PAINTED_PALETTES, paletteVariantPatch, resizePalette, supportsPieceVariation, type ArtStyle, type HeightPolarity, type KuwaharaMode, type SeamlessMode } from '../../pipeline/engine.mjs'
import { getRecipe, type BrickToneMode, type BrushMode, type GrainAxis, type Material, type PaletteMode, type Recipe, type SplitMode, type View } from '../types'
import { presets, references } from '../data/materials'
import { openRecipe } from '../lib/files'
import './workbench.css'

interface PreviewProps {
  material: Material; recipe: Recipe; result: string; original: string; busy: boolean; index: number
  view: View; onView: (v: View) => void; onExpand?: () => void; expanded?: boolean
  reference: string; onReference: (version: string) => void
}

export function Preview({ material, recipe, result, original, busy, index, view, onView, onExpand, expanded, reference, onReference }: PreviewProps) {
  const [split, setSplit] = useState(50)
  const versions = references.get(material.id) || []
  const previous = versions.find(v => v.version === reference)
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
          aria-pressed={view === id} aria-label={text} title={text}><Icon size={14} /><span>{text}</span></button>)}
      </div>{onExpand && <button className="expand-button" onClick={onExpand} aria-label="Ampliar visualizador" title="Ampliar visualizador"><Expand size={16} /></button>}</div>
    </div>
    <div className={`preview-stage ${view === 'compare' ? 'comparison-stage' : ''} ${view === 'mosaic' ? 'mosaic-stage' : ''}`} ref={stage}
      onPointerDown={e => { if (view !== 'compare') return; pointer.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); move(e) }}
      onPointerMove={e => { if (pointer.current === e.pointerId && view === 'compare') move(e) }}
      onPointerUp={() => { pointer.current = null }} onPointerCancel={() => { pointer.current = null }}>
      {view === 'mosaic' ? <><div className="mosaic-square">{Array.from({ length: 9 }, (_, i) => <img key={i} src={result} alt={i === 0 ? `Mosaico de ${material.name}` : ''} draggable={false} />)}</div>
        <span className="stage-label label-right"><Grid3X3 size={11} />MOSAICO 3 × 3</span></> : <>
        <img className="stage-image pixelated" src={result} alt={`${material.name}, versão ilustrada`} draggable={false} />
        {view === 'compare' && <img className={`stage-image ${previous ? 'archived-image' : ''}`} src={previous?.url || original} alt={`${material.name}, ${previous ? `TexelLab ${reference}` : 'textura original'}`} draggable={false} style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />}
        {view === 'compare' && split > 10 && <label className="stage-label label-left" onPointerDown={e => e.stopPropagation()}>
          <span className="label-dot" />{previous ? `TEXELLAB ${reference}` : `ORIGINAL${recipe.zoom > 1 ? ` · ${recipe.zoom}×` : ''}`}
          {versions.length > 0 && <><ChevronDown size={12} /><select aria-label="Referência da comparação" title="Comparar com a foto ou com uma versão anterior" value={reference} onChange={e => onReference(e.target.value)}>
            <option value="original">Foto original</option>
            {versions.map(v => <option key={v.version} value={v.version}>TexelLab {v.version}{v.version === '2.0' && versions.length === 2 ? ' / 2.1' : ''}</option>)}
          </select></>}
        </label>}
        {(view === 'result' || split < 88) && <span className="stage-label label-right processed-label"><span className="label-dot" />ILUSTRADA</span>}
        {view === 'compare' && <div className="split-rule" style={{ left: `${split}%` }}>
          <div className="split-handle" role="slider" tabIndex={0} aria-label="Divisor entre original e ilustrada" aria-valuenow={Math.round(split)} aria-valuemin={0} aria-valuemax={100}
            aria-valuetext={`${Math.round(split)}% de ${previous ? `TexelLab ${reference}` : 'textura original'}`} onKeyDown={e => {
              if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
                e.preventDefault(); setSplit(s => e.key === 'Home' ? 0 : e.key === 'End' ? 100 : Math.max(0, Math.min(100, s + (e.key === 'ArrowRight' ? 2 : -2))))
              }
            }}><ChevronLeft size={15} /><ChevronRight size={15} /></div>
        </div>}
      </>}
      {busy && <div className="processing-line" aria-label="Processando textura" />}
    </div>
    <div className="preview-footer"><div className="file-name"><FileImage size={15} /><strong>{material.name}</strong><span className="file-id">MAT_{String(index + 1).padStart(3, '0')}</span></div>
      <div className="preview-meta">{view === 'mosaic' ? '3 × 3 tiles' : `${recipe.size} × ${recipe.size} px`}{recipe.zoom > 1 && view !== 'mosaic' && <span className="meta-zoom">recorte {recipe.zoom}×</span>}</div>
    </div>
  </section>
}

function RangeField({ name, label = name, value, onChange, hint }: { name: string; label?: string; value: number; onChange: (n: number) => void; hint: string }) {
  return <label className="range-field" title={hint}><span className="field-heading"><span>{label}</span><output>{value}<span>%</span></output></span>
    <input type="range" min="0" max="100" value={value} aria-label={name} aria-description={hint} onChange={e => onChange(Number(e.target.value))} style={{ '--fill': `${value}%` } as CSSProperties} /></label>
}

type Paint = Pick<Recipe, 'strokes' | 'ink' | 'volume' | 'paintingMode'>

function PaintControls({ material, recipe, onChange }: { material: Material; recipe: Recipe; onChange: (patch: Partial<Paint>) => void }) {
  const lastPaint = useRef(new Map<string, Paint>())
  const { strokes, ink, volume, paintingMode } = recipe
  const forced = paintingMode === 'on' || paintingMode === 'off'
  const enabled = forced ? paintingMode === 'on' : strokes + ink + volume > 0
  function toggle() {
    if (forced) {
      onChange({ paintingMode: enabled ? 'off' : 'on' })
      return
    }
    if (enabled) {
      lastPaint.current.set(material.id, { strokes, ink, volume })
      onChange({ strokes: 0, ink: 0, volume: 0 })
    } else {
      const preset = presets.find(p => p.profile === material.profile) || presets[0]
      onChange(lastPaint.current.get(material.id) ?? { strokes: preset.strokes, ink: preset.ink, volume: preset.volume })
    }
  }
  return <section className="paint-controls" aria-labelledby="paint-title">
    <div className="paint-heading">
      <h3 id="paint-title"><Paintbrush size={17} />Pintura orgânica</h3>
      <button className="paint-switch" role="switch" aria-label="Pintura orgânica" aria-checked={enabled} onClick={toggle}
        title={enabled ? (forced ? 'Desativar a pintura sem zerar os controles' : 'Zerar os três controles de pintura') : 'Restaurar a pintura orgânica'} />
    </div>
    <RangeField name="Pinceladas" value={strokes} onChange={strokes => onChange({ strokes })} hint="Pinta gestos largos e acentos finos seguindo a superfície, mesmo sem dithering." />
    <RangeField name="Traço vivo" value={ink} onChange={ink => onChange({ ink })} hint="Varia a pressão do traço nas bordas e deixa reflexos curtos nas quinas iluminadas." />
    <RangeField name="Volume por bloco" value={volume} onChange={volume => onChange({ volume })} hint="Ilumina cada peça do alto à esquerda, pelo mapa de altura ou pelos tons da foto." />
  </section>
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

const artStyles: { id: ArtStyle; title: string; hint?: string }[] = [
  { id: 'quake', title: 'Quake (sombrio)' },
  { id: 'bof3', title: 'Breath of Fire III (pixel limpo)' },
  { id: 'warcraft3', title: 'Warcraft III (pintado)' },
  { id: 'guache', title: 'Guache limpo (Proposta)', hint: 'TROCA a paleta atual pela paleta pintada do perfil. Só mantém a paleta em "Extrair da foto".' },
]

const samePalette = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((c, i) => c.toLowerCase() === b[i].toLowerCase())

// "Pintada alt" copies the hand-authored hexes into recipe.palette (paletteMode "profile", usual splitAt),
// so the exported recipe.json stays compatible without a new palette mode.
function PaletteVariantField({ material, recipe, onChange }: { material: Material; recipe: Recipe; onChange: (patch: Partial<Recipe>) => void }) {
  const painted = PAINTED_PALETTES[recipe.profile as keyof typeof PAINTED_PALETTES]
  if (!painted) return null
  const base = getRecipe(material)
  const value = recipe.paletteMode !== 'extract' && samePalette(recipe.palette, painted) ? 'painted'
    : samePalette(recipe.palette, base.palette) && recipe.paletteMode === base.paletteMode ? 'default' : 'custom'
  return <span className="select-wrap palette-variant" title="Rampa do material ou a alternativa pintada de alto contraste com hue shift">
    <select aria-label="Variante da paleta" value={value} onChange={e => {
      if (e.target.value === 'painted') onChange(paletteVariantPatch(recipe.profile, 'painted')!)
      else if (e.target.value === 'default') onChange({ palette: [...base.palette], splitAt: base.splitAt, paletteMode: base.paletteMode, hueShift: base.hueShift })
    }}>
      <option value="default">Padrão</option>
      <option value="painted">Pintada alt</option>
      {value === 'custom' && <option value="custom" disabled>Editada</option>}
    </select><ChevronDown size={11} /></span>
}

function PaletteField({ material, recipe, displayPalette, onChange }: { material: Material; recipe: Recipe; displayPalette?: string[]; onChange: (patch: Partial<Recipe>) => void }) {
  const shown = displayPalette && displayPalette.length === recipe.palette.length ? displayPalette : recipe.palette
  const { splitAt } = recipe
  const count = shown.length, cut = splitAt || Math.floor(count / 2)
  const rows = count <= 8 ? [shown] : [shown.slice(0, cut), shown.slice(cut)]
  return <div className="palette-field" role="group" aria-label="Rampa de cores">
    <div className="field-heading"><span>{recipe.paletteMode === 'extract' ? 'Rampa extraída' : 'Rampa de cores'}</span>
      <span className="palette-selects"><PaletteVariantField material={material} recipe={recipe} onChange={onChange} />
      <span className="select-wrap color-count"><select aria-label="Quantidade de cores" value={count}
        onChange={e => onChange(resizePalette(recipe, Number(e.target.value)))}>
        {count < 8 && <option value={count}>{count} cores</option>}
        {Array.from({ length: 9 }, (_, i) => <option key={i} value={i + 8}>{i + 8} cores</option>)}
      </select><ChevronDown size={11} /></span></span>
    </div>
    <div className="palette-strip">{rows.map((colors, row) => <div className="palette-row" key={row}>
      {colors.map((hex, col) => {
        const i = row * cut + col
        return <label key={i} style={{ background: hex }} title={`Editar cor ${i + 1}: ${hex}`}>
          <input type="color" aria-label={`Cor ${i + 1} da paleta`} value={hex}
            onChange={e => onChange({ paletteMode: 'profile', palette: shown.map((color, index) => i === index ? e.target.value : color) })} />
        </label>
      })}
    </div>)}</div>
  </div>
}

function RecipeInput({ material, onApply }: { material: Material; onApply: (recipe: Recipe) => void }) {
  const [error, setError] = useState('')
  async function read(file?: File) {
    if (!file) return
    setError('')
    try { onApply(await openRecipe(file, material)) }
    catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível abrir a receita.') }
  }
  return <div className="recipe-input">
    <label className="text-button"><FileJson size={15} />Carregar receita JSON
      <input type="file" className="sr-only" aria-label="Arquivo da receita" accept="application/json,.json"
        onChange={e => { read(e.target.files?.[0]); e.target.value = '' }} />
    </label>
    {error && <p role="alert">{error}</p>}
  </div>
}

export function Inspector({ material, recipe, displayPalette, busy, onChange, onReset, onExport, notify }: {
  material: Material; recipe: Recipe; displayPalette?: string[]; busy: boolean; onChange: (r: Recipe) => void; onReset: () => void; onExport: () => void
  notify: (text: string) => void
}) {
  const [styleUndo, setStyleUndo] = useState<Record<string, Recipe | undefined>>({})
  const beforeStyle = styleUndo[material.id]
  const set = (patch: Partial<Recipe>) => onChange({ ...recipe, ...patch })
  const clearStyle = () => setStyleUndo(last => ({ ...last, [material.id]: undefined }))
  function applyStyle(style: ArtStyle) {
    setStyleUndo(last => ({ ...last, [material.id]: recipe }))
    set(artStylePatch(recipe, style))
    notify(`Estilo aplicado: ${artStyles.find(s => s.id === style)?.title}.`)
  }
  const hasSplitProfile = recipe.profile === 'stone' || recipe.profile === 'metal'
  const minSpanValue = recipe.minSpan ?? 0
  const hueShiftValue = recipe.hueShift ?? 50
  return <aside className="inspector panel" aria-label="Parâmetros da textura">
    <div className="panel-bar"><h2><SlidersHorizontal size={17} />Parâmetros</h2>
      <button className="reset-button" onClick={() => { clearStyle(); onReset() }} title="Restaurar parâmetros do material" aria-label="Restaurar parâmetros"><RotateCcw size={14} />Restaurar</button></div>
    <div className="inspector-body">
      <div className="inspector-section" role="group" aria-label="Entrada">
        <label className="field-stack"><span>Resolução</span><span className="select-wrap"><select aria-label="Resolução de saída" value={recipe.size} onChange={e => set({ size: Number(e.target.value) })}>
          {[64, 128, 256, 512].map(n => <option key={n} value={n}>{n} × {n} px</option>)}</select><ChevronDown size={12} /></span></label>
        <div className="field-stack" title="Usa só um bloco da origem antes de reduzir. Em padrões densos, 2× ou 4× em 64 ou 128 px dão a leitura graúda de pixel art."><span>Recorte</span>
          <div className="segmented" role="group" aria-label="Recorte do tile">{[1, 2, 4].map(z => <button key={z} type="button" aria-pressed={recipe.zoom === z}
            aria-label={`Recorte ${z}×`} onClick={() => set({ zoom: z })}>{z}×</button>)}</div></div>
        {recipe.zoom > 1 && <CropField image={material.original} recipe={recipe} onChange={(cropX, cropY) => set({ cropX, cropY })} />}
        <div className="field-stack span-full style-field">
          <div className="field-heading"><label htmlFor="art-style">Direção de arte</label>
            {beforeStyle && <button type="button" className="text-button" onClick={() => {
              onChange(beforeStyle); clearStyle(); notify('Parâmetros anteriores ao estilo restaurados.')
            }}>Desfazer estilo</button>}</div>
          <span className="select-wrap"><select id="art-style" value="" onChange={e => applyStyle(e.target.value as ArtStyle)}
            title={'Aplica o estilo sobre o material atual. Quake, Breath of Fire III e Warcraft III não trocam o modo de paleta. Guache limpo TROCA a paleta atual pela paleta pintada do perfil, exceto em "Extrair da foto".'}>
            <option value="" disabled>Aplicar um estilo</option>
            {artStyles.map(({ id, title, hint }) => <option key={id} value={id} title={hint}>{title}</option>)}
          </select><ChevronDown size={12} /></span>
        </div>
      </div>
      <PaintControls material={material} recipe={recipe} onChange={set} />
      <details className="advanced-settings">
        <summary><Settings2 size={16} />Ajustes avançados<ChevronDown size={16} /></summary>
        <div className="inspector-section" role="group" aria-label="Formas">
          <h3 className="section-label">Formas</h3>
          <RangeField name="Delight" value={recipe.delight} onChange={delight => set({ delight })} hint="Uniformiza variações amplas de brilho, para que um tijolo mais escuro ou uma mancha não carimbe o mosaico. Acima de 55% o raio também encurta." />
          <RangeField name="Zona morta" value={recipe.calm} onChange={calm => set({ calm })} hint="Achata o que é calmo: diferenças de cor e de altura abaixo do limiar colapsam na cor dominante antes do filtro." />
          <RangeField name="Simplificação" value={recipe.simplify} onChange={simplify => set({ simplify })} hint="Agrupa a superfície em formas maiores sem apagar as bordas de cor." />
          <label className="check-field" title="Reduz a cor e a altura da origem em luz linear antes de voltar a sRGB. Desligado, usa a reamostragem legada.">
            <input type="checkbox" checked={recipe.linearDownsample === true} onChange={e => set({ linearDownsample: e.target.checked })} /><span>Reduzir em luz linear</span></label>
          <label className="field-stack span-full"><span>Kuwahara</span><span className="select-wrap"><select aria-label="Modo Kuwahara" value={recipe.kuwaharaMode ?? 'legacy'}
            onChange={e => set({ kuwaharaMode: e.target.value as KuwaharaMode })}>
            <option value="legacy">Legado (quadrante vencedor)</option>
            <option value="soft4">Suave (4 quadrantes ponderados)</option>
          </select><ChevronDown size={12} /></span></label>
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
          <RangeField name="Desgaste de aresta" value={recipe.edgeWear ?? 0} onChange={edgeWear => set({ edgeWear })} hint="Realça quinas convexas voltadas para a luz. Só atua com um mapa de altura não plano e preserva o rejunte." />
          <RangeField name="Dithering" value={recipe.dither} onChange={dither => set({ dither })} hint="Alarga a faixa de transição entre tons vizinhos onde atuam o Bayer e o carvão." />
          <RangeField name="Brush Carvão" value={recipe.brush} onChange={brush => set({ brush })} hint="Substitui a trama Bayer por cerdas secas ao longo das bordas. A largura da faixa depende do Dithering." />
          {recipe.dither === 0 && recipe.brush > 0 && <p className="brush-hint">Aumente o Dithering para ver o carvão. As pinceladas funcionam sem ele.</p>}
          <RangeField name="Rejunte" value={recipe.grout} onChange={grout => set({ grout })} hint="Limpa os pixels intermediários das bordas e traça uma linha contínua de 1 px nos vales estreitos." />
          {material.heightMap && <label className="field-stack span-full"><span>Polaridade da altura</span><span className="select-wrap"><select aria-label="Polaridade da altura" value={recipe.heightPolarity ?? ''}
            title="Define se o branco do mapa de altura é relevo ou fundo. Em Legado, cada passe usa a própria heurística."
            onChange={e => set({ heightPolarity: (e.target.value || undefined) as HeightPolarity | undefined })}>
            <option value="">Legado (heurística por passe)</option>
            <option value="auto">Auto (detecta mapa invertido)</option>
            <option value="normal">Normal (branco é relevo)</option>
            <option value="inverted">Invertido (branco é fundo)</option>
          </select><ChevronDown size={12} /></span></label>}
          {recipe.profile === 'brick' && <label className="field-stack span-full"><span>Tom do tijolo</span><span className="select-wrap"><select aria-label="Modo de tom do tijolo" value={recipe.brickToneMode ?? 'legacy'}
            onChange={e => set({ brickToneMode: e.target.value as BrickToneMode })}>
            <option value="legacy">Legado (mapa de altura)</option>
            <option value="balanced">Equilibrado (foto + altura)</option>
          </select><ChevronDown size={12} /></span></label>}
          <label className="field-stack span-full"><span>Modo das pinceladas</span><span className="select-wrap"><select aria-label="Modo das pinceladas" value={recipe.brushMode ?? 'legacy'}
            title="Residual: base lavada por sub-rampa e marcas em 3 escalas que só aceitam pixels que se aproximam do tom alvo."
            onChange={e => set({ brushMode: e.target.value as BrushMode })}>
            <option value="legacy">Legado (2 escalas)</option>
            <option value="residual">Residual (base lavada + 3 escalas)</option>
          </select><ChevronDown size={12} /></span></label>
          <label className="check-field" title="Aplica o polinômio quintic de Perlin no ruído periódico, eliminando vincos da grade em pressão, deriva e deformação.">
            <input type="checkbox" checked={recipe.smoothNoise === true} onChange={e => set({ smoothNoise: e.target.checked })} /><span>Ruído suave (quintic)</span></label>
          <label className="check-field" title="Aproxima as bordas opostas em uma faixa de 6%. Útil quando o recorte não repete sozinho; confira no mosaico.">
            <input type="checkbox" checked={recipe.seamless} onChange={e => set({ seamless: e.target.checked })} /><span>Costurar bordas</span></label>
          {recipe.seamless && <label className="field-stack span-full"><span>Modo da costura</span><span className="select-wrap"><select aria-label="Modo da costura" value={recipe.seamlessMode ?? 'legacy'}
            title="Os dois modos aproximam as bordas opostas. Legado também copia a primeira linha e a primeira coluna sobre as últimas."
            onChange={e => set({ seamlessMode: e.target.value as SeamlessMode })}>
            <option value="legacy">Legado (iguala as bordas)</option>
            <option value="periodic">Periódico (não duplica pixels)</option>
          </select><ChevronDown size={12} /></span></label>}
        </div>
        <div className="inspector-section" role="group" aria-label="Cor e extração">
          <h3 className="section-label">Cor e extração</h3>
          <label className="field-stack span-full"><span>Paleta</span><span className="select-wrap"><select aria-label="Modo de paleta" value={recipe.paletteMode ?? 'profile'}
            onChange={e => {
              const mode = e.target.value as PaletteMode
              set(mode === 'extract' ? { paletteMode: 'extract', hueShift: recipe.hueShift ?? 50 } : { paletteMode: 'profile' })
            }}>
            <option value="profile">Usar paleta do perfil</option>
            <option value="extract">Extrair da foto</option>
          </select><ChevronDown size={12} /></span></label>
          {recipe.paletteMode === 'extract' && <>
            <RangeField name="Hue shift" value={hueShiftValue} onChange={hueShift => set({ hueShift })} hint="0% mantém o croma literal; 50% aplica sombra mais fria e luz mais quente atenuando cinzas neutros." />
            <label className="check-field" title="Escala L, a e b proporcionalmente em OKLab durante o Delight, preservando a saturação relativa.">
              <input type="checkbox" checked={recipe.delightUniform === true} onChange={e => set({ delightUniform: e.target.checked })} /><span>Delight uniforme</span></label>
          </>}
          {supportsPieceVariation(recipe.profile) && <>
            <div className="span-full"><RangeField name="Variação por peça" value={recipe.pieceVariation ?? 0} onChange={pieceVariation => set({ pieceVariation })}
              hint="Alterna rampas de croma em OKLab entre as peças, sem mudar seus tons de luz e sombra." /></div>
            <label className="field-stack span-full"><span>Rampas irmãs</span><span className="select-wrap"><select value={recipe.pieceVariationRamps ?? 4} aria-describedby="sister-ramp-hint"
              onChange={e => set({ pieceVariationRamps: e.target.value === '2' ? 2 : 4 })}>
              <option value="2">2 (compacto)</option>
              <option value="4">4 (base, quente, fria e apagada)</option>
            </select><ChevronDown size={12} /></span></label>
            <p id="sister-ramp-hint" className="brush-hint span-full">Com variação ativa, o PNG pode ter até 2× ou 4× mais cores.</p>
          </>}
          {hasSplitProfile && <label className="field-stack span-full"><span>Sub-rampas</span><span className="select-wrap"><select aria-label="Modo de sub-rampas" value={recipe.splitMode ?? 'legacy'}
            onChange={e => set({ splitMode: e.target.value as SplitMode })}>
            <option value="legacy">Limiar legado</option>
            <option value="kmeans2">Adaptativo (k-means 2)</option>
            <option value="single">Rampa única</option>
          </select><ChevronDown size={12} /></span></label>}
          <div className="span-full"><RangeField name="Agrupamento de valores" value={recipe.valueGrouping ?? 0} onChange={valueGrouping => set({ valueGrouping })}
            hint="Puxa a massa de cada sub-rampa para 2–3 tons médios dominantes e reserva os extremos para acentos reais (quinas, sombras, rejunte)." /></div>
          <label className="range-field span-full" title="Faixa tonal mínima antes da normalização (0 = legado; 0.11 evita ampliar ruído em superfícies quase lisas).">
            <span className="field-heading"><span>Limite de contraste</span><output>{minSpanValue.toFixed(2)}</output></span>
            <input type="range" min="0" max="30" value={Math.round(minSpanValue * 100)} aria-label="Limite de contraste"
              onChange={e => set({ minSpan: Number(e.target.value) / 100 })} style={{ '--fill': `${(minSpanValue / 0.3) * 100}%` } as CSSProperties} />
          </label>
          <label className="check-field" title="Ao mudar a quantidade de cores (8–16), mede distância e interpola degraus em OKLab com clamp seguro em sRGB gamut.">
            <input type="checkbox" checked={recipe.oklabPaletteResize === true} onChange={e => set({ oklabPaletteResize: e.target.checked })} /><span>Redimensionar paleta em OKLab</span></label>
        </div>
        <RecipeInput key={material.id} material={material} onApply={next => { clearStyle(); onChange(next); notify('Receita aplicada ao material.') }} />
      </details>
      <PaletteField material={material} recipe={recipe} displayPalette={displayPalette} onChange={set} />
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
