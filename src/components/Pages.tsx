import { useState } from 'react'
import { ArrowDownToLine, ArrowUpRight, Check, ChevronDown, Code2, Download, FileCheck2, FolderOpen, Image as ImageIcon, Layers3, Search, SlidersHorizontal } from 'lucide-react'
import type { Material } from '../types'
import { MaterialCard } from './Workbench'

export function LibraryPage({ materials, onSelect, onImport }: { materials: Material[]; onSelect: (m: Material) => void; onImport: () => void }) {
  const [search, setSearch] = useState(''), [category, setCategory] = useState('all'), [original, setOriginal] = useState(false)
  const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const filtered = materials.filter(m => (category === 'all' || (category === 'local' ? m.custom : m.category === category)) && normalize(m.name + ' ' + m.category).includes(normalize(search)))
  return <div className="page-content">
    <div className="page-intro"><div><div className="eyebrow"><span className="eyebrow-dashes">//</span>ACERVO DE TEXTURAS</div><h1>Biblioteca de materiais<span className="title-period">.</span></h1>
      <p>Explore a coleção testada e abra um material na bancada de criação.</p></div>
      <a className="button button-secondary" href="/downloads/texellab-collection.zip" download><Download size={16} />Baixar coleção CC0</a></div>
    <div className="library-toolbar"><label className="search-field"><Search size={16} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar material..." aria-label="Buscar material" /></label>
      <span className="select-wrap filter-select"><SlidersHorizontal size={14} /><select aria-label="Filtrar categoria" value={category} onChange={e => setCategory(e.target.value)}><option value="all">Todas as categorias</option>
        {Array.from(new Set(materials.map(m => m.category))).map(c => <option key={c}>{c}</option>)}<option value="local">Importadas por mim</option></select><ChevronDown size={13} /></span>
      <div className="library-view"><button className={!original ? 'active' : ''} onClick={() => setOriginal(false)} aria-pressed={!original}><Layers3 size={14} />Ilustradas</button>
        <button className={original ? 'active' : ''} onClick={() => setOriginal(true)} aria-pressed={original}><ImageIcon size={14} />Originais</button></div></div>
    <div className="library-grid">{filtered.map(m => <MaterialCard key={m.id} material={m} index={materials.indexOf(m)} original={original} large onClick={() => onSelect(m)} />)}</div>
    {filtered.length === 0 && <div className="empty-state"><FolderOpen size={30} /><h2>Nenhum material encontrado</h2><p>Experimente outra busca ou importe uma textura sua.</p><button className="button button-secondary" onClick={() => { setSearch(''); setCategory('all') }}>Limpar filtros</button><button className="text-button" onClick={onImport}>Importar textura <ArrowUpRight size={14} /></button></div>}
    <details className="source-details"><summary><span>Fontes e licenças</span><ChevronDown size={16} /></summary><p>Os cinco scans do Poly Haven e o azulejo procedural da TextureCan são CC0. Os resultados exibidos não receberam retoque manual.</p>
      <div className="sources-list">{materials.filter(m => !m.custom).map(m => <div key={m.id}><span><strong>{m.name}</strong><small>{m.source.authors.join(', ')} · CC0 1.0</small></span><a href={m.source.url} target="_blank" rel="noreferrer">{m.source.source}<ArrowUpRight size={13} /></a></div>)}</div>
    </details>
  </div>
}

const steps = [
  ['Preparação do albedo', 'A fotografia é recortada no centro e amostrada em 2× a resolução final. Em fotos importadas, a compensação de iluminação usa uma estimativa de baixa frequência com ganho limitado. Nos albedos dos seis testes, essa correção fica desativada para preservar as manchas reais.', 'Recorte central / correção opcional'],
  ['Simplificação das formas', 'Em vez de manter somente L, o filtro de Kuwahara compara a variância dos três canais de OKLab em quatro janelas. A seleção combina baixa variância com fidelidade à cor central, preservando motivos finos e limites entre cores de luminosidade semelhante. A escala da janela acompanha a resolução e o controle de simplificação.', 'OKLab / Kuwahara cromático'],
  ['Rampas por material', 'Os percentis 2,5 e 97,5 limitam valores extremos sem forçar um histograma uniforme. Pedra e musgo, assim como metal e ferrugem, recebem sub-rampas distintas. Nos tijolos, a altura ajuda a separar a face da argamassa. As rampas mudam de matiz entre sombra e luz.', 'Percentis robustos / 8 cores nos presets'],
  ['Relevo seletivo', 'O mapa de altura, quando disponível, orienta a luz do canto superior esquerdo. Só as inclinações acima de um limiar recebem bevel; uma comparação multiescala escurece concavidades. Sem altura, a luminosidade fornece uma aproximação mais suave, não uma geometria reconstruída.', 'Altura / contraste multiescala'],
  ['Limpeza e trama curta', 'Pixels isolados são substituídos pelo tom dominante da vizinhança antes do dithering. A matriz Bayer 4×4 só atua em uma faixa estreita entre dois tons adjacentes. Assim, a limpeza não destrói a trama e o centro das formas permanece chapado.', 'Vizinhança periódica / Bayer 4×4'],
  ['Exportação e acabamento', 'Exporte o PNG no tamanho real, o preview nearest 4×, o mosaico 3×3, a rampa GPL e a receita JSON. No Aseprite ou Krita, use uma camada separada para conectar formas, quebrar a repetição e escolher os contornos importantes. O processamento é uma base para ilustração, não um substituto para a direção de arte.', 'PNG + GPL + JSON / retoque opcional'],
]

export function PipelinePage({ materials, onReport }: { materials: Material[]; onReport: () => void }) {
  const [index, setIndex] = useState(0), [open, setOpen] = useState<number | null>(1)
  const m = materials[index]
  const observations: Record<string, string> = {
    brick: 'A altura separa as faces da argamassa. A luz fica nas quinas, enquanto o centro de cada tijolo ganha áreas de cor contínua.',
    stone: 'Duas sub-rampas separam pedra e musgo. Não é preciso usar todas as cores: neste estudo, sete das oito entram no PNG.',
    wood: 'A simplificação mais moderada conserva a direção das tábuas. No retoque, prolongue alguns veios e evite desenhar cada fibra.',
    tile: 'Uma janela menor e maior fidelidade à cor central preservam o motivo floral. O pigmento quente é reinterpretado em azul, em vez de desaparecer no rejunte.',
    metal: 'A cromaticidade separa a ferrugem da chapa. Cada região recebe sua própria rampa, sem transformar uma mudança de pigmento em uma quina falsa.',
    plaster: 'A janela maior agrupa a superfície do reboco, e o relevo discreto preserva as áreas descascadas sem iluminar todo o grão.',
  }
  return <div className="page-content">
    <div className="page-intro"><div><div className="eyebrow"><span className="eyebrow-dashes">//</span>DOCUMENTAÇÃO TÉCNICA</div><h1>Pipeline de ilustração<span className="title-period">.</span></h1>
      <p>Menos ruído fotográfico. Mais intenção na forma, na cor e no relevo.</p></div><a className="button button-secondary" href="/downloads/texellab-pipeline.zip" download><Code2 size={16} />Baixar o script</a></div>
    <section className="pipeline-exhibit panel"><div className="panel-bar"><h2><Layers3 size={16} />Anatomia do material</h2>
      <span className="select-wrap"><select aria-label="Material do pipeline" value={index} onChange={e => setIndex(Number(e.target.value))}>{materials.map((v, i) => <option key={v.id} value={i}>{v.name}</option>)}</select><ChevronDown size={13} /></span></div>
      <div className="stages-strip">{[{ url: m.original, title: 'Albedo original', label: 'INPUT' }, { url: m.heightMap!, title: 'Mapa de altura', label: 'ESTRUTURA' }, { url: m.result, title: 'Textura ilustrada', label: 'OUTPUT' }].map((s, i) => <figure key={s.label}><img src={s.url} className={i === 2 ? 'pixelated' : ''} alt={`${m.name}: ${s.title}`} /><figcaption><span>0{i + 1} / {s.label}</span><strong>{s.title}</strong></figcaption></figure>)}</div>
      <p className="material-observation"><span>NOTA DO ESTUDO</span>{observations[m.profile]}</p>
    </section>
    <div className="docs-layout"><section className="steps-section"><div className="section-heading"><h2>Etapas do processo</h2><span className="count-badge">06</span></div>
      <div className="step-list">{steps.map(([title, body, tech], i) => <div key={title} className={`step ${open === i ? 'step-open' : ''}`}><button onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i} aria-controls={`step-${i}`}><span className="step-no">0{i + 1}</span><strong>{title}</strong><ChevronDown size={16} /></button>
        {open === i && <div id={`step-${i}`} className="step-copy"><p>{body}</p><span>{tech}</span></div>}</div>)}</div></section>
      <aside className="technical-notes"><div className="eyebrow"><span className="tiny-dot" />VALIDAÇÃO</div><h2>6 de 6 materiais testados</h2>
        <p>Dimensões, paleta, repetição do mosaico e determinismo verificados nos arquivos finais.</p>
        <button className="text-button accent" onClick={onReport}><FileCheck2 size={14} />Ver relatório de testes<ArrowUpRight size={13} /></button>
        <div className="note-rule" /><h3>Uso no Godot</h3><p>Use Nearest e compressão Lossless. Para uma escala pixel-perfect, desative mipmaps e evite aplicar dithering duas vezes.</p>
        <h3>Teste de emenda</h3><p>Filtros periódicos preservam a repetição da origem, mas não corrigem toda fotografia. Inspecione o mosaico antes de levar o tile ao jogo.</p>
      </aside></div>
    <div className="cli-section"><div className="section-heading"><Code2 size={18} /><h2>Executar localmente</h2></div><p>Descompacte o script, instale o Sharp com <code>npm install sharp</code> e execute no Node.js 20.19 ou superior.</p>
      <pre><code>node cli.mjs --input foto.jpg --preset {m.profile} --size 256 --out resultado</code></pre><div className="cli-bottom"><span><Check size={13} />O mesmo motor usado no laboratório</span><a href="/downloads/texellab-pipeline.zip" download><ArrowDownToLine size={14} />Script e documentação</a></div></div>
  </div>
}