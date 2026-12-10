# Karaokê em gradiente (`\ytktGradient`)

Extensão do port, a partir de um conceito do Carlos: "usar o tempo do karaokê para empurrar as cores pelo
próprio tempo do efeito". É mais um tipo de `\ytkt`, ao lado de `Fade`, `Glitch` e `Cursor`
(`src/formats/ass/karaokeTypes.js`, classe `GradientKaraokeType`).

```
\ytktGradient(modo,[número],cor1,cor2,...)
\ytkt(Gradient,modo,[número],cor1,cor2,...)
```

As cores são `&HBBGGRR&`, como no `\c`. O texto ainda não cantado continua no `\2c`. As sílabas cantadas são
partidas em letras ("partir as palavras até completar a janela de cores"), e cada letra recebe uma cor da paleta.

| Modo | O que faz | Número | Custo no .ytt |
|---|---|---|---|
| `Tempo` (`Time`) | cada letra passa pela paleta inteira depois de cantada | duração em ms (padrão 800) | um quadro por frame enquanto alguma letra muda: é o `\ytktFade` com várias cores |
| `Esticar` (`Stretch`) | a paleta inteira cobre o trecho já cantado: primeira letra = cor1, letra do cursor = última cor | — | um quadro por sílaba |
| `Rastro` (`Trail`) | a cor1 fica no cursor e as outras ficam para trás; o resto acumula a última cor | letras por cor (padrão 2) | um quadro por sílaba |

Sem nenhuma cor válida, a linha se comporta como o karaokê simples.

Só a cor (RGB) do texto muda: a opacidade de `\fad`, `\alpha` e `\1a` continua valendo. Os `\t` de cor das
sílabas cantadas são substituídos pela paleta. Sombra e contorno ficam como no estilo.

Exemplo: `exemplos/karaoke-gradiente.ass` (os três modos com a mesma paleta) e o `.ytt` convertido. Nessa
demonstração, Esticar e Rastro geram 13 a 14 quadros para duas linhas, e Tempo gera cerca de 70.
