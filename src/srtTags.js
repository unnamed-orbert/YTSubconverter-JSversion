// Interpreta as tags de um .srt/.sbv que guarda tags do .ass ou do XML do .ytt (extensão do port).
//
// Um .srt que passou pelo YouTube (ou foi exportado de um .ytt/.ass) pode trazer no texto:
//   - tags do .ass: {\an8}, {\pos(x,y)}, {\c&H0000FF&}, {\b1}, {\fad(…)}…
//   - tags do .ytt/srv3: <ws id="1">, <wp id="2">, <p p="3">, <s p="3">, <pen id="3">
//   - tags HTML do .srt: <b>, <i>, <u>, <font color="#…">
// O YouTube mostra tudo isso como texto. Aqui o .srt vira um .ass: as tags do .ass ficam como estão, as tags HTML
// viram as equivalentes do .ass, e os ids do .ytt (que não têm definição no .srt, porque o <head> se perdeu) viram
// estilos com o mesmo nome (wp="2" -> estilo "wp2"), cópias do Default, para editar no Aegisub. Esse .ass passa pelo
// leitor .ass normal, então pode virar .ytt com os efeitos.

import { SbvDocument, SrtDocument } from './formats/srt.js';
import { decodeText } from './util/misc.js';

const PLAY_RES_X = 1280;
const PLAY_RES_Y = 720;
// Branco com a caixa preta semitransparente do YouTube (a mesma cor de fundo que o leitor .srt usa).
const STYLE_FIELDS = 'Roboto,38,&H00FFFFFF,&H000000FF,&H3F080808,&H3F080808,0,0,0,0,100,100,0,0,3,2,0,2,10,10,10,1';

const XML_TAG = /<\/?(ws|wp|p|s|pen)\b([^<>]*)>/gi;
const HTML_TAG = /<(\/?)(b|i|u|font)\b([^<>]*)>/gi;
const ANY_TAG = /<\/?[a-z][^<>]*>|\{\\[^{}]*\}/i;

/** Diz se o texto de um .srt/.sbv tem tags do .ass ou do .ytt (ou HTML) que valem a pena interpretar. */
export function hasSrtTags(content) {
  return ANY_TAG.test(decodeText(content));
}

/**
 * Monta um .ass a partir de um .srt/.sbv com tags.
 * @param {string | Uint8Array} content
 * @param {'.srt' | '.sbv'} [format]
 * @returns {string} o texto do .ass
 */
export function srtTagsToAss(content, format = '.srt') {
  const doc = format === '.sbv' ? SbvDocument.parse(content, { raw: true }) : SrtDocument.parse(content, { raw: true });
  const styles = new Set();
  const events = doc.lines.map((line) => {
    const { text, style } = convertText(line.text);
    styles.add(style);
    return `Dialogue: 0,${assTime(line.start)},${assTime(line.end)},${style},,0,0,0,,${text}`;
  });
  styles.delete('Default');
  return [
    '[Script Info]',
    '; Gerado pelo YTSubConverter (JS) a partir de um .srt/.sbv com tags',
    'ScriptType: v4.00+',
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    `PlayResX: ${PLAY_RES_X}`,
    `PlayResY: ${PLAY_RES_Y}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${STYLE_FIELDS}`,
    ...[...styles].sort().map((name) => `Style: ${name},${STYLE_FIELDS}`),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\r\n');
}

/**
 * Converte o texto de uma entrada: tags HTML -> tags .ass, tags do .ytt -> nome do estilo.
 * @returns {{text: string, style: string}}
 */
export function convertText(text) {
  // Ids do .ytt: o primeiro de cada tipo dá o estilo (wp2, ws1, p3 -> "wp2-ws1-p3").
  const ids = {};
  text = text.replace(XML_TAG, (tag, name, attrs) => {
    name = name.toLowerCase();
    const id = /\b(?:id|p)\s*=\s*["']?(\d+)/i.exec(attrs)?.[1];
    if (id != null && !tag.startsWith('</')) {
      const key = name === 's' || name === 'pen' ? 'p' : name;
      ids[key] ??= id;
    }
    return '';
  });
  const style = ['wp', 'ws', 'p'].filter((k) => ids[k] != null).map((k) => `${k}${ids[k]}`).join('-') || 'Default';

  // Tags HTML -> .ass. A cor fechada volta para a anterior (ou para a do estilo).
  const colors = [];
  text = text.replace(HTML_TAG, (_, closing, name, attrs) => {
    name = name.toLowerCase();
    if (name !== 'font') return `{\\${name}${closing ? 0 : 1}}`;
    if (closing) {
      colors.pop();
      return colors.length ? `{\\c${colors[colors.length - 1]}}` : '{\\c}';
    }
    const color = fontColor(attrs);
    if (!color) return '';
    colors.push(color);
    return `{\\c${color}}`;
  });

  // Blocos {…} seguidos viram um só; quebras de linha viram \N.
  text = text.replace(/\}\{/g, '').replace(/\r?\n/g, '\\N');
  return { text, style };
}

function fontColor(attrs) {
  const m = /color\s*=\s*["']?\s*#?([0-9a-f]{6}|[0-9a-f]{3})\b/i.exec(attrs);
  if (!m) return null;
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return `&H${hex.slice(4, 6)}${hex.slice(2, 4)}${hex.slice(0, 2)}&`.toUpperCase();
}

function assTime(ms) {
  const cs = Math.round(ms / 10);
  const h = Math.floor(cs / 360000);
  const m = Math.floor(cs / 6000) % 60;
  const s = Math.floor(cs / 100) % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}
