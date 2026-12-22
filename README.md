# TexelLab 2.6

Laboratório de texturas em React, TypeScript, Vite e Tailwind CSS. A interface, as fontes e os materiais são servidos localmente. Nenhum serviço de geração de imagens ou chave de API é necessário.

## Abrir

```sh
npm install
npm run dev
```

O laboratório oferece comparação deslizante, resultado isolado, mosaico 3x3 e inspeção ampliada. Todos os controles do painel são parâmetros reais do processamento. Fotos importadas são recortadas e processadas em um Web Worker. Materiais importados e receitas são guardados no armazenamento local do navegador quando há espaço.

## Pintura orgânica

Abra **Tijolo aparente** e alterne **Pintura orgânica** em **Parâmetros**. No modo padrão, desligar a pintura zera os três controles abaixo; ligue novamente para recuperar os valores. Em **Ajustes avançados**, experimente **Dithering** baixo ou em zero (como no **Azulejo floral** e no **Reboco antigo**): as pinceladas continuam visíveis com planos limpos, ao contrário do carvão da 2.2.

Para comparar com o PNG exato da 2.2 sem alterar a receita, clique em **Original** sobre a foto e escolha uma versão anterior do TexelLab. Cada referência usa o recorte histórico do estudo. Para reproduzir qualquer uma das 18 receitas 2.0, 2.1 ou 2.2 bit a bit, use **Ajustes avançados > Carregar receita JSON** com o `recipe.json` correspondente.

[Comparativo dos seis materiais: fotografia, 2.2 e 2.6](artifacts/v2.6-antes-depois.png)

| Controle | Receita / CLI (0 a 100) | O que observar |
| --- | --- | --- |
| Pinceladas | `strokes` / `--strokes 90` | Duas camadas *coarse-to-fine* guiadas por um mapa periódico de detalhe e moduladas pelo *detail budgeting* por bloco. Em `stone` e `metal`, almofadas orgânicas de musgo espaçadas na borda e lascas de transição (1–3 px seguindo `flow`) cruzam a fronteira entre sub-rampas. Nas transições com carvão (`brush > 0` e `dither > 0`), o dithering se agrupa em clusters pintados de 2×1 e 3×1 px ao longo de `flow`, sem pontinhos 1×1 arenosos. |
| Traço vivo | `ink` / `--ink 72` | Linha com leve *domain warp* periódico, peso variável, reforço em encontros de 2–3 blocos, afinamento de L-corners (2×2) preservando diagonais fluidas de 1 px 8-conectadas e *Sel-out* seletivo de canto com a própria paleta em degraus longos (como nas pétalas do azulejo). |
| Volume por bloco | `volume` / `--volume 78` | Luz no alto à esquerda, limpeza morfológica de silhuetas em `stone`/`metal`, *detail budgeting* determinístico (~60% descanso, ~40% acento) invariante a translação periódica e sombras projetadas direcionais (*ray-march* sobre a altura pura desinvertida quando `hspan >= 0.04`). |

```sh
node pipeline/cli.mjs --input public/materials/brick/original.jpg --height public/materials/brick/height.jpg --preset brick --strokes 90 --ink 72 --volume 78 --out pintura
node pipeline/cli.mjs --input minha-foto.jpg --preset wood --grain 85 --grain-axis auto --dither 0 --strokes 85 --out madeira
```

Sem mapa de altura, o volume usa os tons da foto. Os gestos variam com semente fixa: editar um parâmetro não sorteia uma textura nova. A pintura ocorre antes da quantização, dentro das rampas do material, sem interpolar RGB no PNG.

**Receitas antigas.** Use `--recipe` com o JSON salvo e as mesmas entradas. Campos ausentes ou zerados não ativam as novas operações. As referências em `scripts/baseline-2.0.json`, `scripts/baseline-2.1.json` (commit `c30ec43`) e `scripts/baseline-2.2.json` (commit `0b5f9f5`) são fixas. A última foi registrada com o motor original e conferida contra os seis PNGs publicados antes das mudanças. O teste compara SHA-256 de entradas decodificadas, RGBA e PNG para as 18 receitas. Os PNGs históricos são mantidos em `src/assets/materials/` e indexados por `src/data/legacy.json`, sem duplicar receitas iguais.

## Opções por receita

Acrescente os campos desejados ao `recipe.json` exportado. Abra-o em **Ajustes avançados > Carregar receita JSON** ou use `--recipe` no CLI. Nenhum preset ativa estas opções por padrão.

| Campo | Comportamento ao ativar | Padrão |
| --- | --- | --- |
| `heightPolarity` | `"auto"` detecta a polaridade de mapas não planos; `"normal"` mantém o mapa e `"inverted"` inverte-o. Guia, oclusão, relevo, volume e sombra projetada recebem a mesma altura. Na interface: **Polaridade da altura**, só em materiais com mapa. | Ausente: heurísticas legadas por passe. |
| `unifiedLight` | `true` alinha o relevo à luz do volume e das sombras projetadas, com eixo `(0.56, 0.83)` e luz rebatida no sentido oposto. | `false` |
| `flatBrickFallback` | `true` trata mapas com `P96.5 - P3.5 < 0.04` como ausentes em `brick`. `tile` não muda. | `false` |
| `seamlessMode` | `"periodic"` mantém a aproximação das bordas com `seamless: true`, mas não duplica a última linha e coluna. Na interface: **Modo da costura**, com **Costurar bordas** ligado. | `"legacy"`; novas importações usam `"periodic"`. |
| `paintingMode` | `"on"` mantém o filtro e o acabamento de pintura com os três controles em zero, sem ativar pinceladas, traço ou volume. `"off"` ignora os três valores; o interruptor em modos explícitos alterna o modo sem zerá-los. | `"auto"`: infere pelos três valores. |
| `linearDownsample` | `true` reduz cor e altura em luz linear antes de voltar a sRGB. Na interface: **Reduzir em luz linear**. No CLI, use `--linear-downsample`. | `false`: reamostragem legada. |
| `paletteMode` | `"extract"` gera a rampa (ou sub-rampas, se houver split) a partir do croma real da foto por faixa tonal em OKLab, preservando a família de matiz. No diálogo **Importar textura**, **Extrair da foto** é o novo padrão. No CLI: `--palette-mode extract`. | `"profile"`: paleta fixa do perfil. |
| `hueShift` | `0..100` controla o hue shift sutil em `"extract"` (sombra mais fria em direção ao índigo, luz mais quente em direção ao dourado), atenuado em cinzas quase neutros. `0` mantém o croma literal. No CLI: `--hue-shift`. | `50` quando `"extract"`. |
| `delightUniform` | `true` escala `L`, `a` e `b` proporcionalmente em OKLab durante o Delight, preservando a saturação relativa (`C/L`). Ativado por padrão ao importar com **Extrair da foto**. No CLI: `--delight-uniform`. | `false`: escala apenas `L`. |
| `splitMode` | Em perfis com split (`stone` e `metal`): `"single"` usa rampa única com toda a paleta; `"kmeans2"` agrupa pixels por k-means determinístico (2 centros) no plano de croma `(a, b)` em OKLab e normaliza cada grupo sem `value * 2.7 + 0.15`, recuando para rampa única se separação `< 0.02` ou grupo menor `< 2.5%`. No CLI: `--split-mode`. | `"legacy"`: limiares OKLab fixos. |
| `minSpan` | `0..1` define a largura tonal mínima antes da normalização: se `P97.5 - P2.5 < minSpan`, expande a faixa para `minSpan` centrada no ponto médio (ex.: `0.11` em novas importações evita amplificar ruído em superfícies quase planas). No CLI: `--min-span`. | `0`: comportamento legado. |
| `brickToneMode` | `"balanced"` equilibra o tom simplificado da foto com a estrutura do mapa de altura no perfil `brick` não plano, evitando esmagar blocos rasos para tons próximos de zero e mantendo o rejunte legível. `flatBrickFallback` segue valendo quando `P96.5 - P3.5 < 0.04`. No CLI: `--brick-tone-mode`. | `"legacy"` |
| `oklabPaletteResize` | `true` redimensiona rampas de 8 a 16 cores interpolando e medindo distâncias em OKLab, com clamp seguro em sRGB gamut (sem NaN ou queda de luminância). No CLI: `--oklab-palette-resize`. | `false`: sRGB legado. |
| `smoothNoise` | `true` aplica o polinômio quintic de Perlin (`6t⁵ − 15t⁴ + 10t³`) no ruído periódico (pressão, deriva, deformação e carvão), removendo vincos da grade sem afetar a detecção de direção em áreas de alto gradiente. No CLI: `--smooth-noise`. | `false`: bilinear legado. |
| `edgeWear` | `0..100` clareia quinas convexas de um mapa de altura real, com mais força no lado voltado à luz. Respeita polaridade, fallback de tijolo, sub-rampas e linhas de rejunte. No CLI: `--edge-wear`. | `0` |
| `pieceVariation` | `0..100` varia o croma em OKLab entre peças de `brick`, `stone` ou `wood`, inclusive em pedra cinza. Usa os blocos do volume mesmo que o volume esteja desligado. No CLI: `--piece-variation`. | `0` |
| `pieceVariationRamps` | `2` usa base + quente; `4` usa base, quente, fria e apagada. No CLI: `--piece-variation-ramps`. | `4` |
| `kuwaharaMode` | `"soft4"` mistura os mesmos quatro quadrantes por custo, reduzindo ilhas quando há empate. `"legacy"` preserva melhor padrões geométricos finos, como o azulejo de 128 px. No CLI: `--kuwahara-mode`. | `"legacy"` |
| `brushMode` | `"residual"` troca as pinceladas legadas (com `strokes > 0`) por uma base lavada por sub-rampa (difusão periódica que não cruza grupos nem `joints === 2`) e marcas em 3 escalas guiadas pelo fluxo e pelo erro residual `|T − C| · (0.72 + 0.28 · accent)`: a larga cobre os planos, a média só atua com erro ≥ 0.55 tom e a fina com erro ≥ 0.76. Uma marca só é aceita no pixel se o aproximar do alvo. Em **Ajustes avançados > Acabamento > Modo das pinceladas**. No CLI: `--brush-mode`. | `"legacy"` |
| `valueGrouping` | `0..100` comprime as caudas do tom contínuo de cada sub-rampa em direção a 2–3 tons médios dominantes, com atração parcial aos degraus centrais (sem banding duro). Rejunte (`joints`), degraus fortes do tom sem pintura, AO forte, sombra projetada, desgaste de aresta, recessos do mapa de altura e modos secundários populosos (rejunte sem mapa, motivo do azulejo) mantêm seus extremos. Em **Ajustes avançados > Cor e extração**. No CLI: `--value-grouping`. | `0` |

## Paletas pintadas alternativas

`PAINTED_PALETTES` (exportado por `pipeline/engine.mjs`) traz uma rampa manual de alto contraste com hue shift (sombra fria, luz quente) para cada perfil: `brick` 12, `stone` 16 (`splitAt: 8`), `wood` 12, `tile` 8, `metal` 12 (`splitAt: 6`) e `plaster` 8 cores. `pipeline/presets.json` não muda. Na interface, o seletor **Padrão / Pintada alt** ao lado de **Rampa de cores** copia os hexes para `recipe.palette` com `paletteMode: "profile"` e o `splitAt` usual, então o `recipe.json` continua compatível sem um novo modo de paleta. No CLI:

```sh
node pipeline/cli.mjs --input public/materials/brick/original.jpg --height public/materials/brick/height.jpg --preset brick --palette-variant painted --brush-mode residual --value-grouping 45 --out resultado
```

`--palette-variant default` mantém a rampa do preset ou da receita. `--colors` redimensiona a variante pintada respeitando as sub-rampas.

## Direção de arte

Em **Parâmetros > Direção de arte**, escolha **Quake** para um traço sombrio, **Breath of Fire III** para pixel art nítida, **Warcraft III** para formas pintadas e peças com variação de cor ou **Guache limpo (Proposta)** para planos lavados com poucos pixels soltos. Os três primeiros ajustam o material atual sem trocar a origem da paleta. O Guache limpo **troca a paleta** pela pintada do perfil, exceto em **Extrair da foto**. **Desfazer estilo** recupera os parâmetros imediatamente anteriores ao último atalho, inclusive a paleta; **Restaurar** volta aos do material. Os quatro atalhos não mudam os presets publicados.

Os novos controles estão em **Ajustes avançados**. As rampas irmãs podem aumentar para até 2× ou 4× o total de cores do PNG e da paleta GPL. Para um orçamento de cores menor, escolha duas rampas ou deixe a variação em zero. O editor e a receita JSON continuam usando apenas a rampa base.

```sh
node pipeline/cli.mjs --input public/materials/brick/original.jpg --height public/materials/brick/height.jpg --preset brick --style warcraft3 --piece-variation-ramps 2 --out resultado
```

No CLI, `--style quake|bof3|warcraft3|guache` aplica o atalho sobre o preset ou o JSON carregado. Flags individuais prevalecem sobre o atalho. Com `guache`, `--palette-mode extract` ou `--palette-variant default` preservam a rampa atual. O JSON exportado já guarda os valores finais, então pode ser reaberto sem `--style`.

## Acabamento da 2.2

Para ver a diferença, abra **Tijolo aparente**, mantenha **Dithering** em 68% e mova **Brush Carvão** de 0 a 100%. A trama regular vira uma marca seca que segue a borda. Em **Pedra com musgo**, compare a oclusão em 0 e 72% para ver a sombra nos vãos.

| Controle | Receita / CLI | Efeito |
| --- | --- | --- |
| Brush Carvão | `brush` / `--brush 88` | Mistura o limiar Bayer 4×4 com cerdas periódicas orientadas pelas bordas em OKLab. Só atua na faixa entre dois tons adjacentes. `dither: 0` desliga a trama. |
| Oclusão ambiental | `ao` / `--ao 52` | Escurece gradualmente as concavidades sem engrossar o rejunte. Usa o mapa de altura ou uma estimativa tonal mais suave. |
| Veios locais | `grainAxis: "local"` / `--grain 38 --grain-axis local` | As quatro janelas do Kuwahara giram segundo a tangente local. Auto, X e Y continuam disponíveis. |
| Rampa | `palette` / `--colors 16` ou `--palette "#rrggbb,..."` | Escolha de 8 a 16 tons e edite cada amostra. Cores de pedra e musgo, metal e ferrugem permanecem em sub-rampas distintas. |

```sh
node pipeline/cli.mjs --input public/materials/brick/original.jpg --height public/materials/brick/height.jpg --preset brick --grain 38 --grain-axis local --dither 68 --brush 88 --ao 52 --seamless --out resultado
```

Os seis presets atuais mantêm `seamless: false` porque as entradas 1K CC0 (incluindo o **Azulejo floral** alinhado ao rejunte em `cropX: 0.5, cropY: 0.5` para fechar 2 × 2 flores inteiras) já se repetem perfeitamente sem precisar borrar 6% das bordas. Para fotos comuns ou recortes que não se fecham sozinhos, ative **Costurar bordas** ou `--seamless` e confira o mosaico 3×3.

Os campos `brush` e `ao` ausentes ou zerados não alteram a saída antiga. A orientação local só atua se for escolhida e `grain` for positivo.

## Controles da 2.1

A 2.1 acrescentou as seguintes etapas, mantidas na 2.6:

| Controle | Receita / CLI | O que faz |
| --- | --- | --- |
| **Recorte** 1× 2× 4× | `zoom`, `cropX`, `cropY` / `--zoom --crop-x --crop-y` | Usa só um bloco da origem antes de reduzir. Um azulejo 8 × 8 em 4× vira 2 × 2 peças em 128 px: leitura graúda de pixel art. O quadro é arrastável e a comparação mostra o mesmo bloco. |
| **Delight** 0–100 | `delight` / `--delight 40` | Passa-alta suave de raio grande que uniformiza o brilho, para que um tijolo mais escuro ou uma mancha não carimbe o mosaico. Acima de 55 o raio também encurta. `true` das receitas 2.0 e `--delight` sem valor equivalem a 55. Valores explícitos fora da faixa ou não numéricos são rejeitados. |
| **Zona morta** 0–100 | `calm` / `--calm 55` | Achata o que é calmo antes do Kuwahara: diferenças de cor e altura abaixo do limiar colapsam na cor dominante da região, e cada superfície achatada cai no centro de um tom. Elimina a camuflagem em reboco, concreto e chapa. |
| **Veios** 0–100 e eixo | `grain`, `grainAxis` / `--grain 85 --grain-axis auto` | Alonga as janelas de simplificação ao longo da fibra. Manchas viram veios compridos. O eixo é detectado ou escolhido. |
| **Rejunte** 0–100 | `grout` / `--grout 70` | Antes da quantização: vales de até dois pixels viram uma linha contínua de um pixel e os pixels presos no meio de uma borda íngreme são encaixados em um dos lados. |

**Costurar bordas** está disponível tanto na importação quanto no painel.

## Usar os resultados

- **Laboratório:** selecione um material, ajuste os parâmetros e use **Exportar textura**. O pacote contém o resultado atual, preview nearest 4x, mosaico 3x3, paleta GPL completa, receita JSON com os parâmetros da edição e fonte.
- **Biblioteca:** busque por nome ou categoria. **Baixar coleção CC0** entrega os seis estudos com albedos e mapas de altura. As fontes e os autores estão em **Fontes e licenças**.
- **Pipeline:** veja as onze etapas, as observações por material e o relatório. **Baixar o script** entrega a ferramenta de linha de comando, os presets e as instruções, empacotados a partir dos mesmos arquivos que rodam na página.

## Motor e arquivos

O mesmo núcleo, `pipeline/engine.mjs`, é usado no Node.js e no navegador. Os seis presets atuais e as receitas salvas que correspondem exatamente às referências 2.0/2.1/2.2 usam diretamente os PNGs verificados. Na primeira edição de cada estudo servido via HTTP, o aplicativo carrega e guarda em memória o RGBA de cor e altura a 2× que o CLI preparou dos JPEGs originais. O worker usa esses bytes sem reamostragem enquanto `size`, `zoom`, `cropX` e `cropY` coincidirem com o preset. Há um arquivo separado para cada modo de redução, e nenhum deles entra no HTML inicial.

Ao mudar o recorte ou o tamanho, importar uma foto ou editar sem acesso ao RGBA preparado, o navegador volta a decodificar com Canvas. Nessas condições a entrada pode diferir da usada pelo CLI. Com `linearDownsample: true`, os dois caminhos usam a mesma redução em luz linear de `pipeline/resample.mjs` depois da decodificação; o modo legado mantém Sharp e Canvas como antes.

`pipeline/README.md` descreve o algoritmo, seus parâmetros, a costura assistida e o fluxo de retoque para Aseprite, Krita e Godot. O acabamento manual continua opcional; as seis amostras são saídas do motor, não imagens retocadas fora do pipeline.

| Pasta | Conteúdo |
| --- | --- |
| `pipeline/` | Motor, CLI, módulo de navegador, worker, presets e documentação. |
| `public/materials/` | Entradas originais (com checksum), saídas, créditos, receitas e RGBA 2× compactado (`engine-2x*.rgba.gz`) de cada estudo. |
| `src/assets/materials/` | Cópias WebP em 1K das entradas e os PNGs verificados, gerados pelo script. Viajam dentro da página. |
| `src/assets/fonts/` | Space Grotesk e IBM Plex Mono em WOFF2, com as licenças OFL. |
| `public/downloads/` | Relatório de testes e a coleção completa (gerada pelo script). |
| `scripts/` | Renderização, teste no navegador, as três bases históricas e os hashes de saída do motor 2.6 original. |

`npm run build` gera um `dist/index.html` autossuficiente: os seis estudos, as fontes e o worker estão embutidos, então a página funciona até aberta direto do disco, com o caminho Canvas nas edições. Sirva também `dist/materials/` para editar os estudos com paridade de RGBA com o CLI e `dist/downloads/` para oferecer a coleção com os arquivos de origem intactos. Sem a coleção pronta, o ZIP é montado a partir das cópias embutidas.

## Reproduzir os testes

Use Node.js 20.19+ e `npm ci` para instalar as versões do lockfile. O script de renderização prepara o RGBA 2×, sincroniza `public/pipeline/` e gera a coleção ZIP. Os PNGs candidatos são renderizados em uma pasta temporária. Se só a codificação diferir, o script avisa e mantém os PNGs publicados; se o RGBA ou as dimensões mudarem, ele falha sem substituí-los. Os PNGs históricos exigem correspondência também nos bytes.

```sh
npx playwright install --with-deps chromium
node scripts/render-materials.mjs
node scripts/compare.mjs
npx tsc --noEmit
npm run build
node scripts/smoke-test.mjs
```

O smoke test abre e encerra os servidores locais de prévia e desenvolvimento. Para testar uma prévia já em execução, use `BASE_URL=http://localhost:4173 node scripts/smoke-test.mjs`.

Os testes conferem as três bases históricas e os hashes RGBA/PNG dos seis presets renderizados pelo motor original da 2.6 (`scripts/baseline-2.6.json`), além do CLI, do determinismo, das rampas, das bordas e de cada pixel das nove cópias. O relatório registra `sha256Rgba` dos pixels decodificados, `sha256Png` do `illustrated.png` publicado e `sha256PngCli` da codificação atual do CLI. `painting` conta os índices que mudam ao desligar cada efeito isoladamente.

As regressões das opções verificam a polaridade de pedra, a orientação da luz, tijolo com altura sintética 128, o azulejo raso, a emenda sem duplicação e a mudança de 0% para 1% de pinceladas em madeira. O smoke test confere também o desgaste convexo sem alterar o rejunte, as rampas irmãs, o Kuwahara periódico e os quatro atalhos do CLI, registrando o tempo em ms. Para o Guache limpo, compara a interface com o CLI nos seis materiais e registra pixels soltos, contraste de borda e, na pedra, pixels verdes. Os testes de navegador cobrem a paridade com o CLI, a importação/exportação, a persistência, cinco larguras de tela e a página aberta do disco. A avaliação artística continua visual.

Materiais: cinco scans CC0 do Poly Haven e um material cerâmico procedural CC0 da TextureCan. As licenças das fontes estão em `src/assets/fonts/licenses/`.
