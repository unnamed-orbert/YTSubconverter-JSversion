// Leitura e escrita de TTML (Timed Text Markup Language, W3C), também chamado de DFXP.
//
// Não existe no YTSubConverter original. O YouTube serve a legenda em TTML em /api/timedtext?fmt=ttml, e é um
// formato comum em serviços de streaming. É uma gambiarra em cima do .ytt: o YouTube joga fora posição de cada
// linha, sombras/contorno, karaokê e tamanho, e deixa só as cores, negrito/itálico e os truques invisíveis do
// escritor (espaços de preenchimento entre zwsp, cópias de cada linha para as camadas de sombra).
//
// Leitura: como no json3, o TTML é traduzido para srv3 e lido pelo leitor de .ytt, que já desfaz os truques do
// escritor. Assim a correção de duplicação, o preview e a recuperação de tags funcionam igual.
//   - estilos: <style> do <head> (com referências a outros estilos), atributos tts:* direto no elemento e herança
//     body > div > p > span;
//   - tts:color / tts:opacity -> fc/fo; tts:backgroundColor -> bc/bo (preto opaco, que é como o YouTube escreve a
//     caixa padrão, vira a caixa padrão do .ytt; sem fundo fica sem caixa, que é o padrão do TTML);
//   - fontWeight/fontStyle/textDecoration -> b/i/u; fontFamily -> fs; fontSize -> sz (relativo ao tamanho mais comum
//     das linhas); textOutline -> contorno (et=3), textShadow -> sombra (et=4);
//   - região (tts:origin/extent, displayAlign, textAlign) -> <wp> com a âncora; a região padrão (embaixo, no
//     centro) fica sem <wp>, na posição padrão do YouTube;
//   - tempos: relógio (00:01:02.500, 00:01:02:15 com quadros) e deslocamento (1.5s, 1500ms, 90f, 1000t); begin de um
//     <span> vira o tempo de karaokê do trecho (t do <s>);
//   - TTML do YouTube feito de um .ytt do YTSubConverter (perfil sdp-us e o preenchimento entre zwsp): texto preto
//     puro vira invisível, porque o YouTube perde a opacidade e esse preto é o texto escondido do escritor (fo=0);
//   - <p> idênticos ao anterior (mesmo tempo, posição e trechos) são descartados: no TTML do YouTube cada camada de
//     sombra do .ytt vira uma cópia igual, que só somaria opacidade.
//
// Escrita: TTML 1 com os estilos de cada trecho direto nos <span> (cor e fundo com transparência #RRGGBBAA,
// negrito/itálico/sublinhado, fonte, tamanho), uma região por posição e begin nos trechos de karaokê. O contorno
// sai em tts:textOutline; as outras sombras em tts:textShadow (TTML 2, ignorado por quem só lê TTML 1). Ruby sai
// como tts:ruby (TTML 2).

import { AnchorPoint, RubyPart, ShadowType } from '../enums.js';
import { decodeText, AnchorPointUtil } from '../util/misc.js';
import { parseXml, XmlNodeType } from '../util/xml.js';
import { YttDocument, getAnchorPointId, getFontStyleId, getYouTubeFontScale } from './ytt.js';
import { MessageError, errorDetail } from '../messages.js';

export class TtmlDocument extends YttDocument {
  /** @param {import('./subtitleDocument.js').SubtitleDocument} [doc] */
  constructor(doc) {
    super(doc);
    /** xml:lang do arquivo lido (o escritor repete). */
    this.language = doc?.language ?? '';
  }

  /**
   * Lê um arquivo .ttml/.dfxp.
   * @param {string | Uint8Array} content
   * @param {{raw?: boolean}} [options]
   * @returns {TtmlDocument}
   */
  static parse(content, { raw = false } = {}) {
    const doc = new TtmlDocument();
    const { srv3, language } = ttmlToSrv3Info(decodeText(content));
    doc.load(srv3, { raw });
    doc.language = language;
    return doc;
  }

  /**
   * No TTML as falas simultâneas na mesma região ficam empilhadas (o YouTube também joga fora a posição de cada
   * linha ao servir o TTML). A correção de duplicação trata o documento como um .srt (ver fixMassiveDuplication).
   */
  get stackedLines() {
    return true;
  }

  /**
   * Escreve o documento em TTML.
   * @param {{bom?: boolean}} [options]
   * @returns {string}
   */
  save({ bom = false } = {}) {
    return (bom ? '﻿' : '') + writeTtml(this);
  }
}

/** Diz se o texto parece um TTML/DFXP (XML cuja raiz é <tt>, com ou sem prefixo). */
export function looksLikeTtml(text) {
  return /^\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<([A-Za-z_][\w.-]*:)?tt[\s>]/.test(text);
}

// ---------------------------------------------------------------- leitura

const DEFAULT_FRAME_RATE = 30;
/** Espaço de preenchimento do escritor de .ytt (zwsp, espaço, zwsp). */
const YTSC_PADDING = '\u200b \u200b';
/** Cor do zwsp de preenchimento do escritor de .ytt (fc #A0AAB4 com fo=0). */
const YTSC_HIDDEN_COLOR = '#A0AAB4';
const DEFAULT_CELL_RESOLUTION = [32, 15];
const DEFAULT_EXTENT = [1280, 720];

const NAMED_COLORS = {
  transparent: [0, 0, 0, 0], black: [0, 0, 0, 255], silver: [192, 192, 192, 255], gray: [128, 128, 128, 255],
  white: [255, 255, 255, 255], maroon: [128, 0, 0, 255], red: [255, 0, 0, 255], purple: [128, 0, 128, 255],
  fuchsia: [255, 0, 255, 255], magenta: [255, 0, 255, 255], green: [0, 128, 0, 255], lime: [0, 255, 0, 255],
  olive: [128, 128, 0, 255], yellow: [255, 255, 0, 255], navy: [0, 0, 128, 255], blue: [0, 0, 255, 255],
  teal: [0, 128, 128, 255], aqua: [0, 255, 255, 255], cyan: [0, 255, 255, 255],
};

/** Família genérica do TTML -> fs do .ytt. */
const GENERIC_FONTS = {
  monospaceserif: 1, monospace: 3, monospacesansserif: 3, proportionalserif: 2, serif: 2,
  proportionalsansserif: 4, sansserif: 4, default: 4, casual: 5, cursive: 6, smallcaps: 7,
};

// Propriedades de estilo que passam de pai para filho. backgroundColor não é herdado no TTML, mas o fundo do <p>
// fica atrás do texto todo, então para o .ytt dá no mesmo que cada trecho ter a cor.
const STYLE_PROPS = [
  'color', 'backgroundColor', 'opacity', 'fontWeight', 'fontStyle', 'textDecoration', 'fontFamily', 'fontSize',
  'textOutline', 'textShadow', 'textAlign', 'displayAlign', 'origin', 'extent', 'visibility', 'display',
];

/**
 * Converte um TTML para o XML srv3 equivalente.
 * @param {string} text
 * @returns {string}
 */
export function ttmlToSrv3(text) {
  return ttmlToSrv3Info(text).srv3;
}

function ttmlToSrv3Info(text) {
  let root;
  try {
    root = parseXml(text.replace(/<!DOCTYPE[^>]*>/i, ''));
  } catch (err) {
    throw new MessageError('errTtmlInvalid', { detail: errorDetail(err) });
  }
  if (root.localName !== 'tt') throw new MessageError('errTtmlRoot');

  const ctx = {
    frameRate: Number(attr(root, 'frameRate')) || DEFAULT_FRAME_RATE,
    subFrameRate: Number(attr(root, 'subFrameRate')) || 1,
    tickRate: Number(attr(root, 'tickRate')) || 0,
    cellResolution: parsePair(attr(root, 'cellResolution'), Number) ?? DEFAULT_CELL_RESOLUTION,
    extent: parseRootExtent(attr(root, 'extent', true)),
    styles: new Map(),
    regions: new Map(),
  };
  const multiplier = parsePair(attr(root, 'frameRateMultiplier'), Number);
  if (multiplier && multiplier[1]) ctx.frameRate = (ctx.frameRate * multiplier[0]) / multiplier[1];
  if (!ctx.tickRate) ctx.tickRate = attr(root, 'frameRate') ? ctx.frameRate * ctx.subFrameRate : 1;

  const head = child(root, 'head');
  const styling = head && child(head, 'styling');
  const layout = head && child(head, 'layout');
  for (const s of styling?.children.filter((e) => e.localName === 'style') ?? []) {
    const id = s.getAttribute('xml:id');
    if (id) ctx.styles.set(id, s);
  }
  for (const r of layout?.children.filter((e) => e.localName === 'region') ?? []) {
    const id = r.getAttribute('xml:id');
    if (id) ctx.regions.set(id, r);
  }

  const body = child(root, 'body');
  // TTML que o YouTube gerou de um .ytt do YTSubConverter: perfil sdp-us e o preenchimento entre zwsp do escritor.
  // O YouTube joga fora a opacidade, e o texto invisível (que o escritor deixa preto com fo=0: letras que ainda não
  // apareceram, cópias do Android) viraria texto preto visível. Nesse caso preto puro volta a ser invisível.
  const hiddenBlack = /sdp-us/.test(attr(root, 'profile') ?? '') && text.includes(YTSC_PADDING);
  const paragraphs = [];
  if (body) collectParagraphs(ctx, body, { style: {}, region: null, begin: 0, end: Infinity }, paragraphs);

  // Tamanho de referência (100%): o mais comum entre as linhas.
  const sizeCount = new Map();
  for (const p of paragraphs) {
    const key = p.fontSize ?? 'none';
    sizeCount.set(key, (sizeCount.get(key) ?? 0) + 1);
  }
  const referenceSize = [...sizeCount].sort((a, b) => b[1] - a[1])[0]?.[0];
  const baseSize = typeof referenceSize === 'number' ? referenceSize : null;

  const pens = new KeyedList();
  const positions = new KeyedList();
  const out = [];
  const seen = new Set();
  for (const p of paragraphs) {
    if (!(p.end > p.begin)) continue;
    const segs = p.segments.map((seg) => ({ ...seg, pen: pens.idOf(penAttributes(seg.style, baseSize, hiddenBlack)) }));
    const wp = windowPosition(p);
    const wpId = wp ? positions.idOf(wp) : null;
    const key = JSON.stringify([p.begin, p.end, wpId, segs.map((s) => [s.text, s.pen, s.offset])]);
    if (seen.has(key)) continue;
    seen.add(key);

    const t = Math.round(p.begin);
    const d = Math.round(p.end) - t;
    let s = `<p t="${t}" d="${d}"${wpId != null ? ` wp="${wpId}"` : ''}>`;
    for (const seg of segs) s += `<s p="${seg.pen}"${seg.offset > 0 ? ` t="${Math.round(seg.offset)}"` : ''}>${escapeText(seg.text)}</s>`;
    out.push(s + '</p>');
  }

  const headOut = [];
  pens.items.forEach((a, id) => headOut.push(`<pen id="${id}"${a}/>`));
  positions.items.forEach((a, id) => headOut.push(`<wp id="${id}"${a}/>`));
  const srv3 = `<?xml version="1.0" encoding="utf-8"?><timedtext format="3"><head>${headOut.join('')}</head><body>${out.join('')}</body></timedtext>`;
  return { srv3, language: root.getAttribute('xml:lang') ?? '' };
}

class KeyedList {
  constructor() {
    this.items = [];
    this.ids = new Map();
  }

  idOf(key) {
    let id = this.ids.get(key);
    if (id === undefined) {
      id = this.items.length;
      this.items.push(key);
      this.ids.set(key, id);
    }
    return id;
  }
}

function child(elem, localName) {
  return elem.children.find((e) => e.localName === localName) ?? null;
}

/** Atributo pelo nome local, com qualquer prefixo (tts:color, ttp:frameRate…). Sem prefixo só se noPrefixOk. */
function attr(elem, localName, noPrefixOk = false) {
  for (const [name, value] of elem.attributes) {
    const colon = name.indexOf(':');
    if (colon < 0) {
      if (noPrefixOk && name === localName) return value;
      continue;
    }
    if (name.slice(colon + 1) === localName && name.slice(0, colon) !== 'xml' && name.slice(0, colon) !== 'xmlns') return value;
  }
  return null;
}

/** Estilo de um elemento: estilos referenciados (style="a b") e depois os atributos tts:* dele. */
function ownStyle(ctx, elem, seen = new Set()) {
  const style = {};
  for (const id of (elem.getAttribute('style') ?? '').split(/\s+/).filter(Boolean)) {
    const ref = ctx.styles.get(id);
    if (!ref || seen.has(id)) continue;
    seen.add(id);
    Object.assign(style, ownStyle(ctx, ref, seen));
  }
  for (const prop of STYLE_PROPS) {
    const value = attr(elem, prop);
    if (value != null) style[prop] = value;
  }
  return style;
}

function inherit(ctx, parent, elem) {
  const own = ownStyle(ctx, elem);
  const style = { ...parent.style };
  // Tamanho em porcentagem é relativo ao do pai.
  for (const [k, v] of Object.entries(own)) {
    if (k === 'fontSize') style.fontSize = resolveFontSize(ctx, v, parent.style.fontSize);
    else if (k === 'opacity') style.opacity = clamp01(Number(v)) * (parent.style.opacity ?? 1);
    else style[k] = v;
  }
  const regionId = elem.getAttribute('region');
  const region = regionId ? ctx.regions.get(regionId) ?? null : parent.region;

  const beginAttr = elem.getAttribute('begin');
  const endAttr = elem.getAttribute('end');
  const durAttr = elem.getAttribute('dur');
  const begin = parent.begin + (beginAttr != null ? parseTime(ctx, beginAttr) : 0);
  let end = parent.end;
  if (endAttr != null) end = Math.min(end, parent.begin + parseTime(ctx, endAttr));
  else if (durAttr != null) end = Math.min(end, begin + parseTime(ctx, durAttr));
  return { style, region, begin, end };
}

function collectParagraphs(ctx, elem, parent, out) {
  const scope = inherit(ctx, parent, elem);
  for (const c of elem.children) {
    if (c.localName === 'div') collectParagraphs(ctx, c, scope, out);
    else if (c.localName === 'p') out.push(readParagraph(ctx, c, scope));
  }
}

function readParagraph(ctx, elem, parent) {
  const scope = inherit(ctx, parent, elem);
  // O estilo da região vale como base do <p> (o que o <p> e os <span> definem vence).
  if (scope.region) {
    const regionStyle = ownStyle(ctx, scope.region);
    scope.style = { ...regionStyle, ...scope.style };
    if (regionStyle.fontSize != null && parent.style.fontSize == null && ownStyle(ctx, elem).fontSize == null)
      scope.style.fontSize = resolveFontSize(ctx, regionStyle.fontSize, null);
  }
  const preserve = (elem.getAttribute('xml:space') ?? parent.space) === 'preserve';
  const segments = [];
  readContent(ctx, elem, scope, scope.begin, preserve, segments);
  collapseSpaces(segments, preserve);
  return {
    begin: scope.begin,
    end: Number.isFinite(scope.end) ? scope.end : scope.begin + 5000,
    style: scope.style,
    region: scope.region,
    fontSize: scope.style.fontSize ?? null,
    regionStyle: scope.region ? ownStyle(ctx, scope.region) : {},
    ctx,
    segments: segments.filter((s, i) => s.text !== '' || i === 0),
  };
}

function readContent(ctx, elem, scope, lineBegin, preserve, out) {
  for (const node of elem.childNodes) {
    if (node.nodeType === XmlNodeType.Element) {
      if (node.localName === 'br') {
        out.push({ text: '\n', style: scope.style, offset: scope.begin - lineBegin, br: true });
      } else if (node.localName === 'span') {
        const inner = inherit(ctx, scope, node);
        if (inner.style.display === 'none' || inner.style.visibility === 'hidden') continue;
        if (inner.end <= inner.begin) continue;
        const space = node.getAttribute('xml:space');
        readContent(ctx, node, inner, lineBegin, space ? space === 'preserve' : preserve, out);
      }
    } else if (node.nodeType !== XmlNodeType.Comment && node.nodeType !== XmlNodeType.ProcessingInstruction) {
      out.push({ text: node.value, style: scope.style, offset: scope.begin - lineBegin, preserve });
    }
  }
}

/** xml:space="default": cada sequência de espaços/quebras do arquivo vira um espaço, e some no começo/fim de linha. */
function collapseSpaces(segments, preserve) {
  if (preserve) return;
  let atLineStart = true;
  for (const seg of segments) {
    if (seg.br) {
      atLineStart = true;
      continue;
    }
    if (seg.preserve) {
      atLineStart = false;
      continue;
    }
    seg.text = seg.text.replace(/[ \t\r\n]+/g, ' ');
    if (atLineStart) seg.text = seg.text.replace(/^ /, '');
    if (seg.text !== '') atLineStart = seg.text.endsWith(' ');
  }
  // Espaço antes de uma quebra ou no fim
  for (let i = segments.length - 1, lineEnd = true; i >= 0; i--) {
    const seg = segments[i];
    if (seg.br) {
      lineEnd = true;
      continue;
    }
    if (lineEnd && !seg.preserve) seg.text = seg.text.replace(/ $/, '');
    if (seg.text !== '') lineEnd = false;
  }
}

/** Expressão de tempo do TTML em ms. */
export function parseTime(ctx, value) {
  const v = value.trim();
  let m = /^(\d+):(\d{2}):(\d{2})(?:\.(\d+)|:(\d+)(?:\.(\d+))?)?$/.exec(v);
  if (m) {
    let s = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    if (m[4]) s += Number('0.' + m[4]);
    if (m[5]) s += (Number(m[5]) + (m[6] ? Number(m[6]) / ctx.subFrameRate : 0)) / ctx.frameRate;
    return s * 1000;
  }
  m = /^(\d+(?:\.\d+)?)(h|ms|m|s|f|t)$/.exec(v);
  if (m) {
    const n = Number(m[1]);
    switch (m[2]) {
      case 'h': return n * 3600000;
      case 'm': return n * 60000;
      case 's': return n * 1000;
      case 'ms': return n;
      case 'f': return (n / ctx.frameRate) * 1000;
      case 't': return (n / ctx.tickRate) * 1000;
    }
  }
  throw new MessageError('errTtmlTime', { value });
}

function parsePair(value, map) {
  if (!value) return null;
  const parts = value.trim().split(/\s+/);
  if (parts.length < 2) return null;
  return [map(parts[0]), map(parts[1])];
}

function parseRootExtent(value) {
  const pair = parsePair(value, (x) => /^([\d.]+)px$/.exec(x)?.[1]);
  return pair && pair[0] && pair[1] ? [Number(pair[0]), Number(pair[1])] : null;
}

function clamp01(n) {
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), 1) : 1;
}

/**
 * Tamanho da fonte numa unidade comum (altura em "células" da grade). Porcentagem é relativa ao pai (ou a 1c).
 * Se houver dois valores (largura e altura), vale a altura.
 */
function resolveFontSize(ctx, value, parentSize) {
  const parts = value.trim().split(/\s+/);
  const v = parts[parts.length - 1];
  const m = /^([\d.]+)(%|c|px|em)?$/.exec(v);
  if (!m) return parentSize ?? null;
  const n = Number(m[1]);
  const cellHeight = (ctx.extent ?? DEFAULT_EXTENT)[1] / ctx.cellResolution[1];
  switch (m[2]) {
    case '%': return ((parentSize ?? 1) * n) / 100;
    case 'em': return (parentSize ?? 1) * n;
    case 'px': return n / cellHeight;
    default: return n;
  }
}

/** Cor do TTML -> [r, g, b, a] (0-255), ou null. */
export function parseTtmlColor(value) {
  if (value == null) return null;
  const v = value.trim().toLowerCase();
  if (NAMED_COLORS[v]) return NAMED_COLORS[v];
  let m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(v);
  if (m) {
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, m[2] ? parseInt(m[2], 16) : 255];
  }
  m = /^#([0-9a-f]{3})$/.exec(v);
  if (m) return [...m[1]].map((c) => parseInt(c + c, 16)).concat(255);
  m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(v);
  if (m) {
    let a = m[4] == null ? 255 : Number(m[4]);
    // rgba() do TTML usa 0-255; o do CSS, 0-1.
    if (m[4] != null && m[4].includes('.') && a <= 1) a *= 255;
    return [Number(m[1]), Number(m[2]), Number(m[3]), Math.round(Math.min(a, 255))];
  }
  return null;
}

const hex = (r, g, b) => '#' + [r, g, b].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');

/** Atributos do <pen> (texto, já com espaço na frente) para o estilo de um trecho. */
function penAttributes(style, baseSize, hiddenBlack = false) {
  let a = '';
  const opacity = style.opacity ?? 1;
  const fc = parseTtmlColor(style.color) ?? [255, 255, 255, 255];
  a += ` fc="${hex(fc[0], fc[1], fc[2])}"`;
  // TTML do YouTube feito pelo YTSubConverter: preto puro (texto escondido) e #A0AAB4 (o zwsp de preenchimento) eram
  // invisíveis no .ytt.
  const hidden = hiddenBlack && ((fc[0] === 0 && fc[1] === 0 && fc[2] === 0) || hex(fc[0], fc[1], fc[2]) === YTSC_HIDDEN_COLOR);
  const fo = hidden ? 0 : Math.round(fc[3] * opacity);
  // 254 é o "opaco" do .ytt (255 faz o Android ignorar a cor)
  a += ` fo="${Math.min(fo, 254)}"`;

  const bg = parseTtmlColor(style.backgroundColor);
  // No TTML do YouTube o fundo é sempre "black", não importa o .ytt. Num .ytt do YTSubConverter a caixa costuma estar
  // desligada (estilos de efeito), então nesse caso fica sem caixa.
  if (bg == null || hidden || (hiddenBlack && bg[0] === 0 && bg[1] === 0 && bg[2] === 0 && bg[3] === 255)) {
    a += ' bo="0"';
  } else if (!(bg[0] === 0 && bg[1] === 0 && bg[2] === 0 && bg[3] === 255)) {
    // Preto opaco é a caixa padrão (é assim que o YouTube escreve o fundo padrão no TTML): fica sem bc/bo.
    a += ` bc="${hex(bg[0], bg[1], bg[2])}" bo="${Math.round(bg[3] * opacity)}"`;
  }

  if (/^bold$|^[6-9]00$/.test(style.fontWeight ?? '')) a += ' b="1"';
  if (/^(italic|oblique)$/.test(style.fontStyle ?? '')) a += ' i="1"';
  if (/(^|\s)underline(\s|$)/.test(style.textDecoration ?? '') && !/nounderline/.test(style.textDecoration)) a += ' u="1"';

  const fs = fontStyleId(style.fontFamily);
  if (fs) a += ` fs="${fs}"`;

  if (baseSize && style.fontSize != null && Math.abs(style.fontSize / baseSize - 1) > 0.005) {
    const sz = getYouTubeFontScale(Math.fround(style.fontSize / baseSize));
    if (sz !== 100) a += ` sz="${sz}"`;
  }

  const outline = edgeColor(style.textOutline);
  const shadow = edgeColor(style.textShadow);
  if (outline) a += ` et="3" ec="${outline}"`;
  else if (shadow) a += ` et="4" ec="${shadow}"`;
  return a;
}

function fontStyleId(family) {
  if (!family) return 0;
  for (const raw of family.split(',')) {
    const name = raw.trim().replace(/^["']|["']$/g, '');
    const generic = GENERIC_FONTS[name.toLowerCase()];
    if (generic != null) return generic;
    const id = getFontStyleId(name);
    if (id) return id;
  }
  return 0;
}

/** Cor do textOutline / textShadow ("none", "black 2px", "2px 2px 2px #000000"…), ou null. */
function edgeColor(value) {
  if (!value || /^\s*none\s*$/i.test(value)) return null;
  const tokens = value.replace(/\([^)]*\)/g, (m) => m.replace(/\s+/g, '')).split(/[\s,]+/);
  for (const t of tokens) {
    const c = parseTtmlColor(t);
    if (c) return hex(c[0], c[1], c[2]);
  }
  return '#000000';
}

/** <wp> (atributos) para a região do <p>; null na região padrão (embaixo, no centro). */
function windowPosition(p) {
  const { ctx, style } = p;
  if (!p.region && style.origin == null) return null;
  const origin = parseLength(ctx, style.origin, [0, 0]);
  const extent = parseLength(ctx, style.extent, [100 - origin[0], 100 - origin[1]]);
  const textAlign = (style.textAlign ?? 'center').toLowerCase();
  const displayAlign = (style.displayAlign ?? 'before').toLowerCase();
  const col = textAlign === 'left' || textAlign === 'start' ? 0 : textAlign === 'right' || textAlign === 'end' ? 2 : 1;
  const row = displayAlign === 'after' ? 2 : displayAlign === 'center' ? 1 : 0;
  const x = origin[0] + (extent[0] * col) / 2;
  const y = origin[1] + (extent[1] * row) / 2;
  if (col === 1 && row === 2 && Math.abs(x - 50) < 2 && y >= 85) return null;
  const toYt = (pct) => Math.min(Math.max(Math.round((pct - 2) / 0.96), 0), 100);
  return ` ap="${row * 3 + col}" ah="${toYt(x)}" av="${toYt(y)}"`;
}

/** "10% 80%", "128px 576px" ou "2c 13c" em porcentagem da tela. */
function parseLength(ctx, value, fallback) {
  if (!value || value === 'auto') return fallback;
  const parts = value.trim().split(/\s+/);
  if (parts.length < 2) return fallback;
  const extent = ctx.extent ?? DEFAULT_EXTENT;
  return parts.slice(0, 2).map((part, i) => {
    const m = /^(-?[\d.]+)(%|px|c)?$/.exec(part);
    if (!m) return fallback[i];
    const n = Number(m[1]);
    if (m[2] === 'px') return (n / extent[i]) * 100;
    if (m[2] === 'c') return (n / ctx.cellResolution[i]) * 100;
    return n;
  });
}

// Caracteres que o XML 1.0 não aceita.
// eslint-disable-next-line no-control-regex
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

function escapeText(s) {
  return String(s).replace(INVALID_XML_CHARS, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ---------------------------------------------------------------- escrita

const SHADOW_CSS = {
  [ShadowType.HardShadow]: (c) => `2px 2px 0px ${c}`,
  [ShadowType.SoftShadow]: (c) => `2px 2px 4px ${c}`,
  [ShadowType.Bevel]: (c) => `1px 1px 0px ${c}`,
};

/** Família no TTML para cada fs do .ytt (com a genérica de reserva). */
const FONT_FAMILIES = {
  1: 'Courier New, monospaceSerif',
  2: 'Times New Roman, proportionalSerif',
  3: 'Lucida Console, monospaceSansSerif',
  5: 'Comic Sans MS, casual',
  6: 'Monotype Corsiva, cursive',
  7: 'Carrois Gothic SC, smallCaps',
};

function ttmlColor(color) {
  const h = '#' + [color.r, color.g, color.b].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');
  return color.a >= 254 ? h : h + color.a.toString(16).toUpperCase().padStart(2, '0');
}

function formatTime(ms) {
  const t = Math.max(0, Math.round(ms));
  const pad = (n, l = 2) => String(n).padStart(l, '0');
  return `${pad(Math.floor(t / 3600000))}:${pad(Math.floor(t / 60000) % 60)}:${pad(Math.floor(t / 1000) % 60)}.${pad(t % 1000, 3)}`;
}

/** Atributos tts:* de um trecho. */
function sectionStyle(section) {
  const a = [];
  if (!section.foreColor.isEmpty) a.push(['tts:color', ttmlColor(section.foreColor)]);
  if (!section.backColor.isEmpty) a.push(['tts:backgroundColor', section.backColor.a === 0 ? 'transparent' : ttmlColor(section.backColor)]);
  if (section.bold) a.push(['tts:fontWeight', 'bold']);
  if (section.italic) a.push(['tts:fontStyle', 'italic']);
  if (section.underline) a.push(['tts:textDecoration', 'underline']);
  const fs = getFontStyleId(section.font);
  if (FONT_FAMILIES[fs]) a.push(['tts:fontFamily', FONT_FAMILIES[fs]]);
  if (Math.abs(section.scale - 1) > 0.005) a.push(['tts:fontSize', `${Math.round(section.scale * 100)}%`]);
  const glow = section.shadowColors.get(ShadowType.Glow);
  if (glow) a.push(['tts:textOutline', `${ttmlColor(glow)} 2px`]);
  const shadows = [...section.shadowColors].filter(([type]) => SHADOW_CSS[type]).map(([type, c]) => SHADOW_CSS[type](ttmlColor(c)));
  if (shadows.length) a.push(['tts:textShadow', shadows.join(', ')]);
  return a;
}

/** Região (origem/tamanho/alinhamento) que põe a âncora da linha no lugar certo. */
function lineRegion(line, dims) {
  const anchor = line.anchorPoint ?? AnchorPoint.BottomCenter;
  const col = AnchorPointUtil.isLeftAligned(anchor) ? 0 : AnchorPointUtil.isRightAligned(anchor) ? 2 : 1;
  const row = AnchorPointUtil.isTopAligned(anchor) ? 0 : AnchorPointUtil.isMiddleAligned(anchor) ? 1 : 2;
  const textAlign = ['left', 'center', 'right'][col];
  const displayAlign = ['before', 'center', 'after'][row];
  if (line.position == null) {
    return { origin: [5, 5], extent: [90, 90], textAlign, displayAlign };
  }
  const x = clampPct((line.position.x / dims.width) * 100);
  const y = clampPct((line.position.y / dims.height) * 100);
  const span = (p, c) => {
    if (c === 0) return [p, 100 - p];
    if (c === 2) return [0, p];
    const half = Math.min(p, 100 - p);
    return [p - half, half * 2];
  };
  const [ox, ex] = span(x, col);
  const [oy, ey] = span(y, row);
  return { origin: [ox, oy], extent: [ex, ey], textAlign, displayAlign };
}

function clampPct(v) {
  return Math.min(Math.max(v, 0), 100);
}

const pct = (n) => `${Math.round(n * 100) / 100}%`;

function writeTtml(doc) {
  const dims = doc.videoDimensions ?? { width: 1280, height: 720 };
  const styles = new KeyedList();
  const regions = new KeyedList();
  const body = [];

  const lines = doc.lines.filter((l) => l.end > l.start && l.sections.some((s) => s.text.length > 0));
  for (const line of lines) {
    const r = lineRegion(line, dims);
    const regionKey = `tts:origin="${pct(r.origin[0])} ${pct(r.origin[1])}" tts:extent="${pct(r.extent[0])} ${pct(r.extent[1])}" tts:textAlign="${r.textAlign}" tts:displayAlign="${r.displayAlign}"`;
    const regionId = regions.idOf(regionKey);

    let p = `<p begin="${formatTime(line.start)}" end="${formatTime(line.end)}" region="r${regionId}">`;
    const ss = line.sections;
    for (let i = 0; i < ss.length; i++) {
      const s = ss[i];
      const isRuby = s.rubyPart === RubyPart.Base && i + 3 < ss.length;
      if (isRuby) {
        const rubyText = ss[i + 2];
        const position = rubyText.rubyPart === RubyPart.TextAfter ? 'after' : 'before';
        p += `<span tts:ruby="container" tts:rubyPosition="${position}"${timing(s)}>` +
          span(s, styles, ' tts:ruby="base"', false) + span(rubyText, styles, ' tts:ruby="text"', false) + '</span>';
        i += 3;
        continue;
      }
      p += span(s, styles, '', true);
    }
    body.push(p + '</p>');
  }

  const out = [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:tts="http://www.w3.org/ns/ttml#styling" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" xml:lang="${escapeText(doc.language ?? '')}" ttp:timeBase="media">`,
    '<head>',
    '<styling>',
    '<style xml:id="base" tts:fontFamily="proportionalSansSerif" tts:fontSize="100%" tts:color="#FFFFFF"/>',
    ...styles.items.map((attrs, id) => `<style xml:id="s${id}"${attrs}/>`),
    '</styling>',
    '<layout>',
    ...regions.items.map((attrs, id) => `<region xml:id="r${id}" ${attrs}/>`),
    '</layout>',
    '</head>',
    '<body style="base">',
    '<div>',
    ...body,
    '</div>',
    '</body>',
    '</tt>',
    '',
  ];
  return out.join('\n');
}

function timing(section) {
  return section.startOffset > 0 ? ` begin="${formatTime(section.startOffset)}"` : '';
}

/** <span> de um trecho, com as quebras de linha como <br/>. */
function span(section, styles, extra, withTiming) {
  const attrs = sectionStyle(section).map(([k, v]) => ` ${k}="${escapeText(v)}"`).join('');
  const styleId = attrs ? ` style="s${styles.idOf(attrs)}"` : '';
  const text = section.text.replace(/\r\n|\r/g, '\n').split('\n').map(escapeText).join('<br/>');
  return `<span${styleId}${extra}${withTiming ? timing(section) : ''}>${text}</span>`;
}

