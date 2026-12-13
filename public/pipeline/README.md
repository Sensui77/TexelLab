# TexelLab 2.0

Pipeline reprodutível de ilustração de materiais. Requer Node.js 20.19+ e Sharp.

## Executar

Descompacte o ZIP e execute `npm install sharp`. Use `node cli.mjs --help` para ver todas as opções.

```sh
node cli.mjs --input tijolo.jpg --height altura.jpg --preset brick --size 256 --simplify 72 --relief 48 --dither 18 --out resultado
node cli.mjs --input fotografia.jpg --preset wood --delight --seamless --out madeira
node cli.mjs --input original.jpg --height height.jpg --recipe recipe.json --out reproducao
```

O mapa de altura é opcional e deve estar alinhado ao albedo. Sem ele, o relevo usa uma estimativa conservadora de estrutura tonal, não uma reconstrução 3D. A imagem é recortada no centro antes do processamento. Use o mesmo albedo de 1K e o mapa de altura indicados em `source.json` para reproduzir os seis exemplos.

## Mudanças em relação à posterização da luminosidade

1. Preparação: recorte quadrado, amostragem em 2x e tratamento periódico das vizinhanças. A compensação de luz é opcional e limitada para não apagar manchas do material. Albedos de escaneamento não recebem uma segunda correção por padrão.
2. Formas: um filtro de Kuwahara compara quatro regiões em OKLab. A variância é ponderada pela distância à cor central para não substituir uma forma fina pelo fundo ao redor. A janela acompanha a resolução e a simplificação. No azulejo, uma janela menor e maior fidelidade ao centro preservam o desenho impresso.
3. Cor: os percentis 2,5 e 97,5 calibram a faixa útil, sem impor uma quantidade igual de pixels por tom. Musgo e pedra, ou metal e ferrugem, podem usar duas sub-rampas. Os outros materiais usam rampas com sombras, meios-tons e luzes escolhidos para sua superfície.
4. Volume: a derivada direcional da altura só atua em bordas com inclinação suficiente. Uma comparação multiescala escurece concavidades. Não se aplica bevel a cada mudança de cor.
5. Limpeza e dithering: remover ilhas isoladas antes da trama preserva o padrão Bayer 4x4. A trama só mistura os dois tons contíguos perto de uma fronteira de quantização. Não há ruído aleatório adicionado.
6. Entrega: PNG limitado à paleta, ampliação nearest 4x, mosaico 3x3, paleta GPL e receita JSON.

## Emendas

Os seis materiais de origem são texturas repetíveis. Filtros periódicos não tornam uma fotografia originalmente descontínua automaticamente contínua. `--seamless` aproxima as bordas em uma faixa de 6% e iguala seus pixels extremos. Isso pode criar duplicações ou desalinhar desenhos: sempre inspecione o mosaico. O teste de mosaico garante que as nove cópias são idênticas, não que toda emenda é imperceptível.

## Retoque e Godot

Importe a GPL no Aseprite ou no Krita. Pinte em uma camada nova: quebre repetições, conecte pequenas formas e escolha as quinas importantes, em vez de contornar tudo. As referências são uma direção artística, não uma meta de cópia automática. Retoques manuais não foram usados para mascarar os resultados da coleção.

No Godot, use filtro Nearest, mipmaps desativados para a escala pixel-perfect pretendida e compressão Lossless. Evite reaplicar dithering de tela sobre uma textura já tramada. Para superfícies 3D vistas de longe, teste o nível de aliasing antes de desativar mipmaps globalmente.

## Verificação

Os seis resultados incluídos na coleção foram processados pelo motor e reabertos para conferir dimensões e cores exatas. Uma segunda execução conferiu determinismo. Cada pixel do mosaico foi comparado com o tile original. O relatório JSON contém os hashes SHA-256 dos PNGs da coleção. A qualidade estética e as emendas ainda exigem avaliação visual.

Fontes CC0: Poly Haven (cinco materiais) e TextureCan (azulejo Tiles 0097). Autores, URLs de origem e checksums ficam no `source.json` de cada material. Não há geração por IA nem chamadas a serviços de terceiros ao editar as texturas.