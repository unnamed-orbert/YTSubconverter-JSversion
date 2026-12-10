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
| `Time` | cada letra passa pela paleta inteira depois de cantada | duração em ms (padrão 800) | um quadro por frame enquanto alguma letra muda: é o `\ytktFade` com várias cores |
| `Stretch` | a paleta inteira cobre o trecho já cantado: primeira letra = cor1, letra do cursor = última cor | — | um quadro por sílaba |
| `Trail` | a cor1 fica no cursor e as outras ficam para trás; o resto acumula a última cor | letras por cor (padrão 2) | um quadro por sílaba |

Os nomes dos modos são só em inglês, como os das outras tags (`Fade`, `Glitch`, `Cursor`). Um nome desconhecido
(por exemplo `Esticar`) é lido como cor inválida e a linha fica no modo padrão, `Time`.

Com `\ytktFade` na mesma linha (em qualquer ordem, no mesmo bloco ou em outro), os dois se combinam: a letra entra
vindo do `\2c` (cor e opacidade) em vez de trocar de uma vez. No `Time` a paleta começa no `\2c`; no `Stretch` e no
`Trail` a letra leva 500 ms do `\2c` até a cor dela (isso custa quadros, como o próprio `\ytktFade`). Os outros
tipos (`Glitch`, `Cursor`) continuam "o primeiro `\ytkt` da linha vale". `\ytktfade` e `\ytktgradient(...)` em
minúsculas também valem (o original ignorava `\ytktfade`).

Sem nenhuma cor válida, a linha se comporta como o karaokê simples.

Só a cor (RGB) do texto muda: a opacidade de `\fad`, `\alpha` e `\1a` continua valendo. Os `\t` de cor das
sílabas cantadas são substituídos pela paleta. Sombra e contorno ficam como no estilo.

Exemplo: `exemplos/karaoke-gradiente.ass` (os três modos com a mesma paleta) e o `.ytt` convertido. Nessa
demonstração, Stretch e Trail geram 13 a 14 quadros para duas linhas, e Time gera cerca de 70.
