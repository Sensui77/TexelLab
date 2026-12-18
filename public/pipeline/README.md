# TexelLab 2.3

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
node cli.mjs --input original.jpg --height height.jpg --recipe recipe.json --out reproducao
```

O mapa de altura é opcional e deve estar alinhado ao albedo. Sem ele, o relevo usa uma estimativa conservadora de estrutura tonal, não uma reconstrução 3D. Use o mesmo albedo de 1K e o mapa de altura indicados em `source.json` para reproduzir os seis exemplos.

## Parâmetros

| Receita | CLI | Faixa | Efeito |
| --- | --- | --- | --- |
| `size` | `--size` | 64, 128, 256, 512 | Lado do tile. A origem é lida em 2× esse tamanho. |
| `zoom`, `cropX`, `cropY` | `--zoom`, `--crop-x`, `--crop-y` | 1, 2, 4 e 0..1 | Bloco da origem que vira o tile: o lado inteiro, a metade ou um quarto. 0.5 centraliza. |
| `delight` | `--delight [n]` | 0..100 | Uniformização macro do brilho. Sem valor, 55 (o `true` da 2.0). |
| `calm` | `--calm` | 0..100 | Zona morta: limiar de 0 a 0,10 em OKLab abaixo do qual a superfície é achatada. |
| `simplify` | `--simplify` | 0..100 | Raio do Kuwahara. |
| `grain`, `grainAxis` | `--grain`, `--grain-axis` | 0..100, auto/x/y/local | Janela até 5× mais longa na fibra. Local acompanha a tangente de cada borda. |
| `relief` | `--relief` | 0..100 | Luz nas quinas do mapa de altura. |
| `ao` | `--ao` | 0..100 | Sombra macia nas concavidades, independente de relevo e rejunte. |
| `grout` | `--grout` | 0..100 | Linha de rejunte e encaixe de borda. |
| `strokes` | `--strokes` | 0..100 | Pinceladas curvas em duas escalas. Deposita pigmento inclusive com dithering em zero. |
| `ink` | `--ink` | 0..100 | Traço vivo: tinta de pressão e largura variáveis, com luz interrompida na quina. |
| `volume` | `--volume` | 0..100 | Volume por bloco: inclinação de luz e chanfro calculados dentro de cada peça. |
| `dither` | `--dither` | 0..100 | Largura da transição tramada entre tons vizinhos. Em zero, desliga também o carvão. |
| `brush` | `--brush` | 0..100 | Mistura do limiar Bayer (0) com a máscara de cerdas secas (100). |
| `palette` | `--colors` ou `--palette` | 8..16 | Redimensiona a rampa ou recebe as cores `#rrggbb` em ordem, separadas por vírgula e entre aspas. |
| `splitAt` | automático | 0 ou índice | Início da segunda sub-rampa, contando do zero. Ao editar pedra ou metal, o Inspector e o CLI gravam o índice para aproveitar também a última cor de uma paleta ímpar. Ausente ou zero mantém as duas metades truncadas da 2.1. |
| `seamless` | `--seamless` / `--no-seamless` | sim/não | Aproxima e iguala as bordas opostas. Ativo nos seis estudos. |

Para reproduzir uma receita, use `--recipe` e os arquivos de origem correspondentes. Os parâmetros explícitos da linha de comando têm prioridade. `strokes`, `ink` e `volume` ausentes ou em zero não executam os passes da 2.3. Os seis presets mantêm os demais valores da 2.2. Para a 2.0 e a 2.1, use o JSON da época: `brush`, `ao` e `splitAt` ausentes não herdam valores do preset atual. `grainAxis: "local"` só atua se `grain` for positivo.

## Etapas

1. **Preparação.** Recorte quadrado (1×, 2× ou 4×), amostragem em 2× e tratamento periódico das vizinhanças. Em padrões densos, como um azulejo 8 × 8 ou uma parede com muitas fiadas, reduzir só um bloco de 2 × 2 peças para 64 ou 128 px dá a leitura graúda de pixel art. O Delight divide a luminosidade por sua versão de baixa frequência com ganho limitado: até 55 só o expoente cresce, acima disso o raio cai de 1/12 para 1/24 do lado e alcança um tijolo ou uma mancha isolada.
2. **Zona morta.** Uma grade bilateral periódica (x, y, luminosidade) estima a cor dominante de cada região sem misturar um descascado com a parede ao redor. A distância entre o pixel suavizado e essa cor, em OKLab e na altura, decide: abaixo do limiar o pixel colapsa nela, acima do dobro mantém seu valor. A faixa de tons passa a ser calibrada antes do achatamento, para a cor dominante manter seu lugar na rampa, e o eixo de tons é ajustado para que cada moda populosa caia no centro de um tom. Dentro de uma área calma o relevo é atenuado.
3. **Formas.** O Kuwahara compara quatro regiões em OKLab. A variância é ponderada pela distância à cor central para não substituir uma forma fina pelo fundo ao redor. Auto detecta um eixo global, X e Y o fixam. Em Local, o autovetor de menor variação do tensor de estrutura dos três canais orienta cada janela. As quatro regiões giram com a tangente e alongam-se mais onde a direção é coerente. No azulejo, uma janela menor e maior fidelidade ao centro preservam o desenho impresso.
4. **Cor.** Os percentis 2,5 e 97,5 calibram a faixa útil, sem impor uma quantidade igual de pixels por tom. O editor aceita de 8 a 16 cores. Pedra/musgo e metal/ferrugem usam duas sub-rampas, com a cor extra na segunda se a quantidade for ímpar. Ao aumentar a rampa, o editor insere um tom no maior intervalo; ao reduzi-la, retira um tom interno. Os extremos de cada material são preservados. A GPL sempre inclui todas as cores, usadas ou não.
5. **Volume.** O relevo original continua usando a derivada direcional da altura e a comparação multiescala. A oclusão compara a altura suavizada com uma vizinhança maior de raio próximo de 1/28 do lado. Só a diferença positiva nas cavidades escurece a rampa. A sombra é suavizada e aplicada depois da detecção do rejunte, sem mexer na tinta de um pixel. Sem mapa, usa-se a luminosidade com ganho menor.
6. **Rejunte.** Sobre o campo de tons, antes de quantizar. Primeiro a linha: a média ao longo de cada direção encontra vales de até dois pixels de largura, o primeiro pixel do vale vira um tom inteiro mais escuro e os vizinhos voltam para a face a que pertencem. Histerese mantém a linha contínua; marcas curtas, como a ponta de um triângulo, são descartadas. Depois o encaixe: um pixel no meio de uma rampa íngreme vai para o lado mais próximo, e o empate vai para o rejunte.
7. **Volume por bloco.** O motor separa as faces pelos vãos, pelo rejunte e pelos saltos de altura. Uma busca nas quatro direções reencontra cada peça do outro lado da emenda. A distância da silhueta ao interior define o chanfro. A luz parte do alto à esquerda e recomeça no centro local de cada bloco. Tábuas que atravessam o tile inteiro não ganham uma emenda artificial no eixo contínuo. Em pedra, o motor confere a polaridade da altura pela relação com a luminosidade. Em tijolo sem mapa, compara picos e vales estreitos para reconhecer argamassa clara. Essas estimativas não são segmentação semântica.
8. **Pinceladas.** O pincel toma o tom da origem e percorre a tangente em duas direções, sem saltar quando o sinal do autovetor se inverte. A direção tem inércia, e o gesto termina ao encontrar um desnível, outra sub-rampa ou um rejunte. Primeiro entram pinceladas largas, depois marcas curtas com ponta afilada. A carga, as cerdas, a curvatura e a pressão variam com semente fixa. Cada marca é composta uma vez, pela maior cobertura de cada pixel. Com Veios em Auto, X ou Y, o eixo também orienta os gestos.
9. **Traço vivo.** A tinta segue máximos locais de contraste antes das pinceladas. Dois campos periódicos controlam a pressão e o desvio da ponta. O lado em sombra ganha peso, e pequenos reflexos quebrados aparecem na borda iluminada. Os três passes pintam no eixo de tons, preservando os limites de cada sub-rampa e o traço protegido de um pixel do rejunte.
10. **Limpeza e carvão.** Após a remoção de ilhas isoladas, a trama escolhe apenas entre os dois índices contíguos de uma transição. O carvão mistura o limiar Bayer 4×4 com ruído periódico de sementes fixas. Duas escalas de ruído são integradas de forma simétrica ao longo da tangente local, formando fios e feixes. Um grão mais fino interrompe as marcas secas. O carvão segue as bordas mesmo com Veios em zero. Não se interpola RGB no resultado e o traço de rejunte fica fora da trama.
11. **Entrega.** PNG limitado à paleta, ampliação nearest 4x, mosaico 3x3, paleta GPL e receita JSON.

## Emendas

Os filtros, o campo de tangentes e as duas grades de ruído dão a volta nas bordas do tile. `--seamless` aproxima as bordas em uma faixa de 6% e iguala os pixels extremos após a quantização. O teste confere as bordas opostas e cada pixel das nove cópias nos seis estudos. Em fotos e recortes, igualar os pixels não garante o alinhamento do desenho. Escolha um número inteiro de peças do padrão e inspecione o mosaico. Para preservar uma entrada que já se repete, experimente `--no-seamless`.

## Retoque e Godot

Importe a GPL no Aseprite ou no Krita. Pinte em uma camada nova: quebre repetições, conecte pequenas formas e escolha as quinas importantes, em vez de contornar tudo. As referências são uma direção artística, não uma meta de cópia automática. Retoques manuais não foram usados para mascarar os resultados da coleção.

No Godot, use filtro Nearest, mipmaps desativados para a escala pixel-perfect pretendida e compressão Lossless. Evite reaplicar dithering de tela sobre uma textura já tramada. Para superfícies 3D vistas de longe, teste o nível de aliasing antes de desativar mipmaps globalmente.

## No navegador

`browser.mjs` decodifica com Canvas, aplica o mesmo recorte do CLI e chama o motor; `worker.mjs` executa isso fora da página. A redução inicial do Canvas não é idêntica à do Sharp, então alguns pixels podem diferir entre os dois.

Em **Ajustes avançados > Carregar receita JSON**, abra o arquivo de uma edição do mesmo perfil de material. Receitas antigas com 4 a 7 tons preservam as cores originais. Para redimensionar uma paleta, escolha de 8 a 16 tons. Nos estudos incluídos, a correspondência exata com uma receita de referência recupera o PNG verificado sem nova reamostragem.

## Verificação

Os seis resultados incluídos na coleção foram reabertos para conferir dimensões e cores exatas. Uma segunda execução confere determinismo. `painting` no relatório indica quantos índices mudam ao desligar cada operação isoladamente. As 18 receitas de referência 2.0, 2.1 e 2.2 são reprocessadas com controles ausentes e zerados. Os testes comparam hashes SHA-256 das entradas, dos pixels RGBA e dos PNGs. Use as versões de Node e Sharp do projeto ao verificar os arquivos. A qualidade estética ainda exige avaliação visual.

Fontes CC0: Poly Haven (cinco materiais) e TextureCan (azulejo Tiles 0097). Autores, URLs de origem e checksums ficam no `source.json` de cada material. Não há geração por IA nem chamadas a serviços de terceiros ao editar as texturas.
