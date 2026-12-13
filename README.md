# TexelLab

Laboratório de texturas em React, TypeScript, Vite e Tailwind CSS. A interface, as fontes e os materiais são servidos localmente. Nenhum serviço de geração de imagens ou chave de API é necessário.

## Abrir

```sh
npm install
npm run dev
```

O laboratório oferece comparação deslizante, resultado isolado, mosaico 3x3 e inspeção ampliada. Todos os controles do painel são parâmetros reais do processamento. Fotos importadas são recortadas e processadas em um Web Worker. Materiais importados e receitas são guardados no armazenamento local do navegador quando há espaço.

## O que mudou na 2.1

O gargalo não era a interface nem a paleta, e sim como o motor tratava áreas planas, a escala do recorte e a direção dos veios. Cinco estágios novos, todos neutros em zero:

| Controle | Receita / CLI | O que faz |
| --- | --- | --- |
| **Recorte** 1× 2× 4× | `zoom`, `cropX`, `cropY` / `--zoom --crop-x --crop-y` | Usa só um bloco da origem antes de reduzir. Um azulejo 8 × 8 em 4× vira 2 × 2 peças em 128 px: leitura graúda de pixel art. O quadro é arrastável e a comparação mostra o mesmo bloco. |
| **Delight** 0–100 | `delight` / `--delight 40` | Passa-alta suave de raio grande que uniformiza o brilho, para que um tijolo mais escuro ou uma mancha não carimbe o mosaico. Acima de 55 o raio também encurta. `true` das receitas 2.0 equivale a 55. |
| **Zona morta** 0–100 | `calm` / `--calm 55` | Achata o que é calmo antes do Kuwahara: diferenças de cor e altura abaixo do limiar colapsam na cor dominante da região, e cada superfície achatada cai no centro de um tom. Elimina a camuflagem em reboco, concreto e chapa. |
| **Veios** 0–100 e eixo | `grain`, `grainAxis` / `--grain 85 --grain-axis auto` | Alonga as janelas de simplificação ao longo da fibra. Manchas viram veios compridos. O eixo é detectado ou escolhido. |
| **Rejunte** 0–100 | `grout` / `--grout 70` | Antes da quantização: vales de até dois pixels viram uma linha contínua de um pixel e os pixels presos no meio de uma borda íngreme são encaixados em um dos lados. |

**Costurar bordas** (antes só na importação) também está no painel. Tijolo aparente e Pedra com musgo mantêm as receitas de antes e saem pixel a pixel iguais; Madeira, Azulejo, Metal e Reboco receberam os novos parâmetros.

Compatibilidade: uma receita 2.0 gera exatamente os pixels da 2.0. `scripts/render-materials.mjs` confere isso contra `scripts/baseline-2.0.json` a cada execução. Materiais e receitas já guardados no navegador continuam abrindo.

## Usar os resultados

- **Laboratório:** selecione um material, ajuste os parâmetros e use **Exportar textura**. O pacote de um material contém o resultado atual, seu preview nearest 4x, mosaico, paleta GPL, receita JSON (com recorte, zona morta, veios e rejunte) e fonte.
- **Biblioteca:** busque por nome ou categoria. **Baixar coleção CC0** entrega os seis estudos com albedos e mapas de altura. As fontes e os autores estão em **Fontes e licenças**.
- **Pipeline:** veja as oito etapas, as observações por material e o relatório. **Baixar o script** entrega a ferramenta de linha de comando, os presets e as instruções, empacotados a partir dos mesmos arquivos que rodam na página.

## Motor e arquivos

O mesmo núcleo, `pipeline/engine.mjs`, é usado no Node.js e no navegador. A decodificação e a redução inicial são feitas por Sharp no CLI (`pipeline/cli.mjs`) e por Canvas no navegador (`pipeline/browser.mjs`, dentro de `pipeline/worker.mjs`), portanto podem apresentar pequenas diferenças de reamostragem. Os seis presets iniciais exibem diretamente os PNGs verificados pelo CLI.

`pipeline/README.md` descreve o algoritmo, seus parâmetros, a costura assistida e o fluxo de retoque para Aseprite, Krita e Godot. O acabamento manual continua opcional; as seis amostras são saídas do motor, não imagens retocadas fora do pipeline.

| Pasta | Conteúdo |
| --- | --- |
| `pipeline/` | Motor, CLI, módulo de navegador, worker, presets e documentação. |
| `public/materials/` | Entradas originais (com checksum), saídas, créditos e receitas de cada estudo. |
| `src/assets/materials/` | Cópias WebP em 1K das entradas e os PNGs verificados, gerados pelo script. Viajam dentro da página. |
| `src/assets/fonts/` | Space Grotesk e IBM Plex Mono em WOFF2, com as licenças OFL. |
| `public/downloads/` | Relatório de testes e a coleção completa (gerada pelo script). |
| `scripts/` | Renderização e verificação dos materiais, teste no navegador e a base 2.0. |

`npm run build` gera um único `dist/index.html` autossuficiente: os seis estudos, as fontes e o worker estão embutidos, então a página funciona até aberta direto do disco. Servida junto com a pasta `dist/downloads`, a coleção baixada traz os arquivos de origem intactos; sozinha, ela é montada a partir das cópias embutidas.

## Reproduzir os testes

```sh
node scripts/render-materials.mjs
npx tsc --noEmit
npm run build
npm run preview -- --port 4173
```

Em outro terminal, com o navegador de testes instalado:

```sh
npx playwright install --with-deps chromium
node scripts/smoke-test.mjs
```

O teste de imagem confere o checksum da origem, as dimensões, as cores exatas após reabrir o PNG, o determinismo do motor, cada pixel das nove cópias no mosaico e a igualdade com a versão 2.0 para as receitas antigas. O teste no navegador cobre os seis materiais e todos os seus parâmetros, comparação por mouse e teclado, os controles novos e antigos, o seletor de recorte, downloads, importação, persistência (inclusive de dados gravados pela 2.0), pesquisa, filtros, documentação, modais, cinco larguras de tela e a página aberta do disco sem servidor. A avaliação artística não é reduzida a uma métrica de similaridade ou uma promessa de equivalência às referências.

Materiais: cinco scans CC0 do Poly Haven e um material cerâmico procedural CC0 da TextureCan. As licenças das fontes estão em `src/assets/fonts/licenses/`.
