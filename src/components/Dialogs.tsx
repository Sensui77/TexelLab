import { useRef, useState } from 'react'
import { Check, ChevronDown, Download, FileImage, FileJson, FolderArchive, Grid3X3, ImagePlus, LoaderCircle, Palette, Upload, X } from 'lucide-react'
import { Modal } from './Modal'
import type { Material, Recipe } from '../types'
import { ENGINE_VERSION } from '../lib/engine'
import { exportMaterial, prepareUpload } from '../lib/files'
import { downloadReport } from '../lib/downloads'

export function ExportDialog({ material, recipe, result, colors, onClose, notify }: {
  material: Material; recipe: Recipe; result: string; colors: number; onClose: () => void; notify: (s: string) => void
}) {
  const [kind, setKind] = useState('png'), [working, setWorking] = useState(false), [error, setError] = useState('')
  const formats = [
    { id: 'png', title: 'Textura final', note: 'PNG no tamanho real, sem interpolação.', icon: FileImage, ext: 'PNG' },
    { id: 'zip', title: 'Pacote completo', note: 'Textura, preview 4×, mosaico, paleta e receita.', icon: FolderArchive, ext: 'ZIP' },
    { id: 'gpl', title: 'Paleta de cores', note: 'Pronta para importar no Aseprite ou Krita.', icon: Palette, ext: 'GPL' },
    { id: 'mosaic', title: 'Mosaico 3 × 3', note: 'Nove cópias para inspecionar a repetição.', icon: Grid3X3, ext: 'PNG' },
  ]
  async function download() {
    setWorking(true); setError('')
    try { await exportMaterial(kind, material, recipe, result); notify('Arquivo exportado com sucesso.'); onClose() }
    catch { setError('Não foi possível exportar. Tente novamente.'); setWorking(false) }
  }
  return <Modal title="Exportar textura" eyebrow="OUTPUT / EXPORTAÇÃO" onClose={onClose}>
    <div className="export-summary"><img src={result} alt="Resultado a exportar" className="pixelated" /><div><strong>{material.name}</strong>
      <p>{recipe.size} × {recipe.size} px <span>/</span> {colors} de {recipe.palette.length} cores{recipe.zoom > 1 && <> <span>/</span> recorte {recipe.zoom}×</>}</p></div></div>
    <div className="format-list" role="radiogroup" aria-label="Formato de exportação">{formats.map(({ id, title, note, icon: Icon, ext }) => <label key={id} className={`format-option ${kind === id ? 'chosen' : ''}`}>
      <input type="radio" name="format" value={id} checked={kind === id} onChange={() => setKind(id)} /><Icon size={19} /><span><strong>{title}</strong><small>{note}</small></span><span className="format-ext">{ext}</span></label>)}</div>
    {error && <p className="error-message" role="alert">{error}</p>}
    <div className="modal-actions"><button className="button button-secondary" onClick={onClose}>Cancelar</button><button className="button button-primary" onClick={download} disabled={working}>
      {working ? <LoaderCircle size={16} className="spin" /> : <Download size={16} />}Baixar {formats.find(f => f.id === kind)?.ext}</button></div>
  </Modal>
}

export function ImportDialog({ presets, onImport, onClose }: { presets: Material[]; onImport: (m: Material) => void; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [photo, setPhoto] = useState(''), [name, setName] = useState(''), [preset, setPreset] = useState('brick')
  const [drag, setDrag] = useState(false), [error, setError] = useState(''), [working, setWorking] = useState(false)
  const [delight, setDelight] = useState(true), [seamless, setSeamless] = useState(true)
  async function read(file?: File) {
    if (!file) return
    setWorking(true); setError('')
    try { setPhoto(await prepareUpload(file)); setName(file.name.replace(/\.[^.]+$/, '').slice(0, 50)) }
    catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível ler a imagem.') }
    finally { setWorking(false) }
  }
  function submit() {
    // The profile brings its palette and its tuning (dead zone, grain, joints). Framing starts neutral:
    // the whole photo at 256 px, and the crop can be changed in the lab.
    const source = presets.find(p => p.id === preset)!
    onImport({ ...source, custom: true, id: `local-${Date.now()}`, name: name.trim() || 'Minha textura', original: photo,
      result: '', heightMap: null, size: 256, zoom: 1, cropX: 0.5, cropY: 0.5, delight: delight ? 55 : 0, seamless,
      source: { source: 'Arquivo local', name: name.trim(), url: '', authors: ['Arquivo do usuário'], license: 'Definida pelo usuário' } })
  }
  return <Modal title="Importar textura" eyebrow="INPUT / NOVO MATERIAL" onClose={onClose}>
    <p className="modal-description">Sua imagem será processada neste dispositivo. Nenhum arquivo é enviado a um servidor.</p>
    <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="Arquivo da textura" onChange={e => read(e.target.files?.[0])} />
    {photo ? <div className="upload-ready"><img src={photo} alt="Prévia do recorte quadrado" /><div><strong>Imagem preparada</strong><span>Recorte quadrado central</span></div><button className="icon-button" aria-label="Remover imagem" onClick={() => { setPhoto(''); if (input.current) input.current.value = '' }}><X size={16} /></button></div> :
      <button className={`drop-zone ${drag ? 'dragging' : ''}`} onClick={() => input.current?.click()} onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
        onDrop={e => { e.preventDefault(); setDrag(false); read(e.dataTransfer.files[0]) }}>
        {working ? <LoaderCircle className="spin" size={27} /> : <ImagePlus size={28} />}<strong>{working ? 'Preparando imagem…' : 'Escolha ou arraste uma imagem'}</strong><span>PNG, JPG ou WebP · até 16 MB</span></button>}
    {photo && <label className="form-field">Nome do material<input type="text" value={name} maxLength={50} onChange={e => setName(e.target.value)} /></label>}
    <label className="form-field">Perfil de material<span className="select-wrap"><select value={preset} onChange={e => setPreset(e.target.value)}>{presets.map(p => <option key={p.id} value={p.id}>{p.category} · {p.name}</option>)}</select><ChevronDown size={14} /></span></label>
    <label className="checkbox-row"><input type="checkbox" checked={delight} onChange={e => setDelight(e.target.checked)} /><span>Compensar iluminação da fotografia</span></label>
    <label className="checkbox-row"><input type="checkbox" checked={seamless} onChange={e => setSeamless(e.target.checked)} /><span>Aproximar bordas para repetição</span></label>
    <p className="form-hint">Sem mapa de altura, o motor usa os tons da foto para estimar o volume. Ajuste a pintura no laboratório e confira as emendas no mosaico.</p>
    {error && <p className="error-message" role="alert">{error}</p>}
    <div className="modal-actions"><button className="button button-secondary" onClick={onClose}>Cancelar</button><button className="button button-primary" disabled={!photo || working} onClick={submit}><Upload size={15} />Abrir no laboratório</button></div>
  </Modal>
}

export function ReportDialog({ materials, onClose }: { materials: Material[]; onClose: () => void }) {
  return <Modal title="Relatório de testes" eyebrow={`VALIDAÇÃO / PIPELINE ${ENGINE_VERSION}`} onClose={onClose}>
    <p className="modal-description">As seis texturas usam apenas as cores da rampa e se repetem pixel a pixel em outra execução. As 18 receitas de referência das versões 2.0, 2.1 e 2.2 mantêm os mesmos pixels e PNGs.</p>
    <div className="report-table">{materials.map(m => <div key={m.id}><Check size={15} /><span>{m.name}</span><small>{m.size}²{m.zoom && m.zoom > 1 ? ` · recorte ${m.zoom}×` : ''} · {m.usedColors} cores</small></div>)}</div>
    <p className="form-hint">Verificamos cada pixel das nove cópias do mosaico e a continuidade periódica das bordas (ou igualdade exata quando Costurar bordas está ativo). Em fotos importadas, inspecione também o alinhamento do desenho.</p>
    <a className="button button-primary full-button" href="#relatorio" onClick={e => { e.preventDefault(); downloadReport() }}><FileJson size={16} />Baixar relatório JSON</a>
  </Modal>
}
