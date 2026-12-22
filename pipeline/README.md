# TexelLab 2.6

Pipeline reprodutível de ilustração de materiais. Requer Node.js 20.19+ e Sharp.

## Executar

Descompacte o ZIP e execute `npm install sharp@0.35.6`. Use `node cli.mjs --help` para ver todas as opções.

```sh
node cli.mjs --input tijolo.jpg --height altura.jpg --preset brick --strokes 90 --ink 72 --volume 78 --out resultado
node cli.mjs --input tijolo.jpg --height altura.jpg --preset brick --strokes 0 --ink 0 --volume 0 --out base-2.2
node cli.mjs --input pedra.jpg --preset stone --size 256 --colors 16 --dither 0 --strokes 85 --volume 90 --out pedra
node cli.mjs --input azulejo.jpg --preset tile --zoom 4 --size 128 --calm 50 --grout 70 --out azulejo
node cli.mjs --input reboco.jpg --preset plaster --calm 60 --delight 40 --out parede
node cli.mjs --input tabuas.jpg --preset wood --grain 85 --grain-axis y --seamless --out madeira
node cli.mjs --input tijolo.jpg --height altura.jpg --preset brick --style warcraft3 --piece-variation-ramps 2 --out pintado
node cli.mjs --input original.jpg --height height.jpg --recipe recipe.json --out reproducao
```

O mapa de altura é opcional e deve estar alinhado ao albedo. Sem ele, o relevo usa uma estimativa conservadora de estrutura tonal, não uma reconstrução 3D. Use o mesmo albedo de 1K e o mapa de altura indicados em `source.json` para reproduzir os seis exemplos.

## Parâmetros

| Receita | CLI | Faixa | Efeito |
| --- | --- | --- | --- |
| `size` | `--size` | 64, 128, 256, 512 | Lado do tile. A origem é lida em 2× esse tamanho. |
| `zoom`, `cropX`, `cropY` | `--zoom`, `--crop-x`, `--crop-y` | 1, 2, 4 e 0..1 | Bloco da origem que vira o tile: o lado inteiro, a metade ou um quarto. 0.5 centraliza. |
| `delight` | `--delight [n]` | 0..100 | Uniformização macro do brilho. Sem valor, 55 (o `true` da 2.0). Um valor explícito deve ser um número finito na faixa. |
| `delightUniform` | `--delight-uniform` | sim/não | Quando ativo, escala `L`, `a` e `b` proporcionalmente em OKLab no Delight para preservar a saturação relativa (`C/L`). |
| `paletteMode` | `--palette-mode` | profile/extract | `"profile"` (padrão) usa a paleta fixa; `"extract"` gera a rampa (ou sub-rampas) a partir do croma real da foto por faixa tonal em OKLab. |
| `hueShift` | `--hue-shift` | 0..100 | Controla o hue shift sutil em `"extract"` (padrão 50; 0 = croma literal), atenuando rotação e ganho em cinzas quase neutros. |
| `splitMode` | `--split-mode` | legacy/single/kmeans2 | Em `stone`/`metal`: `"legacy"` usa limiares fixos; `"single"` usa rampa única; `"kmeans2"` separa 2 centros determinísticos em `(a, b)` OKLab com recuo automático para rampa única se separação `< 0.02` ou grupo menor `< 2.5%`. |
| `minSpan` | `--min-span` | 0..1 | Faixa mínima antes de normalizar `P97.5 - P2.5` (ex.: `0.11`; `0` = legado). |
| `brickToneMode` | `--brick-tone-mode` | legacy/balanced | Em `brick` com altura não plana, `"balanced"` equilibra o tom simplificado da foto com a estrutura do mapa de altura, evitando esmagar faces rasas para tons próximos de zero. |
| `oklabPaletteResize` | `--oklab-palette-resize` | sim/não | Quando ativo, redimensiona a rampa (8..16) interpolando e medindo distâncias em OKLab com clamp seguro em sRGB gamut. Ausente ou `false` mantém sRGB legado. |
| `smoothNoise` | `--smooth-noise` | sim/não | Aplica o polinômio quintic de Perlin (`6t⁵ − 15t⁴ + 10t³`) no ruído periódico de pressão, deriva, deformação e carvão. |
| `linearDownsample` | `--linear-downsample` | sim/não | Reduz cor e altura por média de área em luz linear, convertendo de volta a sRGB para o motor. Ausente ou `false` mantém a redução legada. |
| `calm` | `--calm` | 0..100 | Zona morta: limiar de 0 a 0,10 em OKLab abaixo do qual a superfície é achatada. |
| `simplify` | `--simplify` | 0..100 | Raio do Kuwahara. |
| `kuwaharaMode` | `--kuwahara-mode` | legacy/soft4 | `"legacy"` (padrão) escolhe o melhor quadrante. `"soft4"` combina as quatro médias para suavizar empates. |
| `brushMode` | `--brush-mode` | legacy/residual | `"residual"` (com `strokes > 0`): base lavada por sub-rampa + pinceladas larga/média/fina guiadas pelo erro residual. Padrão `"legacy"`. |
| `valueGrouping` | `--value-grouping` | 0..100 | Agrupa a massa de cada sub-rampa em 2–3 tons médios e reserva os extremos para acentos. Padrão 0. |
| `palette` (variante) | `--palette-variant` | default/painted | `painted` copia a rampa pintada alternativa do perfil para `palette`, com `paletteMode: "profile"` e `splitAt` 8 (stone) / 6 (metal). `default` mantém a rampa atual. |
| `grain`, `grainAxis` | `--grain`, `--grain-axis` | 0..100, auto/x/y/local | Janela até 5× mais longa na fibra. Local acompanha a tangente de cada borda. |
| `relief` | `--relief` | 0..100 | Luz nas quinas do mapa de altura. |
| `ao` | `--ao` | 0..100 | Sombra macia nas concavidades, independente de relevo e rejunte. |
| `edgeWear` | `--edge-wear` | 0..100 | Realce suave de quinas convexas, reforçado no lado iluminado. Padrão 0. Só atua com altura real não plana; não altera linhas sólidas nem cruza sub-rampas. |
| `grout` | `--grout` | 0..100 | Linha de rejunte e encaixe de borda. |
| `strokes` | `--strokes` | 0..100 | Pinceladas curvas em duas escalas. Deposita pigmento inclusive com dithering em zero. |
| `ink` | `--ink` | 0..100 | Traço vivo: tinta de pressão e largura variáveis, com luz interrompida na quina. |
| `volume` | `--volume` | 0..100 | Volume por bloco: inclinação de luz e chanfro calculados dentro de cada peça. |
| `dither` | `--dither` | 0..100 | Largura da transição tramada entre tons vizinhos. Em zero, desliga também o carvão. |
| `brush` | `--brush` | 0..100 | Mistura do limiar Bayer (0) com a máscara de cerdas secas (100). |
| `palette` | `--colors` ou `--palette` | 8..16 | Redimensiona a rampa ou recebe as cores `#rrggbb` em ordem, separadas por vírgula e entre aspas. |
| `pieceVariation` | `--piece-variation` | 0..100 | Varia o croma das peças em `brick`, `stone` e `wood`. Padrão 0. Usa a segmentação do volume mesmo se o controle de volume estiver zerado. |
| `pieceVariationRamps` | `--piece-variation-ramps` | 2/4 | `2`: base + quente. `4` (padrão): base, quente, fria e apagada. Com variação ativa, PNG e GPL podem usar até 2× ou 4× as cores da rampa base. |
| `splitAt` | automático | 0 ou índice | Início da segunda sub-rampa, contando do zero. Ao editar pedra ou metal, o Inspector e o CLI gravam o índice para aproveitar também a última cor de uma paleta ímpar. Ausente ou zero mantém as duas metades truncadas da 2.1. |
| `seamless` | `--seamless` / `--no-seamless` | sim/não | Aproxima as bordas opostas em uma faixa de 6% e, no modo legado, iguala os pixels extremos. Desligado nos seis estudos porque as entradas 1K CC0 (e o recorte 4× centralizado do azulejo) já repetem perfeitamente sem borrar as bordas. |

Para reproduzir uma receita, use `--recipe` e os arquivos de origem correspondentes. Os parâmetros explícitos da linha de comando têm prioridade. Em `paintingMode: "auto"` (o padrão), `strokes`, `ink` e `volume` todos ausentes ou em zero não executam os passes de pintura. Para a 2.0, 2.1 e 2.2, use o JSON da época: campos ausentes não herdam valores do preset atual. `grainAxis: "local"` só atua se `grain` for positivo.

### Atalhos de estilo

`--style quake|bof3|warcraft3|guache` aplica somente os ajustes abaixo, sobre o preset ou `--recipe`. Flags individuais substituem os valores do atalho. Só `guache` troca a paleta; os outros três mantêm o `paletteMode` atual intacto. O JSON exportado guarda os ajustes finais sem depender de `--style` para reprodução.

| Estilo | Ajustes |
| --- | --- |
| `quake` | `ink: 48`, `dither: 14`, Kuwahara `soft4`, polaridade `auto`, luz unificada, `edgeWear: 15`, `pieceVariation: 0`. Em `extract`, `hueShift: 25`. |
| `bof3` | `ink: 32`, `dither: 0`, Kuwahara `legacy`, `edgeWear: 0`, `pieceVariation: 0`. Ideal para traços finos e azulejos de 128 px. |
| `warcraft3` | `ink: 42`, `dither: 8`, Kuwahara `soft4`, polaridade `auto`, luz unificada, `flatBrickFallback`, costura em modo `periodic`, tom de tijolo `balanced` e `smoothNoise`. `edgeWear: 45`, `pieceVariation: 40` (25 em madeira), 4 rampas irmãs e `hueShift: 65` em `extract`. Não liga a costura se `seamless` estiver desligado. |
| `guache` | `ink`/`dither` por perfil: brick 48/9, stone 46/12, wood 42/8, metal 37/8, tile 32/0, plaster 36/4 e 44/8 nos demais. Kuwahara `soft4`, `brushMode: "residual"`, `valueGrouping: 50`, polaridade `auto`, luz unificada, `flatBrickFallback`, costura em modo `periodic`, `smoothNoise`, `edgeWear: 20` e `pieceVariation: 0`. **Troca a paleta** pela pintada do perfil, com o `splitAt` correspondente. Em `extract`, a paleta não muda; `--palette-variant default` também preserva a rampa anterior. `brickToneMode` não é alterado. |

### Opções no JSON

Acrescente estes campos a uma receita existente e abra o arquivo na interface ou com `--recipe`. Se omitidos, os resultados da 2.6 não mudam. `heightPolarity`, `seamlessMode` e `linearDownsample` também têm controles em **Ajustes avançados**; a opção **Legado** da polaridade remove o campo da receita.

| Campo | Padrão | Efeito |
| --- | --- | --- |
| `heightPolarity` | Ausente (legado) | Em `"auto"`, detecta uma teia elevada ou, na pedra, anticorrelação com a luminância em mapas não planos. `"normal"` não inverte; `"inverted"` aplica `h = 1 - h`. Ao definir o campo, o guia de pintura, o relevo, a oclusão, a segmentação dos blocos e a sombra usam a mesma orientação, sem nova inversão. Sem mapa, a estimativa tonal não muda. |
| `unifiedLight` | `false` | Em `true`, usa o eixo `(0.56, 0.83)` no relevo e no volume por bloco. O *ray-march* caminha em direção à luz `(-0.56, -0.83)` e a rebatida ilumina a borda oposta. |
| `flatBrickFallback` | `false` | Em `true`, só `brick` descarta o mapa se `P96.5 - P3.5 < 0.04` na amostra de altura reduzida. Todos os passes usam a rota sem mapa, inclusive a zona morta. Um mapa raso em `tile` continua válido. |
| `seamlessMode` | `"legacy"` | Com `seamless: true`, `"periodic"` mantém a aproximação de bordas, mas dispensa a cópia final da linha e coluna iniciais. |
| `paintingMode` | `"auto"` | `"on"` mantém a preparação e a limpeza de pintura mesmo quando `strokes`, `ink` e `volume` são zero. Só os passes com valor positivo atuam. `"off"` ignora os três valores. `"auto"` infere o modo como na 2.6. |
| `paletteMode` | `"profile"` | `"extract"` gera a rampa (ou sub-rampas quando houver split) usando o croma médio real da foto por faixa tonal em OKLab, preservando a família de matiz. |
| `hueShift` | `50` (em `"extract"`) | `0..100` controla o hue shift sutil (sombra mais fria em direção ao índigo, luz mais quente em direção ao dourado), atenuado em cinzas quase neutros. `0` = croma literal. |
| `delightUniform` | `false` | Em `true`, escala `L`, `a` e `b` proporcionalmente em OKLab no Delight, preservando a saturação relativa (`C/L`). |
| `splitMode` | `"legacy"` | Em `stone` e `metal`, `"single"` usa rampa única com toda a paleta; `"kmeans2"` agrupa em 2 centros determinísticos em `(a, b)` OKLab e normaliza cada grupo sem `value * 2.7 + 0.15`, recuando para rampa única se separação `< 0.02` ou grupo menor `< 2.5%`. |
| `minSpan` | `0` | Quando `> 0` (ex.: `0.11`), se `P97.5 - P2.5 < minSpan`, expande a faixa para `minSpan` centrada no ponto médio antes de normalizar. |
| `brickToneMode` | `"legacy"` | Em `"balanced"`, quando `profile === "brick"` e o mapa de altura não é plano (`hspan >= 0.04`), combina a foto simplificada com o relevo local para preservar faces rasas e manter o rejunte legível. `flatBrickFallback` continua ativo para mapas planos. |
| `oklabPaletteResize` | `false` | Em `true`, insere/remove degraus da paleta em OKLab (distância euclidiana e média linear em `L, a, b`) com clamp radial de croma seguro em sRGB gamut. |
| `smoothNoise` | `false` | Em `true`, usa interpolação quintic de Perlin no ruído de valor periódico mantendo a mesma semente, periodicidade e determinismo, sem alterar a detecção de direção por tensor de estrutura. |
| `edgeWear` | `0` | Usa o lado convexo da curvatura da oclusão, depois de resolver `heightPolarity` e `flatBrickFallback`. O ganho segue a direção do relevo (`unifiedLight`) e não altera o rejunte nem os pixels corrigidos pela limpeza. |
| `pieceVariation` | `0` | Aplica deslocamentos suaves em `(a, b)` de OKLab à rampa fixa ou extraída, com `L` constante antes da conversão para sRGB. É mais discreto em `wood` e não depende de croma inicial para distinguir pedra cinza. Ignorado em `metal`, `plaster` e `tile`. |
| `pieceVariationRamps` | `4` | A rampa por peça usa o mesmo hash geométrico desembrulhado do volume; não depende da posição do bloco no tile. A receita guarda só a paleta base, e a GPL inclui as rampas geradas para a edição. |
| `kuwaharaMode` | `"legacy"` | Sem novas amostras, `"soft4"` calcula a média com peso `1 / (0.0004 + max(0, custo))²` para cada janela. Usa exatamente o mesmo custo e a mesma orientação do modo legado, inclusive em veios locais. |
| `brushMode` | `"legacy"` | `"residual"` substitui só as pinceladas (`paintStrokes`): (a) base lavada `C` por difusão periódica do alvo contínuo `T` com guia de faixa mascarado, sem cruzar `groups` nem `joints === 2`; (b) marcas determinísticas larga → média → fina ao longo do fluxo (mais alongadas na fibra em `wood`); a média só toca pixels com `|T − C| · (0.72 + 0.28 · accent) >= 0.55` e a fina com `>= 0.76` (`accent` = 1 fora de blocos); (c) cada pixel só aceita a marca se `|T − nova| < |T − atual|` (logo também `< |T − C|`), com clamp em `[0, tops[group]]`. `overpaintBoundaries`, `castShadows` e `drawInk` seguem logo depois. |
| `valueGrouping` | `0` | Depois da pintura e antes da quantização/dither, por sub-rampa: mediana e quartis ponderados definem um núcleo de 2–3 degraus centrais; as caudas são comprimidas com ganho `1 − 0.72·v` e o núcleo recebe atração parcial `0.3·v` ao degrau mais próximo. Proteção (0..1) para `joints`, degraus fortes do tom sem pintura, AO forte, sombra projetada, desgaste de aresta, recessos do mapa e modos secundários com ≥ 10% da massa. O guia de `shadeBlocks`/`drawInk` não muda. |

## Etapas

1. **Preparação.** Recorte quadrado (1×, 2× ou 4×), amostragem em 2× e tratamento periódico das vizinhanças. Em padrões densos, como um azulejo 8 × 8 ou uma parede com muitas fiadas, reduzir só um bloco de 2 × 2 peças para 64 ou 128 px dá a leitura graúda de pixel art. O Delight divide a luminosidade por sua versão de baixa frequência com ganho limitado: até 55 só o expoente cresce, acima disso o raio cai de 1/12 para 1/24 do lado e alcança um tijolo ou uma mancha isolada.
2. **Zona morta.** Uma grade bilateral periódica (x, y, luminosidade) estima a cor dominante de cada região sem misturar um descascado com a parede ao redor. A distância entre o pixel suavizado e essa cor, em OKLab e na altura, decide: abaixo do limiar o pixel colapsa nela, acima do dobro mantém seu valor. A faixa de tons passa a ser calibrada antes do achatamento, para a cor dominante manter seu lugar na rampa, e o eixo de tons é ajustado para que cada moda populosa caia no centro de um tom. Dentro de uma área calma o relevo é atenuado.
3. **Formas.** O Kuwahara compara quatro regiões em OKLab. A variância é ponderada pela distância à cor central para não substituir uma forma fina pelo fundo ao redor. Auto detecta um eixo global, X e Y o fixam. Em Local, o autovetor de menor variação do tensor de estrutura dos três canais orienta cada janela. As quatro regiões giram com a tangente e alongam-se mais onde a direção é coerente. No azulejo, uma janela menor e maior fidelidade ao centro preservam o desenho impresso.
4. **Cor.** Os percentis 2,5 e 97,5 calibram a faixa útil, sem impor uma quantidade igual de pixels por tom. O editor aceita de 8 a 16 cores. Pedra/musgo e metal/ferrugem usam duas sub-rampas, com a cor extra na segunda se a quantidade for ímpar. Ao aumentar a rampa, o editor insere um tom no maior intervalo; ao reduzi-la, retira um tom interno. Os extremos de cada material são preservados. A GPL sempre inclui todas as cores, usadas ou não.
5. **Volume.** O relevo original continua usando a derivada direcional da altura e a comparação multiescala. A oclusão compara a altura suavizada com uma vizinhança maior de raio próximo de 1/28 do lado. Só a diferença positiva nas cavidades escurece a rampa. A sombra é suavizada e aplicada depois da detecção do rejunte, sem mexer na tinta de um pixel. Sem mapa, usa-se a luminosidade com ganho menor.
6. **Rejunte.** Sobre o campo de tons, antes de quantizar. Primeiro a linha: a média ao longo de cada direção encontra vales de até dois pixels de largura, o primeiro pixel do vale vira um tom inteiro mais escuro e os vizinhos voltam para a face a que pertencem. Histerese mantém a linha contínua; marcas curtas, como a ponta de um triângulo, são descartadas. Depois o encaixe: um pixel no meio de uma rampa íngreme vai para o lado mais próximo, e o empate vai para o rejunte.
7. **Limpeza de silhueta e volume por bloco.** Em materiais com duas sub-rampas (`stone` e `metal`), quando a pintura orgânica está ativa, uma limpeza morfológica periódica leve (abertura/fechamento e maioria de raio 1–2 px) remove micro-ilhotas e penínsulas fractais de 1–2 px antes do volume, recalculando o tom dos pixels alterados pela média dos vizinhos da nova sub-rampa. Em seguida, o motor separa as faces pelos vãos, pelo rejunte e pelos saltos de altura (ou por bordas de degrau quando o mapa de altura é quase plano, como em azulejos com `hspan < 0.04`). Uma busca nas quatro direções reencontra cada peça do outro lado da emenda. A distância geodésica da silhueta ao interior define o chanfro; a luz parte do alto à esquerda, adiciona uma luz rebatida sutil na borda inferior e deriva do mesmo hash geométrico desembrulhado tanto a variação de tom (±7%) quanto um fator de acento (*detail budgeting*) que deixa ~60% dos blocos como zonas de descanso e ~35–40% com acento pleno, mantendo invariância exata por translação periódica e fator neutro `1.0` fora de blocos. Quando a argamassa forma uma teia contínua mais alta que as peças (como na pedra com musgo), o motor detecta a polaridade invertida automaticamente. Em tijolo sem mapa, compara picos e vales estreitos para reconhecer argamassa clara.
8. **Pinceladas, overpainting e sombra projetada.** Um mapa periódico de detalhe combina gradiente em OKLab/altura com curvatura invariante ao sinal das tangentes. A camada larga evita bordas densas e repousa nas zonas calmas, enquanto a camada fina concentra acentos secos perto de quinas e curvas (modulada pelo fator de acento por bloco). Em madeira (`wood`) com pintura ativa, o Kuwahara usa alongamento moderado (~3:1 em vez de ~11:1) para formar planos largos por tábua, e o amortecimento de `trust` e `steer` é suavizado para permitir pinceladas curvas guiadas pelo fluxo real. Em `stone` e `metal` com `strokes > 0`, um passe curto de *overpainting* após `paintStrokes` espalha almofadas orgânicas de musgo espaçadas pelas bordas e frestas baixas de pedra e lascas/pinceladas de transição (1–3 px) cruzando a fronteira ao longo da tangente `flow` em metal, sempre com clamp em `[0, tops[invaderGroup]]` e respeitando `joints === 2`. Quando há mapa de altura real não plano (`hspan >= 0.04`) e `volume > 0`, um *ray-march* periódico curto na direção da luz `(-0.56, -0.83)` sobre a altura pura desinvertida projeta sombras direcionais suaves em degraus reais antes do traço vivo, sem alterar `base` nem `joints === 2`.
9. **Traço vivo e afinamento de quinas.** A tinta amostra o campo estrutural com um leve *domain warp* periódico, encontra máximos locais de contraste antes das pinceladas e reforça encontros de 2–3 blocos lendo os rótulos de `shadeBlocks` sem contaminar o guia. Dois campos periódicos controlam pressão e desvio da ponta; o lado em sombra ganha peso e pequenos reflexos quebrados surgem na quina iluminada, modulados pelo fator de acento de cada bloco. Pontos isolados de 1×1 px e micro-riscos desconectados curtos (especialmente em madeira) são descartados antes de pintar, sem tocar interiores planos, e os traços escuros mais fortes são arredondados para tom inteiro e travados contra limpeza e dithering. Logo em seguida, quando a pintura está ativa, um passe periódico em duas orientações remove degraus espessos em L (2×2) nos contornos travados (`joints === 2`), devolvendo o pixel excedente ao tom médio da face na mesma sub-rampa sem partir diagonais 8-conectadas, linhas retas ou junções de 3 blocos.
10. **Limpeza, AA seletivo de canto e clusters no carvão.** Antes do dithering (sem nunca apagar pontos espaçados das faixas 1/16 e 2/16 do Bayer 4×4), ilhas isoladas de 1 px fora dos traços protegidos são absorvidas por vizinhos da mesma sub-rampa. Com pintura ativa, um *Sel-out* seletivo suaviza apenas quinas côncavas de degraus longos de alto contraste usando índices intermediários da própria sub-rampa (pleno em esmaltes de `tile`, sutil apenas contra contornos `joints === 2` em `plaster`/`brick` e desativado em materiais rugosos como `stone`, `metal` e `wood`). Quando `brush > 0` e `dither > 0` com pintura ativa, o limiar do carvão amostra micro-células periódicas orientadas ao longo de `(flow.tx, flow.ty)` e reconecta pixels 1×1 da transição em clusters pintados de 2×1 e 3×1 px dentro da mesma sub-rampa, eliminando o aspecto arenoso sem afetar `brush: 0`, `dither: 0` ou receitas legadas.
11. **Entrega.** PNG limitado à paleta, ampliação nearest 4x, mosaico 3x3, paleta GPL e receita JSON.

## Emendas

Os filtros, o campo de tangentes, o mapa de detalhe e todas as grades de ruído dão a volta nas bordas do tile. Como as seis entradas 1K CC0 já são periódicas — incluindo o Azulejo floral no recorte 4× alinhado ao rejunte (`cropX: 0.5, cropY: 0.5`, fechando 2 × 2 flores inteiras) — os presets atuais usam `seamless: false` para não borrar 6% das bordas. Para fotos comuns ou recortes que não se repetem sozinhos, ative `--seamless` (ou **Costurar bordas** na interface) para aproximar as bordas em 6% e igualar os pixels extremos após a quantização. Confira sempre o mosaico 3×3.

Para evitar a faixa duplicada de 1 px sem desligar a aproximação inicial, use `"seamlessMode": "periodic"` (na interface, **Modo da costura**; já é o padrão em novas importações). Nesse modo, os pixels extremos são vizinhos no mosaico e não precisam ser idênticos.

## Retoque e Godot

Importe a GPL no Aseprite ou no Krita. Pinte em uma camada nova: quebre repetições, conecte pequenas formas e escolha as quinas importantes, em vez de contornar tudo. As referências são uma direção artística, não uma meta de cópia automática. Retoques manuais não foram usados para mascarar os resultados da coleção.

No Godot, use filtro Nearest, mipmaps desativados para a escala pixel-perfect pretendida e compressão Lossless. Evite reaplicar dithering de tela sobre uma textura já tramada. Para superfícies 3D vistas de longe, teste o nível de aliasing antes de desativar mipmaps globalmente.

## No navegador

`browser.mjs` aplica o recorte e chama o motor; `worker.mjs` executa isso fora da página. Nos seis estudos servidos via HTTP, as edições com recorte e tamanho do preset reutilizam o RGBA 2× que o CLI preparou para o modo de redução escolhido. O arquivo compactado é lido sob demanda, sem fazer parte do HTML.

Para outros recortes ou tamanhos, fotos importadas ou quando o RGBA preparado não está disponível, a entrada é decodificada com Canvas. A redução legada do Canvas não é idêntica à do Sharp. Com `linearDownsample: true`, ambos decodificam sem reduzir e depois usam o mesmo `resample.mjs`; diferenças de decodificação ou entre as fontes JPEG e WebP ainda podem afetar os pixels.

Em **Ajustes avançados > Carregar receita JSON**, abra o arquivo de uma edição do mesmo perfil de material. Receitas antigas com 4 a 7 tons preservam as cores originais. Para redimensionar uma paleta, escolha de 8 a 16 tons. Nos estudos incluídos, a correspondência exata com uma receita de referência recupera o PNG verificado sem nova reamostragem.

Em **Parâmetros > Direção de arte**, aplique Quake, Breath of Fire III ou Warcraft III sem trocar o modo de paleta, ou Guache limpo (Proposta), que troca a paleta pela pintada do perfil, exceto em **Extrair da foto**. **Desfazer estilo** volta ao ajuste anterior ao último atalho; **Restaurar** volta aos valores do material.

## Verificação

Os seis resultados incluídos na coleção foram reabertos para conferir dimensões e cores exatas. Uma segunda execução confere determinismo. `painting` no relatório indica quantos índices mudam ao desligar cada operação isoladamente. As 18 receitas de referência 2.0, 2.1 e 2.2 são reprocessadas com controles ausentes e zerados. Os testes comparam hashes SHA-256 das entradas, dos pixels RGBA e dos PNGs. A referência adicional `scripts/baseline-2.6.json` foi renderizada pelo motor da main original (`a100b8e`) e fixa os hashes RGBA/PNG dos seis presets sem as opções.

No relatório, `sha256Rgba` identifica os pixels decodificados, `sha256Png` identifica o PNG publicado e `sha256PngCli` identifica os bytes gerados pelo CLI. Uma diferença só na codificação não substitui o PNG publicado. Use as versões de Node e Sharp do projeto ao verificar os arquivos. A qualidade estética ainda exige avaliação visual.

Fontes CC0: Poly Haven (cinco materiais) e TextureCan (azulejo Tiles 0097). Autores, URLs de origem e checksums ficam no `source.json` de cada material. Não há geração por IA nem chamadas a serviços de terceiros ao editar as texturas.
