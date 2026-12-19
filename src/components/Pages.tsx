import { useState, type MouseEvent } from 'react'
import { ArrowDownToLine, ArrowUpRight, Check, ChevronDown, Code2, Download, FileCheck2, FolderOpen, Image as ImageIcon, Layers3, LoaderCircle, Search, SlidersHorizontal } from 'lucide-react'
import type { Material } from '../types'
import { downloadCollection, downloadPipeline } from '../lib/downloads'
import { MaterialCard } from './Workbench'

export function LibraryPage({ materials, onSelect, onImport, notify }: {
  materials: Material[]; onSelect: (m: Material) => void; onImport: () => void; notify: (s: string) => void
}) {
  const [search, setSearch] = useState(''), [category, setCategory] = useState('all'), [original, setOriginal] = useState(false)
  const [packing, setPacking] = useState(false)
  const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const filtered = materials.filter(m => (category === 'all' || (category === 'local' ? m.custom : m.category === category)) && normalize(m.name + ' ' + m.category).includes(normalize(search)))
  async function collection(e: MouseEvent) {
    e.preventDefault()
    if (packing) return
    setPacking(true)
    try { await downloadCollection(materials.filter(m => !m.custom)) }
    catch { notify('Não foi possível montar a coleção. Tente novamente.') }
    finally { setPacking(false) }
  }
  return <div className="page-content">
    <div className="page-intro"><div><div className="eyebrow"><span className="eyebrow-dashes">//</span>ACERVO DE TEXTURAS</div><h1>Biblioteca de materiais<span className="title-period">.</span></h1>
      <p>Explore a coleção testada e abra um material na bancada de criação.</p></div>
      <a className="button button-secondary" href="#biblioteca" onClick={collection} aria-busy={packing}>{packing ? <LoaderCircle size={16} className="spin" /> : <Download size={16} />}Baixar coleção CC0</a></div>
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
  ['Preparação do albedo', 'A fotografia é recortada em um quadrado e amostrada em 2× a resolução final. O recorte usa o lado inteiro (1×), a metade (2×) ou um quarto (4×): em padrões densos, como um azulejo 8 × 8 ou uma parede com muitas fiadas, reduzir só um bloco de 2 × 2 peças para 64 ou 128 px dá a leitura graúda de pixel art. O Delight é um passa-alta suave de raio grande: até 55% só a intensidade cresce; acima disso o raio encurta para alcançar um tijolo mais escuro ou uma mancha isolada que carimbaria o mosaico.', 'Recorte 1× 2× 4× / Delight contínuo'],
  ['Zona morta', 'Antes do filtro, uma grade bilateral periódica estima a cor dominante de cada região sem misturar um descascado com a parede ao redor. Onde a diferença de cor e de altura fica abaixo do limiar, o pixel colapsa nessa cor; uma mudança real mantém seu valor. Depois, o eixo de tons é ajustado para que cada superfície achatada caia no centro de um tom, e não na fronteira entre dois. É o que elimina o aspecto de camuflagem em reboco, concreto e chapa.', 'Grade bilateral / limiar em OKLab e altura'],
  ['Simplificação das formas', 'O filtro de Kuwahara compara a variância de quatro regiões nos três canais de OKLab e a distância à cor central. Com Veios acima de zero, as janelas se alongam. Auto detecta um eixo para toda a imagem; as setas fixam X ou Y. Local calcula a tangente de cada borda e gira a pincelada para acompanhar curvas e diagonais. Onde não há direção clara, a janela fica mais quadrada.', 'OKLab / Kuwahara direcional e local'],
  ['Rampas por material', 'Os percentis 2,5 e 97,5 limitam valores extremos sem forçar um histograma uniforme. Ajuste a quantidade de cores e clique em cada tom para editá-lo. Pedra e musgo, assim como metal e ferrugem, recebem sub-rampas distintas. Ao inserir uma cor, o motor subdivide o maior intervalo sem misturar os dois materiais.', 'Percentis robustos / 8 a 16 cores'],
  ['Relevo seletivo e oclusão', 'Relevo ilumina as quinas voltadas ao canto superior esquerdo. A oclusão ambiental compara a altura suavizada à vizinhança de raio médio e escurece o interior das cavidades. A sombra é difusa e independente do traço de rejunte. Sem mapa de altura, a luminosidade fornece uma aproximação mais suave.', 'Altura ou luminosidade / oclusão ambiental'],
  ['Rejunte e bordas', 'Logo antes da quantização, um vale de até dois pixels de largura vira uma linha contínua de um pixel, em tom inteiro e fora da trama; os pixels vizinhos voltam para a cor da peça. Em seguida, um pixel preso no meio de uma rampa íngreme é encaixado no lado mais próximo. Somem os tons intermediários entre o tijolo ou o ladrilho e o rejunte. Marcas curtas, como a ponta de um triângulo, não são tratadas como rejunte.', 'Linha de 1 px / encaixe de borda'],
  ['Volume por bloco', 'O motor separa as peças pelos vãos da superfície (ou por bordas de degrau em mapas de altura quase planos, como azulejos) e detecta polaridade invertida quando a argamassa forma uma teia mais alta que as peças. A distância geodésica define o chanfro: cada bloco ganha luz no alto à esquerda, luz rebatida sutil na borda inferior e uma variação determinística de tom (±7%), inclusive ao atravessar a emenda do mosaico.', 'Regiões conectadas / variação e rebote por peça'],
  ['Pinceladas', 'Um mapa periódico de detalhe combina bordas em OKLab/altura e curvatura das tangentes: as pinceladas largas repousam nas áreas calmas, enquanto os acentos finos concentram-se perto de quinas e curvas. Cada gesto segue a tangente com inércia, respeita largura mínima de ponta e só aplica marcas com pelo menos 3 pixels para evitar migalhas. Funciona perfeitamente com Dithering baixo ou zero.', 'Coarse-to-fine / mapa de detalhe / semente fixa'],
  ['Traço vivo', 'O motor amostra as bordas com um leve domain warp periódico antes das pinceladas e reforça encontros de 2–3 blocos a partir dos rótulos das peças. A tinta pesa no lado em sombra com pequenos reflexos quebrados no lado iluminado; pontos isolados 1×1 são descartados, os contornos fortes são travados em tom inteiro e degraus 2×2 em L são afinados para manter diagonais fluidas de 1 px.', 'Domain warp / afinamento de L-corners / traço travado'],
  ['Trama e carvão', 'A limpeza pré-dither remove ilhas de 1 px na mesma sub-rampa sem apagar os pontos 1/16 e 2/16 do Bayer 4×4, seguida de anti-aliasing seletivo de canto com a própria paleta em degraus longos (como no azulejo). Com pintura e Brush Carvão ativos, a transição agrupa-se em pequenos clusters pintados de 2×1 e 3×1 px ao longo da tangente local, eliminando ruído arenoso.', 'Sel-out de canto / Bayer 4×4 / clusters pintados'],
  ['Exportação e acabamento', 'Exporte o PNG no tamanho real, o preview nearest 4×, o mosaico 3×3, a rampa GPL e a receita JSON. No Aseprite ou Krita, use uma camada separada para conectar formas, quebrar a repetição e escolher os contornos importantes. O processamento é uma base para ilustração, não um substituto para a direção de arte.', 'PNG + GPL + JSON / retoque opcional'],
]

export function PipelinePage({ materials, onReport }: { materials: Material[]; onReport: () => void }) {
  const [index, setIndex] = useState(0), [open, setOpen] = useState<number | null>(7)
  const m = materials[index]
  const observations: Record<string, string> = {
    brick: 'Observe como a luz recomeça no alto de cada tijolo. Desative a pintura orgânica no laboratório para comparar as mesmas quinas com o resultado da 2.2.',
    stone: 'O motor reconhece a altura invertida deste mapa. A luz modela cada pedra sem misturar seus oito tons aos oito do musgo.',
    wood: 'A orientação automática alonga as pinceladas no sentido das tábuas. O rejunte marca cada fresta com uma linha de um pixel.',
    tile: 'O recorte 4× alinhado ao rejunte (0,5 × 0,5) fecha 2 × 2 flores inteiras em 128 px sem precisar borrar 6% das bordas. Com dithering mínimo e segmentação por degrau, o esmalte fica limpo e o pigmento quente é reinterpretado em azul.',
    metal: 'A cromaticidade separa a ferrugem da chapa, e a zona morta reúne cada região em áreas contínuas, sem o pontilhado de camuflagem.',
    plaster: 'A zona morta colapsa o grão na cor dominante da parede. Só os descascados e a viga mantêm seus tons, e um Delight suave evita que uma mancha carimbe o mosaico.',
  }
  const script = (e: MouseEvent) => { e.preventDefault(); downloadPipeline() }
  return <div className="page-content">
    <div className="page-intro"><div><div className="eyebrow"><span className="eyebrow-dashes">//</span>DOCUMENTAÇÃO TÉCNICA</div><h1>Pipeline de ilustração<span className="title-period">.</span></h1>
      <p>Veja como a fotografia vira uma textura pintada, do recorte à paleta final.</p></div><a className="button button-secondary" href="#pipeline" onClick={script}><Code2 size={16} />Baixar o script</a></div>
    <section className="pipeline-exhibit panel"><div className="panel-bar"><h2><Layers3 size={16} />Anatomia do material</h2>
      <span className="select-wrap"><select aria-label="Material do pipeline" value={index} onChange={e => setIndex(Number(e.target.value))}>{materials.map((v, i) => <option key={v.id} value={i}>{v.name}</option>)}</select><ChevronDown size={13} /></span></div>
      <div className="stages-strip">{[{ url: m.original, title: 'Albedo original', label: 'INPUT' }, { url: m.heightMap!, title: 'Mapa de altura', label: 'ESTRUTURA' }, { url: m.result, title: 'Textura ilustrada', label: 'OUTPUT' }].map((s, i) => <figure key={s.label}><img src={s.url} className={i === 2 ? 'pixelated' : ''} alt={`${m.name}: ${s.title}`} /><figcaption><span>0{i + 1} / {s.label}</span><strong>{s.title}</strong></figcaption></figure>)}</div>
      <p className="material-observation"><span>NOTA DO ESTUDO</span>{observations[m.profile]}</p>
    </section>
    <div className="docs-layout"><section className="steps-section"><div className="section-heading"><h2>Etapas do processo</h2><span className="count-badge">{String(steps.length).padStart(2, '0')}</span></div>
      <div className="step-list">{steps.map(([title, body, tech], i) => <div key={title} className={`step ${open === i ? 'step-open' : ''}`}><button onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i} aria-controls={`step-${i}`}><span className="step-no">{String(i + 1).padStart(2, '0')}</span><strong>{title}</strong><ChevronDown size={16} /></button>
        {open === i && <div id={`step-${i}`} className="step-copy"><p>{body}</p><span>{tech}</span></div>}</div>)}</div></section>
      <aside className="technical-notes"><div className="eyebrow"><span className="tiny-dot" />VALIDAÇÃO</div><h2>6 de 6 materiais testados</h2>
        <p>Dimensões, paleta, bordas, mosaico e determinismo verificados nos arquivos finais. As 18 receitas de referência da 2.0, 2.1 e 2.2 continuam gerando os mesmos pixels e PNGs.</p>
        <button className="text-button accent" onClick={onReport}><FileCheck2 size={14} />Ver relatório de testes<ArrowUpRight size={13} /></button>
        <div className="note-rule" /><h3>Uso no Godot</h3><p>Use Nearest e compressão Lossless. Para uma escala pixel-perfect, desative mipmaps e evite aplicar dithering duas vezes.</p>
        <h3>Teste de emenda</h3><p>Filtros periódicos preservam a repetição da origem, mas não corrigem toda fotografia. Um recorte 2× ou 4× só repete sozinho quando contém um número inteiro de peças: inspecione o mosaico antes de levar o tile ao jogo.</p>
      </aside></div>
    <div className="cli-section"><div className="section-heading"><Code2 size={18} /><h2>Executar localmente</h2></div><p>Descompacte o script, instale o Sharp com <code>npm install sharp@0.35.6</code> e execute no Node.js 20.19 ou superior.</p>
      <pre><code>{`node cli.mjs --input foto.jpg --preset ${m.id} --out resultado\nnode cli.mjs --input foto.jpg --preset ${m.id} --strokes ${m.strokes} --ink ${m.ink} --volume ${m.volume} --dither 0 --out pintura\nnode cli.mjs --input foto.jpg --preset ${m.id} --strokes 0 --ink 0 --volume 0 --out base-2.2`}</code></pre><div className="cli-bottom"><span><Check size={13} />O mesmo motor usado no laboratório</span><a href="#pipeline" onClick={script}><ArrowDownToLine size={14} />Script e documentação</a></div></div>
  </div>
}
