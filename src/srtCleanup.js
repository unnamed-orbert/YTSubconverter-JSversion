// Limpeza de .srt/.sbv que passaram pelo editor de legendas do YouTube (extensão do port, não existe no original).
//
// Quando uma legenda com estilos (.ytt/.srv3) é aberta e salva no editor do YouTube Studio, ou baixada de volta
// como .srt, o texto costuma vir com restos do formato do YouTube e de outros editores no meio das falas:
// tags de janela (<ws>), de posição (<wp>, {\an8}, {\pos(x,y)}, "X1:… Y1:…" depois dos tempos) e de estilo
// (<font>, <b>, <i>, <pen>, {\c&H…&}, …). Além de linhas repetidas quadro a quadro (ver dedup.js).
//
// As funções abaixo trabalham no texto cru do arquivo, antes da leitura, para o leitor não transformar essas tags
// em formatação. Cada grupo pode ser removido separadamente.

/** Tags ASS ({\...}) que só mexem na posição/alinhamento. */
const POSITION_OVERRIDES = /^(an\d|a\d+|pos\s*\(|move\s*\(|org\s*\()/i;

// Coordenadas no fim da linha de tempo (formato SubRip estendido): "00:00:01,000 --> 00:00:02,000 X1:10 X2:20 Y1:30 Y2:40"
const SRT_COORDS = /^(\s*\d+:\d+:\d+[.,]\d+\s*-->\s*\d+:\d+:\d+[.,]\d+)[ \t]+[XY]\d\s*:.*$/gim;
const WP_TAGS = /<\/?wp\b[^<>]*>/gi;
const WS_TAGS = /<\/?ws\b[^<>]*>/gi;
const STYLE_TAGS = /<\/?(b|i|u|s|font|pen|span|c|ruby|rt|rp)\b[^<>]*>|<\/?c\.[\w.-]+>/gi;
const OVERRIDE_BLOCK = /\{(\\[^{}]*)\}/g;

/**
 * @typedef {{positions?: boolean, windowStyles?: boolean, styles?: boolean}} SrtCleanupOptions
 * positions: posição/alinhamento; windowStyles: estilos da janela (<ws>); styles: cor, negrito, fonte…
 */

/** Diz se alguma limpeza foi pedida. */
export function hasSrtCleanup(options) {
  return !!(options && (options.positions || options.windowStyles || options.styles));
}

/**
 * Tira as tags pedidas do texto de um .srt/.sbv.
 * @param {string} text conteúdo do arquivo
 * @param {SrtCleanupOptions} options
 * @returns {{text: string, removed: {positions: number, windowStyles: number, styles: number}}}
 */
export function cleanSrtText(text, { positions = false, windowStyles = false, styles = false } = {}) {
  const removed = { positions: 0, windowStyles: 0, styles: 0 };
  const strip = (regex, key, replacement = '') => {
    text = text.replace(regex, (...m) => {
      removed[key]++;
      return typeof replacement === 'function' ? replacement(...m) : replacement;
    });
  };

  if (positions) {
    strip(SRT_COORDS, 'positions', (_, times) => times);
    strip(WP_TAGS, 'positions');
  }
  if (windowStyles) strip(WS_TAGS, 'windowStyles');
  if (styles) strip(STYLE_TAGS, 'styles');

  // Blocos {\...} do .ass: separa as tags de posição das de estilo e tira só o que foi pedido.
  if (positions || styles) {
    text = text.replace(OVERRIDE_BLOCK, (block, body) => {
      const tags = body.split('\\').filter((tag) => tag.trim() !== '');
      const kept = tags.filter((tag) => {
        const isPosition = POSITION_OVERRIDES.test(tag.trim());
        const remove = isPosition ? positions : styles;
        if (remove) removed[isPosition ? 'positions' : 'styles']++;
        return !remove;
      });
      if (kept.length === tags.length) return block;
      return kept.length ? `{\\${kept.join('\\')}}` : '';
    });
  }

  // As tags tiradas costumam deixar espaços sobrando no começo/fim das linhas de texto.
  if (removed.positions || removed.windowStyles || removed.styles) {
    text = text.replace(/[ \t]+(\r?\n)/g, '$1').replace(/(^|\n)[ \t]+(?=\S)/g, '$1');
  }
  return { text, removed };
}
