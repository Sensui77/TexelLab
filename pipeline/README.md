# TexelLab 2.1

Pipeline reprodutível de ilustração de materiais. Requer Node.js 20.19+ e Sharp.

## Executar

Descompacte o ZIP e execute `npm install sharp`. Use `node cli.mjs --help` para ver todas as opções.

```sh
node cli.mjs --input tijolo.jpg --height altura.jpg --preset brick --size 256 --simplify 72 --relief 48 --dither 18 --out resultado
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
| `grain`, `grainAxis` | `--grain`, `--grain-axis` | 0..100, auto/x/y | Janela até 5× mais longa na fibra e até 5× mais curta no eixo oposto. |
| `relief` | `--relief` | 0..100 | Luz nas quinas do mapa de altura. |
| `grout` | `--grout` | 0..100 | Linha de rejunte e encaixe de borda. |
| `dither` | `--dither` | 0..100 | Largura da trama Bayer entre tons vizinhos. |
| `seamless` | `--seamless` | sim/não | Aproxima as bordas opostas. |

Todos os estágios da 2.1 são ignorados em zero: uma receita 2.0 gera exatamente os pixels da 2.0.

## Etapas

1. **Preparação.** Recorte quadrado (1×, 2× ou 4×), amostragem em 2× e tratamento periódico das vizinhanças. Em padrões densos, como um azulejo 8 × 8 ou uma parede com muitas fiadas, reduzir só um bloco de 2 × 2 peças para 64 ou 128 px dá a leitura graúda de pixel art. O Delight divide a luminosidade por sua versão de baixa frequência com ganho limitado: até 55 só o expoente cresce, acima disso o raio cai de 1/12 para 1/24 do lado e alcança um tijolo ou uma mancha isolada.
2. **Zona morta.** Uma grade bilateral periódica (x, y, luminosidade) estima a cor dominante de cada região sem misturar um descascado com a parede ao redor. A distância entre o pixel suavizado e essa cor, em OKLab e na altura, decide: abaixo do limiar o pixel colapsa nela, acima do dobro mantém seu valor. A faixa de tons passa a ser calibrada antes do achatamento, para a cor dominante manter seu lugar na rampa, e o eixo de tons é ajustado para que cada moda populosa caia no centro de um tom. Dentro de uma área calma o relevo é atenuado.
3. **Formas.** Um filtro de Kuwahara compara quatro regiões em OKLab. A variância é ponderada pela distância à cor central para não substituir uma forma fina pelo fundo ao redor. Com `grain`, as regiões são retângulos alongados no eixo em que a luminosidade menos varia. No azulejo, uma janela menor e maior fidelidade ao centro preservam o desenho impresso.
4. **Cor.** Os percentis 2,5 e 97,5 calibram a faixa útil, sem impor uma quantidade igual de pixels por tom. Musgo e pedra, ou metal e ferrugem, podem usar duas sub-rampas. Os outros materiais usam rampas com sombras, meios-tons e luzes escolhidos para sua superfície.
5. **Volume.** A derivada direcional da altura só atua em bordas com inclinação suficiente. Uma comparação multiescala escurece concavidades. Não se aplica bevel a cada mudança de cor.
6. **Rejunte.** Sobre o campo de tons, antes de quantizar. Primeiro a linha: a média ao longo de cada direção encontra vales de até dois pixels de largura, o primeiro pixel do vale vira um tom inteiro mais escuro e os vizinhos voltam para a face a que pertencem. Histerese mantém a linha contínua; marcas curtas, como a ponta de um triângulo, são descartadas. Depois o encaixe: um pixel no meio de uma rampa íngreme vai para o lado mais próximo, e o empate vai para o rejunte.
7. **Limpeza e dithering.** Remover ilhas isoladas antes da trama preserva o padrão Bayer 4x4. A trama só mistura os dois tons contíguos perto de uma fronteira de quantização. Não há ruído aleatório adicionado, e a linha de rejunte fica fora da limpeza e da trama.
8. **Entrega.** PNG limitado à paleta, ampliação nearest 4x, mosaico 3x3, paleta GPL e receita JSON.

## Emendas

Os seis materiais de origem são texturas repetíveis. Filtros periódicos não tornam uma fotografia originalmente descontínua automaticamente contínua. Um recorte 2× ou 4× só repete sozinho quando contém um número inteiro de peças do padrão: o azulejo 8 × 8 repete em qualquer posição, uma parede de tijolos em amarração precisa de um número par de fiadas. `--seamless` aproxima as bordas em uma faixa de 6% e iguala seus pixels extremos. Isso pode criar duplicações ou desalinhar desenhos: sempre inspecione o mosaico. O teste de mosaico garante que as nove cópias são idênticas, não que toda emenda é imperceptível.

## Retoque e Godot

Importe a GPL no Aseprite ou no Krita. Pinte em uma camada nova: quebre repetições, conecte pequenas formas e escolha as quinas importantes, em vez de contornar tudo. As referências são uma direção artística, não uma meta de cópia automática. Retoques manuais não foram usados para mascarar os resultados da coleção.

No Godot, use filtro Nearest, mipmaps desativados para a escala pixel-perfect pretendida e compressão Lossless. Evite reaplicar dithering de tela sobre uma textura já tramada. Para superfícies 3D vistas de longe, teste o nível de aliasing antes de desativar mipmaps globalmente.

## No navegador

`browser.mjs` decodifica com Canvas, aplica o mesmo recorte do CLI e chama o motor; `worker.mjs` executa isso fora da página. A redução inicial do Canvas não é idêntica à do Sharp, então alguns pixels podem diferir entre os dois.

## Verificação

Os seis resultados incluídos na coleção foram processados pelo motor e reabertos para conferir dimensões e cores exatas. Uma segunda execução conferiu determinismo. Cada pixel do mosaico foi comparado com o tile original. As seis receitas 2.0 foram reprocessadas e comparadas com os pixels da versão anterior. O relatório JSON contém os hashes SHA-256 dos PNGs da coleção. A qualidade estética e as emendas ainda exigem avaliação visual.

Fontes CC0: Poly Haven (cinco materiais) e TextureCan (azulejo Tiles 0097). Autores, URLs de origem e checksums ficam no `source.json` de cada material. Não há geração por IA nem chamadas a serviços de terceiros ao editar as texturas.
