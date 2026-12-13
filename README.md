# TexelLab

Laboratório de texturas em React, TypeScript, Vite e Tailwind CSS. A interface, as fontes e os materiais são servidos localmente. Nenhum serviço de geração de imagens ou chave de API é necessário.

## Abrir

```sh
npm install
npm run dev
```

O laboratório oferece comparação deslizante, resultado isolado, mosaico 3x3 e inspeção ampliada. Todos os controles do painel são parâmetros reais do processamento. Fotos importadas são recortadas e processadas em um Web Worker. Materiais importados e receitas são guardados no armazenamento local do navegador quando há espaço.

## Acabamento pintado na 2.2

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

Os seis presets atuais usam a costura de bordas. Ela iguala os pixels extremos, mas não corrige o desenho de um recorte desalinhado. Confira o mosaico 3×3 ou use `--no-seamless` para uma entrada que já repete bem.

**Compatibilidade.** Use `--recipe` com o JSON e as entradas originais. Os campos `brush` e `ao` ausentes ou zerados não alteram a saída antiga. A orientação local só atua se for escolhida e `grain` for positivo. `scripts/baseline-2.0.json` permanece intacto; `scripts/baseline-2.1.json` registra as seis receitas e os hashes verificados antes da mudança (commit `c30ec43`). O script de renderização exige igualdade das entradas decodificadas, dos pixels RGBA e dos PNGs das duas bases. Os presets novos não sobrescrevem os valores de receitas antigas.

## Controles da 2.1

A 2.1 acrescentou as seguintes etapas, mantidas na 2.2:

| Controle | Receita / CLI | O que faz |
| --- | --- | --- |
| **Recorte** 1× 2× 4× | `zoom`, `cropX`, `cropY` / `--zoom --crop-x --crop-y` | Usa só um bloco da origem antes de reduzir. Um azulejo 8 × 8 em 4× vira 2 × 2 peças em 128 px: leitura graúda de pixel art. O quadro é arrastável e a comparação mostra o mesmo bloco. |
| **Delight** 0–100 | `delight` / `--delight 40` | Passa-alta suave de raio grande que uniformiza o brilho, para que um tijolo mais escuro ou uma mancha não carimbe o mosaico. Acima de 55 o raio também encurta. `true` das receitas 2.0 equivale a 55. |
| **Zona morta** 0–100 | `calm` / `--calm 55` | Achata o que é calmo antes do Kuwahara: diferenças de cor e altura abaixo do limiar colapsam na cor dominante da região, e cada superfície achatada cai no centro de um tom. Elimina a camuflagem em reboco, concreto e chapa. |
| **Veios** 0–100 e eixo | `grain`, `grainAxis` / `--grain 85 --grain-axis auto` | Alonga as janelas de simplificação ao longo da fibra. Manchas viram veios compridos. O eixo é detectado ou escolhido. |
| **Rejunte** 0–100 | `grout` / `--grout 70` | Antes da quantização: vales de até dois pixels viram uma linha contínua de um pixel e os pixels presos no meio de uma borda íngreme são encaixados em um dos lados. |

**Costurar bordas** está disponível tanto na importação quanto no painel.

## Usar os resultados

- **Laboratório:** selecione um material, ajuste os parâmetros e use **Exportar textura**. O pacote contém o resultado atual, preview nearest 4x, mosaico 3x3, paleta GPL completa, receita JSON com os parâmetros da edição e fonte.
- **Biblioteca:** busque por nome ou categoria. **Baixar coleção CC0** entrega os seis estudos com albedos e mapas de altura. As fontes e os autores estão em **Fontes e licenças**.
- **Pipeline:** veja as oito etapas, as observações por material e o relatório. **Baixar o script** entrega a ferramenta de linha de comando, os presets e as instruções, empacotados a partir dos mesmos arquivos que rodam na página.

## Motor e arquivos

O mesmo núcleo, `pipeline/engine.mjs`, é usado no Node.js e no navegador. A decodificação e a redução inicial são feitas por Sharp no CLI (`pipeline/cli.mjs`) e por Canvas no navegador (`pipeline/browser.mjs`, dentro de `pipeline/worker.mjs`), portanto podem apresentar pequenas diferenças de reamostragem. Os seis presets atuais e as receitas salvas que correspondem exatamente às referências 2.0/2.1 usam diretamente os PNGs verificados pelo CLI. Ao alterar um parâmetro o navegador volta a processar a entrada localmente.

`pipeline/README.md` descreve o algoritmo, seus parâmetros, a costura assistida e o fluxo de retoque para Aseprite, Krita e Godot. O acabamento manual continua opcional; as seis amostras são saídas do motor, não imagens retocadas fora do pipeline.

| Pasta | Conteúdo |
| --- | --- |
| `pipeline/` | Motor, CLI, módulo de navegador, worker, presets e documentação. |
| `public/materials/` | Entradas originais (com checksum), saídas, créditos e receitas de cada estudo. |
| `src/assets/materials/` | Cópias WebP em 1K das entradas e os PNGs verificados, gerados pelo script. Viajam dentro da página. |
| `src/assets/fonts/` | Space Grotesk e IBM Plex Mono em WOFF2, com as licenças OFL. |
| `public/downloads/` | Relatório de testes e a coleção completa (gerada pelo script). |
| `scripts/` | Renderização e verificação dos materiais, teste no navegador e as bases 2.0 e 2.1. |

`npm run build` gera um único `dist/index.html` autossuficiente: os seis estudos, as fontes e o worker estão embutidos, então a página funciona até aberta direto do disco. Servida junto com a pasta `dist/downloads`, a coleção baixada traz os arquivos de origem intactos; sozinha, ela é montada a partir das cópias embutidas.

## Reproduzir os testes

Use Node.js 20.19+ e `npm ci` para instalar as versões do lockfile. O script de renderização também sincroniza `public/pipeline/` e gera a coleção ZIP.

```sh
npx playwright install --with-deps chromium
node scripts/render-materials.mjs
npx tsc --noEmit
npm run build
node scripts/smoke-test.mjs
```

O smoke test abre e encerra os servidores locais de prévia e desenvolvimento. Para testar uma prévia já em execução, use `BASE_URL=http://localhost:4173 node scripts/smoke-test.mjs`.

Os testes de imagem conferem as duas bases, o CLI, o determinismo, as cores exatas, os limites das rampas, as bordas opostas e cada pixel das nove cópias. Padrões sintéticos isolam a orientação das cerdas, o filtro em diagonal, a sombra com e sem altura e o traço de 1 px. O teste de navegador percorre os seis materiais, os controles, a comparação por mouse e teclado, a exportação, a importação, a persistência de dados antigos e novos, cinco larguras de tela e a página aberta do disco sem servidor. A avaliação artística continua visual.

Materiais: cinco scans CC0 do Poly Haven e um material cerâmico procedural CC0 da TextureCan. As licenças das fontes estão em `src/assets/fonts/licenses/`.
