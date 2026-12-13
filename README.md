# TexelLab

Laboratório de texturas em React, TypeScript, Vite e Tailwind CSS. A interface, as fontes e os materiais são servidos localmente. Nenhum serviço de geração de imagens ou chave de API é necessário.

## Abrir

```sh
npm install
npm run dev
```

O laboratório oferece comparação deslizante, resultado isolado, mosaico 3x3 e inspeção ampliada. Resolução, simplificação, relevo, dithering e cores da rampa são parâmetros reais do processamento. Fotos importadas são recortadas e processadas em um Web Worker. Materiais importados e receitas são guardados no armazenamento local do navegador quando há espaço.

## Usar os resultados

- **Laboratório:** selecione um material, ajuste os parâmetros e use **Exportar textura**. O pacote de um material contém o resultado atual, seu preview nearest 4x, mosaico, paleta GPL, receita JSON e fonte.
- **Biblioteca:** busque por nome ou categoria. **Baixar coleção CC0** entrega os seis estudos originais, incluindo os albedos e mapas de altura usados nos testes. As fontes e os autores estão em **Fontes e licenças**.
- **Pipeline:** veja as etapas, as observações por material e o relatório. **Baixar o script** entrega a ferramenta de linha de comando, os presets e as instruções.

## Motor e arquivos

O mesmo núcleo, `public/pipeline/engine.mjs`, é usado no Node.js e no navegador. A decodificação e a redução inicial são feitas por Sharp no CLI e por Canvas no navegador, portanto podem apresentar pequenas diferenças de reamostragem. Os seis presets iniciais exibem diretamente os PNGs verificados pelo CLI.

`public/pipeline/README.md` descreve o algoritmo, seus parâmetros, a costura assistida e o fluxo de retoque para Aseprite, Krita e Godot. O acabamento manual continua opcional; as seis amostras são saídas do motor, não imagens retocadas fora do pipeline.

As entradas, saídas, créditos e receitas ficam em `public/materials/`. Os pacotes para download e o relatório ficam em `public/downloads/`.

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

O teste de imagem confere o checksum da origem, as dimensões, as cores exatas após reabrir o PNG, o determinismo do motor e cada pixel das nove cópias no mosaico. O teste no navegador cobre os seis materiais, comparação por mouse e teclado, ajustes, downloads, importação, persistência, pesquisa, filtros, documentação, modais e cinco larguras de tela. A avaliação artística não é reduzida a uma métrica de similaridade ou uma promessa de equivalência às referências.

Materiais: cinco scans CC0 do Poly Haven e um material cerâmico procedural CC0 da TextureCan. As licenças das fontes estão em `public/fonts/licenses/`.