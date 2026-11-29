// Leitura e escrita de WebVTT (.vtt).
//
// Não existe no YTSubConverter original. É o formato de legenda dos navegadores (<track>) e o YouTube serve a
// legenda nele em /api/timedtext?fmt=vtt. Como o TTML, o VTT do YouTube é uma gambiarra em cima do .ytt: ficam as
// cores (classes c.colorRRGGBB com ::cue no cabeçalho "Style:"), negrito/itálico/sublinhado e uma posição
// aproximada (em cima ou embaixo, e a coluna), e o YouTube joga fora a opacidade, as sombras/contorno, o tamanho e
// a fonte. Os truques invisíveis do escritor de .ytt continuam no texto (espaços de preenchimento entre zwsp).
//
// Leitura: como no json3 e no TTML, o VTT é traduzido para srv3 e lido pelo leitor de .ytt, que já desfaz os
// truques do escritor. Assim a correção de duplicação, o preview e a recuperação de tags funcionam igual.
//   - estilos: blocos STYLE (e o "Style: … ##" do cabeçalho do YouTube) com ::cue, ::cue(.classe), ::cue(c.classe),
//     ::cue(b), ::cue(#id) e ::cue(v[voice="Nome"]); color/background-color (com transparência), opacity,
//     font-weight/font-style/text-decoration, font-family, font-size (relativo) e text-shadow (contorno e sombras);
//   - classes sem regra: as cores padrão do WebVTT (.yellow, .bg_blue…) e as do YouTube (.colorRRGGBB);
//   - tags do texto: <c>, <b>, <i>, <u>, <v>, <lang>, <ruby>/<rt> (ruby do .ytt) e os tempos <00:01.500> (karaokê,
//     o t do <s>), mais as entidades (&amp;, &nbsp;, &#123;…);
//   - configurações da fala: line (porcentagem ou número de linha, com o alinhamento), position (com o
//     alinhamento), align e region (viewportanchor/regionanchor) -> <wp> com a âncora; a posição padrão (embaixo, no
//     centro) fica sem <wp>;
//   - VTT feito pelo YouTube de um .ytt do YTSubConverter (preenchimento entre zwsp): o zwsp #A0AAB4 e o texto preto
//     voltam a ser invisíveis (fo=0), porque o YouTube perde a opacidade; sem a caixa, que o escritor desliga;
//   - falas idênticas à anterior (mesmo tempo, posição e trechos) são descartadas (as cópias de cada camada de sombra).
//
// Escrita: WebVTT com um bloco STYLE (uma classe ::cue(.sN) por combinação de cor, fundo, fonte, tamanho e sombra),
// <b>/<i>/<u> nos trechos, posição por line/position/align, ruby como <ruby><rt> e tempos <hh:mm:ss.mmm> nos trechos
// de karaokê.

import { AnchorPoint, RubyPart, ShadowType } from '../enums.js';
import { decodeText, AnchorPointUtil } from '../util/misc.js';
import { YttDocument, getFontStyleId, getYouTubeFontScale } from './ytt.js';
import { MessageError } from '../messages.js';

export class VttDocument extends YttDocument {
  /** @param {import('./subtitleDocument.js').SubtitleDocument} [doc] */
  constructor(doc) {
    super(doc);
    /** Idioma do cabeçalho (Language:) do arquivo lido (o escritor repete). */
    this.language = doc?.language ?? '';
  }

  /**
   * Lê um arquivo .vtt.
   * @param {string | Uint8Array} content
   * @param {{raw?: boolean}} [options]
   * @returns {VttDocument}
   */
  static parse(content, { raw = false } = {}) {
    const doc = new VttDocument();
    const { srv3, language } = vttToSrv3Info(decodeText(content));
    doc.load(srv3, { raw });
    doc.language = language;
    return doc;
  }

  /**
   * Falas simultâneas sem posição ficam empilhadas embaixo (o VTT do YouTube só guarda em cima ou embaixo). A
   * correção de duplicação trata o documento como um .srt (ver fixMassiveDuplication), mantendo cores e posições.
   */
  get stackedLines() {
    return true;
  }

  /**
   * Escreve o documento em WebVTT.
   * @param {{bom?: boolean}} [options]
   * @returns {string}
   */
  save({ bom = false } = {}) {
    return (bom ? '﻿' : '') + writeVtt(this);
  }
}

/** Diz se o texto parece um WebVTT (começa com "WEBVTT", seguido de espaço, tab, quebra ou fim). */
export function looksLikeVtt(text) {
  return /^﻿?WEBVTT(?:[ \t]|\r?\n|\r|$)/.test(text);
}

// ---------------------------------------------------------------- leitura

/** Espaço de preenchimento do escritor de .ytt (zwsp, espaço, zwsp). */
const YTSC_PADDING = '​ ​';
/** Cor do zwsp de preenchimento do escritor de .ytt (fc #A0AAB4 com fo=0). */
const YTSC_HIDDEN_COLOR = '#A0AAB4';
/** Altura de uma linha de legenda no VTT, em porcentagem da tela (5% da altura de fonte + espaço). */
const LINE_HEIGHT_PCT = 5.33;

const NAMED_COLORS = {
  transparent: [0, 0, 0, 0], black: [0, 0, 0, 255], silver: [192, 192, 192, 255], gray: [128, 128, 128, 255],
  grey: [128, 128, 128, 255], white: [255, 255, 255, 255], maroon: [128, 0, 0, 255], red: [255, 0, 0, 255],
  purple: [128, 0, 128, 255], fuchsia: [255, 0, 255, 255], magenta: [255, 0, 255, 255], green: [0, 128, 0, 255],
  lime: [0, 255, 0, 255], olive: [128, 128, 0, 255], yellow: [255, 255, 0, 255], navy: [0, 0, 128, 255],
  blue: [0, 0, 255, 255], teal: [0, 128, 128, 255], aqua: [0, 255, 255, 255], cyan: [0, 255, 255, 255],
  orange: [255, 165, 0, 255], pink: [255, 192, 203, 255],
};

/** Classes de cor padrão do WebVTT (valem sem regra no STYLE). */
const DEFAULT_CLASS_COLORS = ['white', 'lime', 'cyan', 'red', 'yellow', 'magenta', 'blue', 'black'];

/** Família genérica do CSS -> fs do .ytt. */
const GENERIC_FONTS = { monospace: 3, serif: 2, 'sans-serif': 4, cursive: 6, fantasy: 5, 'system-ui': 4 };

/**
 * Converte um WebVTT para o XML srv3 equivalente.
 * @param {string} text
 * @returns {string}
 */
export function vttToSrv3(text) {
  return vttToSrv3Info(text).srv3;
}

function vttToSrv3Info(text) {
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  if (!looksLikeVtt(src)) throw new MessageError('errVttNoHeader');
  const lines = src.split('\n');

  // Cabeçalho: até a primeira linha vazia. O YouTube põe "Kind:", "Language:" e o CSS entre "Style:" e "##".
  let i = 1;
  let language = '';
  let youtube = false;
  const css = [];
  let inHeaderStyle = false;
  for (; i < lines.length && lines[i].trim() !== ''; i++) {
    const l = lines[i];
    if (inHeaderStyle) {
      if (l.trim() === '##') inHeaderStyle = false;
      else css.push(l);
      continue;
    }
    const m = /^([A-Za-z-]+):\s*(.*)$/.exec(l);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === 'language') language = m[2].trim();
    // "Kind:" é do VTT do YouTube (o escritor daqui só põe "Language:"): coordenadas do .ytt direto.
    if (key === 'kind') youtube = true;
    if (key === 'style') inHeaderStyle = true;
  }

  // Blocos separados por linhas vazias: STYLE, REGION, NOTE ou falas.
  const regions = new Map();
  const cues = [];
  const blocks = [];
  let current = [];
  for (; i < lines.length; i++) {
    if (lines[i].trim() === '') {
      if (current.length) blocks.push(current);
      current = [];
    } else current.push(lines[i]);
  }
  if (current.length) blocks.push(current);

  for (const block of blocks) {
    const first = block[0];
    const timingIdx = block.findIndex((l) => l.includes('-->'));
    if (timingIdx < 0 || timingIdx > 1) {
      if (/^STYLE\s*$/.test(first)) css.push(...block.slice(1));
      else if (/^REGION\s*$/.test(first)) {
        const region = parseRegion(block.slice(1).join(' '));
        if (region.id) regions.set(region.id, region);
      }
      continue;
    }
    if (/^NOTE(\s|$)/.test(first)) continue;
    const timing = parseTimingLine(block[timingIdx]);
    if (!timing) continue;
    cues.push({ id: timingIdx === 1 ? first.trim() : '', ...timing, payload: block.slice(timingIdx + 1).join('\n') });
  }

  const rules = parseCss(css.join('\n'));
  // VTT que o YouTube gerou de um .ytt do YTSubConverter: o preenchimento entre zwsp do escritor. O YouTube joga
  // fora a opacidade, e o texto invisível do escritor (zwsp #A0AAB4, letras pretas com fo=0) viraria texto visível.
  const hiddenBlack = src.includes(YTSC_PADDING);
  const ctx = { rules, youtube, hiddenBlack };

  const pens = new KeyedList();
  const positions = new KeyedList();
  const out = [];
  let prevKey = null;
  for (const cue of cues) {
    if (!(cue.end > cue.start)) continue;
    const segments = parseCueText(ctx, cue);
    const segs = segments.map((seg) => ({ ...seg, pen: pens.idOf(penAttributes(ctx, seg.rb ? { ...seg.style, ruby: seg.rb } : seg.style)) }));
    const wp = windowPosition(ctx, cue.settings, regions);
    const wpId = wp ? positions.idOf(wp) : null;
    // Cópias iguais seguidas (uma por camada de sombra do .ytt) só somariam opacidade.
    const key = JSON.stringify([cue.start, cue.end, wpId, segs.map((s) => [s.text, s.pen, s.offset])]);
    if (key === prevKey) continue;
    prevKey = key;

    const t = Math.round(cue.start);
    const d = Math.round(cue.end) - t;
    let s = `<p t="${t}" d="${d}"${wpId != null ? ` wp="${wpId}"` : ''}>`;
    for (const seg of segs) s += `<s p="${seg.pen}"${seg.offset > 0 ? ` t="${Math.round(seg.offset)}"` : ''}>${escapeXml(seg.text)}</s>`;
    out.push(s + '</p>');
  }

  const headOut = [];
  pens.items.forEach((a, id) => headOut.push(`<pen id="${id}"${a}/>`));
  positions.items.forEach((a, id) => headOut.push(`<wp id="${id}"${a}/>`));
  const srv3 = `<?xml version="1.0" encoding="utf-8"?><timedtext format="3"><head>${headOut.join('')}</head><body>${out.join('')}</body></timedtext>`;
  return { srv3, language };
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

/** Tempo do VTT ("01:02.500" ou "1:01:02.500", vírgula também aceita) em ms, ou null. */
export function parseVttTime(value) {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d+))?$/.exec(value.trim());
  if (!m) return null;
  const frac = m[4] ? Number('0.' + m[4]) : 0;
  return Math.round(((Number(m[1] ?? 0) * 60 + Number(m[2])) * 60 + Number(m[3]) + frac) * 1000);
}

function parseTimingLine(line) {
  const m = /^\s*(\S+)\s+-->\s+(\S+)(.*)$/.exec(line);
  if (!m) return null;
  const start = parseVttTime(m[1]);
  const end = parseVttTime(m[2]);
  if (start == null || end == null) return null;
  const settings = {};
  for (const token of m[3].trim().split(/\s+/).filter(Boolean)) {
    const colon = token.indexOf(':');
    if (colon > 0) settings[token.slice(0, colon).toLowerCase()] = token.slice(colon + 1);
  }
  return { start, end, settings };
}

function parseRegion(text) {
  const region = {};
  for (const token of text.split(/\s+/)) {
    const m = /^(id|width|lines|regionanchor|viewportanchor|scroll)[:=](.+)$/i.exec(token);
    if (m) region[m[1].toLowerCase()] = m[2];
  }
  return region;
}

// ------------------------------------------------ CSS (::cue)

/**
 * Regras ::cue do CSS: [{ selectors: [{tag, classes, id, voice}], decls: {prop: valor} }]. Seletor sem parênteses
 * (::cue) vale para a fala toda.
 */
function parseCss(text) {
  const rules = [];
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{}]+)\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(clean))) {
    const decls = {};
    for (const d of m[2].split(';')) {
      const colon = d.indexOf(':');
      if (colon < 0) continue;
      const prop = d.slice(0, colon).trim().toLowerCase();
      const value = d.slice(colon + 1).replace(/!important/i, '').trim();
      if (prop && value) decls[prop] = value;
    }
    const selectors = [];
    for (const raw of m[1].split(',')) {
      const sel = raw.trim();
      const cue = /^::cue(?:\((.*)\))?$/.exec(sel);
      if (!cue) continue;
      selectors.push(parseSelector(cue[1]));
    }
    if (selectors.length) rules.push({ selectors, decls });
  }
  return rules;
}

function parseSelector(inner) {
  const sel = { tag: null, classes: [], id: null, voice: null, all: inner == null || inner.trim() === '' };
  if (sel.all) return sel;
  let s = inner.trim();
  const voice = /\[voice\s*=\s*["']?([^"'\]]*)["']?\]/.exec(s);
  if (voice) {
    sel.voice = voice[1];
    s = s.replace(voice[0], '');
  }
  const id = /#([\w-]+)/.exec(s);
  if (id) {
    sel.id = id[1];
    s = s.replace(id[0], '');
  }
  const tag = /^([a-z]+)/i.exec(s);
  if (tag) sel.tag = tag[1].toLowerCase();
  sel.classes = [...s.matchAll(/\.([\w-]+)/g)].map((x) => x[1]);
  return sel;
}

function selectorMatches(sel, elem, cueId) {
  if (sel.all) return elem == null;
  if (elem == null) {
    // ::cue(#id) vale para a fala toda
    return sel.id != null && sel.id === cueId && !sel.tag && !sel.classes.length && sel.voice == null;
  }
  if (sel.id != null) return false;
  if (sel.tag && sel.tag !== elem.tag) return false;
  if (sel.voice != null && !(elem.tag === 'v' && elem.annotation === sel.voice)) return false;
  return sel.classes.every((c) => elem.classes.includes(c));
}

/** Aplica as declarações CSS ao estilo. */
function applyDecls(style, decls) {
  for (const [prop, value] of Object.entries(decls)) {
    switch (prop) {
      case 'color': {
        const c = parseCssColor(value);
        if (c) style.color = c;
        break;
      }
      case 'background':
      case 'background-color': {
        const c = parseCssColor(value.split(/\s+(?![^(]*\))/).find((t) => parseCssColor(t)) ?? value);
        if (c) style.background = c;
        break;
      }
      case 'opacity': {
        const n = /^([\d.]+)(%)?$/.exec(value);
        if (n) style.opacity = (style.opacity ?? 1) * Math.min(Math.max(Number(n[1]) / (n[2] ? 100 : 1), 0), 1);
        break;
      }
      case 'font-weight':
        style.bold = /^(bold|bolder|[6-9]00)$/.test(value);
        break;
      case 'font-style':
        style.italic = /^(italic|oblique)/.test(value);
        break;
      case 'text-decoration':
      case 'text-decoration-line':
        style.underline = /underline/.test(value);
        break;
      case 'font-family':
        style.fontFamily = value;
        break;
      case 'font-variant':
        if (/small-caps/.test(value)) style.fontFamily = 'small-caps';
        break;
      case 'font-size': {
        const scale = parseFontSize(value);
        if (scale != null) style.fontSize = scale;
        break;
      }
      case 'text-shadow': {
        style.shadow = parseTextShadow(value);
        break;
      }
      case '-webkit-text-stroke': {
        const c = value.split(/\s+/).map(parseCssColor).find(Boolean);
        if (c) style.shadow = { type: ShadowType.Glow, color: c };
        break;
      }
      case 'visibility':
        if (value === 'hidden') style.opacity = 0;
        break;
    }
  }
}

/** font-size relativo ao padrão (120%, 1.2em; vh e px pelo tamanho padrão do VTT, 5vh numa tela de 720). */
function parseFontSize(value) {
  const m = /^([\d.]+)(%|em|rem|vh|px)?$/.exec(value.trim());
  if (!m) return null;
  const n = Number(m[1]);
  switch (m[2]) {
    case '%': return n / 100;
    case 'em':
    case 'rem': return n;
    case 'vh': return n / 5;
    case 'px': return n / 36;
    default: return null;
  }
}

/** text-shadow -> {type, color}: deslocamentos em volta (ou 0 0 com desfoque) = contorno; o resto, sombra. */
function parseTextShadow(value) {
  if (/^\s*none\s*$/i.test(value)) return null;
  const shadows = value.split(/,(?![^(]*\))/).map((part) => {
    const tokens = part.trim().split(/\s+(?![^(]*\))/);
    const lengths = [];
    let color = null;
    for (const t of tokens) {
      const len = /^(-?[\d.]+)(px|em|vh)?$/.exec(t);
      if (len) lengths.push(Number(len[1]));
      else color = parseCssColor(t) ?? color;
    }
    const [x = 0, y = 0, blur = 0] = lengths;
    return { x, y, blur, color: color ?? [0, 0, 0, 255] };
  });
  if (!shadows.length) return null;
  const color = shadows[0].color;
  const around = shadows.length > 1 && shadows.some((s) => s.x < 0 || s.y < 0) && shadows.some((s) => s.x > 0 || s.y > 0);
  if (around || shadows.every((s) => s.x === 0 && s.y === 0)) return { type: ShadowType.Glow, color };
  const s = shadows[0];
  if (s.blur > 0) return { type: ShadowType.SoftShadow, color };
  if (Math.abs(s.x) <= 1 && Math.abs(s.y) <= 1) return { type: ShadowType.Bevel, color };
  return { type: ShadowType.HardShadow, color };
}

/** Cor do CSS -> [r, g, b, a] (0-255), ou null. */
export function parseCssColor(value) {
  if (value == null) return null;
  const v = value.trim().toLowerCase();
  if (NAMED_COLORS[v]) return NAMED_COLORS[v];
  let m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v);
  if (m) {
    let h = m[1];
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    const n = (i) => parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? n(6) : 255];
  }
  m = /^rgba?\((.*)\)$/.exec(v);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const channel = (p) => (p.endsWith('%') ? (Number(p.slice(0, -1)) * 255) / 100 : Number(p));
    const rgb = parts.slice(0, 3).map((p) => Math.round(Math.min(Math.max(channel(p), 0), 255)));
    if (rgb.some((x) => Number.isNaN(x))) return null;
    let a = 255;
    if (parts[3] != null) {
      const p = parts[3];
      a = p.endsWith('%') ? (Number(p.slice(0, -1)) * 255) / 100 : Number(p) * 255;
      a = Number.isNaN(a) ? 255 : Math.round(Math.min(Math.max(a, 0), 255));
    }
    return [...rgb, a];
  }
  return null;
}

/** Classes sem regra no STYLE: cores padrão do WebVTT e as do YouTube (colorRRGGBB, bg_colorRRGGBB). */
function applyDefaultClass(style, cls) {
  let m = /^(bg_)?color([0-9a-f]{6})$/i.exec(cls);
  if (m) {
    const c = parseCssColor('#' + m[2]);
    if (m[1]) style.background = c;
    else style.color = c;
    return;
  }
  m = /^(bg_)?([a-z]+)$/.exec(cls);
  if (m && DEFAULT_CLASS_COLORS.includes(m[2])) {
    if (m[1]) style.background = NAMED_COLORS[m[2]];
    else style.color = NAMED_COLORS[m[2]];
  }
}

// ------------------------------------------------ texto da fala

const ENTITIES = { amp: '&', lt: '<', gt: '>', nbsp: ' ', lrm: '‎', rlm: '‏', quot: '"', apos: "'" };

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    return ENTITIES[name.toLowerCase()] ?? all;
  });
}

/** Estilo de um elemento aberto (ou da fala toda, elem = null) pelas regras ::cue. */
function elementStyle(ctx, elem, cueId, base) {
  const style = { ...base };
  if (elem) {
    if (elem.tag === 'b') style.bold = true;
    if (elem.tag === 'i') style.italic = true;
    if (elem.tag === 'u') style.underline = true;
    for (const cls of elem.classes) applyDefaultClass(style, cls);
  }
  for (const rule of ctx.rules) if (rule.selectors.some((sel) => selectorMatches(sel, elem, cueId))) applyDecls(style, rule.decls);
  return style;
}

/**
 * Trechos da fala: [{text, style, offset, ruby?}]. Ruby vira as 4 partes do .ytt (base, "(", texto, ")").
 */
function parseCueText(ctx, cue) {
  const root = elementStyle(ctx, null, cue.id, {});
  const stack = [{ tag: null, style: root }];
  const out = [];
  let offset = 0;
  let ruby = null; // { base: [...], text: '' , inRt: false, style }

  const push = (text) => {
    if (!text) return;
    const top = stack[stack.length - 1];
    if (ruby) {
      if (ruby.inRt) {
        ruby.text += text;
        ruby.textStyle = top.style;
      } else ruby.base.push({ text, style: top.style, offset });
      return;
    }
    out.push({ text, style: top.style, offset });
  };

  const re = /<([^>]*)>|([^<]+)/g;
  let m;
  while ((m = re.exec(cue.payload))) {
    if (m[2] != null) {
      push(decodeEntities(m[2]));
      continue;
    }
    const tagText = m[1].trim();
    const time = parseVttTime(tagText);
    if (time != null) {
      offset = Math.max(0, time - cue.start);
      continue;
    }
    if (tagText.startsWith('/')) {
      const name = tagText.slice(1).trim().toLowerCase();
      if (name === 'rt' && ruby) {
        ruby.inRt = false;
      } else if (name === 'ruby' && ruby) {
        const r = ruby;
        ruby = null;
        const baseText = r.base.map((b) => b.text).join('');
        if (r.text && baseText) {
          const baseStyle = r.base[0].style;
          out.push({ text: baseText, style: baseStyle, offset: r.base[0].offset, rb: 1 });
          out.push({ text: '(', style: baseStyle, offset: r.base[0].offset, rb: 2 });
          out.push({ text: r.text, style: r.textStyle ?? baseStyle, offset: r.base[0].offset, rb: 4 });
          out.push({ text: ')', style: baseStyle, offset: r.base[0].offset, rb: 2 });
        } else {
          for (const b of r.base) out.push(b);
        }
      }
      // Fecha até o elemento com esse nome (tags mal fechadas são toleradas).
      const idx = stack.map((e) => e.tag).lastIndexOf(name);
      if (idx > 0) stack.length = idx;
      continue;
    }
    const tm = /^([a-z]+)((?:\.[\w-]+)*)(?:\s+(.*))?$/i.exec(tagText);
    if (!tm) continue;
    const tag = tm[1].toLowerCase();
    if (!['c', 'b', 'i', 'u', 'v', 'lang', 'ruby', 'rt'].includes(tag)) continue;
    const elem = { tag, classes: tm[2].split('.').filter(Boolean), annotation: (tm[3] ?? '').trim() };
    stack.push({ tag, style: elementStyle(ctx, elem, cue.id, stack[stack.length - 1].style) });
    if (tag === 'ruby') ruby = { base: [], text: '', inRt: false };
    if (tag === 'rt' && ruby) ruby.inRt = true;
  }
  if (ruby) for (const b of ruby.base) out.push(b);
  return out.length ? out : [{ text: '', style: root, offset: 0 }];
}

const hex = (c) => '#' + c.slice(0, 3).map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');

/** Atributos do <pen> (texto, já com espaço na frente) para o estilo de um trecho. */
function penAttributes(ctx, style) {
  let a = '';
  const opacity = style.opacity ?? 1;
  const fc = style.color ?? [255, 255, 255, 255];
  a += ` fc="${hex(fc)}"`;
  // VTT do YouTube feito pelo YTSubConverter: preto puro (texto escondido) e #A0AAB4 (o zwsp de preenchimento) eram
  // invisíveis no .ytt.
  const hidden = ctx.hiddenBlack && ((fc[0] === 0 && fc[1] === 0 && fc[2] === 0) || hex(fc) === YTSC_HIDDEN_COLOR);
  // 254 é o "opaco" do .ytt (255 faz o Android ignorar a cor)
  a += ` fo="${hidden ? 0 : Math.min(Math.round(fc[3] * opacity), 254)}"`;

  const bg = style.background;
  // Sem fundo no CSS vale a caixa padrão do VTT (preto translúcido), que é a do .ytt. No VTT do YouTube feito pelo
  // YTSubConverter a caixa costuma estar desligada (estilos de efeito), então fica sem caixa.
  if (hidden || (ctx.hiddenBlack && bg == null)) a += ' bo="0"';
  else if (bg != null) a += ` bc="${hex(bg)}" bo="${Math.round(bg[3] * opacity)}"`;

  if (style.bold) a += ' b="1"';
  if (style.italic) a += ' i="1"';
  if (style.underline) a += ' u="1"';
  if (style.ruby) a += ` rb="${style.ruby}"`;

  const fs = fontStyleId(style.fontFamily);
  if (fs) a += ` fs="${fs}"`;

  if (style.fontSize != null && Math.abs(style.fontSize - 1) > 0.005) {
    const sz = getYouTubeFontScale(Math.fround(style.fontSize));
    if (sz !== 100) a += ` sz="${sz}"`;
  }

  if (style.shadow) {
    const et = { [ShadowType.HardShadow]: 1, [ShadowType.Bevel]: 2, [ShadowType.Glow]: 3, [ShadowType.SoftShadow]: 4 }[style.shadow.type];
    a += ` et="${et}" ec="${hex(style.shadow.color)}"`;
  }
  return a;
}

function fontStyleId(family) {
  if (!family) return 0;
  if (family === 'small-caps') return 7;
  for (const raw of family.split(',')) {
    const name = raw.trim().replace(/^["']|["']$/g, '');
    const generic = GENERIC_FONTS[name.toLowerCase()];
    if (generic != null) return generic;
    const id = getFontStyleId(name);
    if (id) return id;
  }
  return 0;
}

/** <wp> (atributos) para as configurações da fala; null na posição padrão (embaixo, no centro). */
function windowPosition(ctx, settings, regions) {
  let col = 1;
  let row = 2;
  let x = 50;
  let y = 100;
  let hasLine = false;
  let hasPosition = false;

  const align = (settings.align ?? 'center').toLowerCase();
  const alignCol = align === 'start' || align === 'left' ? 0 : align === 'end' || align === 'right' ? 2 : 1;
  col = alignCol;
  x = [0, 50, 100][alignCol];

  const region = settings.region ? regions.get(settings.region) : null;
  if (region && settings.line == null && settings.position == null) {
    const vp = (region.viewportanchor ?? '0%,100%').split(',').map((v) => parseFloat(v));
    const ra = (region.regionanchor ?? '0%,100%').split(',').map((v) => parseFloat(v));
    if (Number.isFinite(vp[0]) && Number.isFinite(vp[1])) {
      x = vp[0];
      y = vp[1];
      col = ra[0] <= 25 ? 0 : ra[0] >= 75 ? 2 : 1;
      row = ra[1] <= 25 ? 0 : ra[1] >= 75 ? 2 : 1;
      hasLine = hasPosition = true;
    }
  }

  if (settings.line != null) {
    const [value, lineAlign] = settings.line.split(',');
    const pctMatch = /^(-?[\d.]+)%$/.exec(value);
    const lineRow = lineAlign === 'center' || lineAlign === 'middle' ? 1 : lineAlign === 'end' ? 2 : null;
    if (pctMatch) {
      y = Number(pctMatch[1]);
      row = lineRow ?? 0;
      hasLine = true;
    } else if (/^-?\d+$/.test(value)) {
      const n = Number(value);
      if (n >= 0) {
        y = n * LINE_HEIGHT_PCT;
        row = lineRow ?? 0;
      } else {
        y = 100 + (n + 1) * LINE_HEIGHT_PCT;
        row = lineRow ?? 2;
      }
      hasLine = n !== -1;
    }
  }

  if (settings.position != null) {
    const [value, posAlign] = settings.position.split(',');
    const pm = /^([\d.]+)%$/.exec(value);
    if (pm) {
      x = Number(pm[1]);
      hasPosition = true;
      if (posAlign === 'line-left') col = 0;
      else if (posAlign === 'line-right') col = 2;
      else if (posAlign === 'center' || posAlign === 'middle') col = 1;
    }
  }

  if (!hasLine && !hasPosition && col === 1) return null;
  if (col === 1 && row === 2 && Math.abs(x - 50) < 2 && y >= 85) return null;
  // O YouTube escreve as coordenadas do .ytt direto; num VTT comum a porcentagem é da tela.
  const toYt = (pct) => Math.min(Math.max(Math.round(ctx.youtube ? pct : (pct - 2) / 0.96), 0), 100);
  return ` ap="${row * 3 + col}" ah="${toYt(x)}" av="${toYt(y)}"`;
}

// Caracteres que o XML 1.0 não aceita.
// eslint-disable-next-line no-control-regex
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

function escapeXml(s) {
  return String(s).replace(INVALID_XML_CHARS, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ---------------------------------------------------------------- escrita

const SHADOW_CSS = {
  [ShadowType.Glow]: (c) => `-1px -1px 0 ${c}, 1px -1px 0 ${c}, -1px 1px 0 ${c}, 1px 1px 0 ${c}, 0 0 2px ${c}`,
  [ShadowType.Bevel]: (c) => `1px 1px 0 ${c}`,
  [ShadowType.HardShadow]: (c) => `2px 2px 0 ${c}`,
  [ShadowType.SoftShadow]: (c) => `2px 2px 4px ${c}`,
};

/** Família no CSS para cada fs do .ytt (com a genérica de reserva). */
const FONT_FAMILIES = {
  1: '"Courier New", monospace',
  2: '"Times New Roman", serif',
  3: '"Lucida Console", monospace',
  5: '"Comic Sans MS", fantasy',
  6: '"Monotype Corsiva", cursive',
};

function cssColor(color) {
  if (color.a >= 254) return '#' + [color.r, color.g, color.b].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');
  return `rgba(${color.r},${color.g},${color.b},${Math.round((color.a / 255) * 1000) / 1000})`;
}

function formatTime(ms) {
  const t = Math.max(0, Math.round(ms));
  const pad = (n, l = 2) => String(n).padStart(l, '0');
  return `${pad(Math.floor(t / 3600000))}:${pad(Math.floor(t / 60000) % 60)}:${pad(Math.floor(t / 1000) % 60)}.${pad(t % 1000, 3)}`;
}

/** Declarações CSS da classe de um trecho (cor, fundo, fonte, tamanho, sombra). */
function sectionCss(section) {
  const d = [];
  if (!section.foreColor.isEmpty) d.push(`color: ${cssColor(section.foreColor)}`);
  if (!section.backColor.isEmpty) d.push(`background-color: ${section.backColor.a === 0 ? 'transparent' : cssColor(section.backColor)}`);
  const fs = getFontStyleId(section.font);
  if (FONT_FAMILIES[fs]) d.push(`font-family: ${FONT_FAMILIES[fs]}`);
  if (fs === 7) d.push('font-variant: small-caps');
  if (Math.abs(section.scale - 1) > 0.005) d.push(`font-size: ${Math.round(section.scale * 100)}%`);
  const shadows = [...section.shadowColors].filter(([type]) => SHADOW_CSS[type]).map(([type, c]) => SHADOW_CSS[type](cssColor(c)));
  if (shadows.length) d.push(`text-shadow: ${shadows.join(', ')}`);
  return d.join('; ');
}

/** Configurações (line/position/align) que põem a âncora da linha no lugar certo. */
function cueSettings(line, dims) {
  const anchor = line.anchorPoint ?? AnchorPoint.BottomCenter;
  const col = AnchorPointUtil.isLeftAligned(anchor) ? 0 : AnchorPointUtil.isRightAligned(anchor) ? 2 : 1;
  const row = AnchorPointUtil.isTopAligned(anchor) ? 0 : AnchorPointUtil.isMiddleAligned(anchor) ? 1 : 2;
  const align = ['start', 'center', 'end'][col];
  const posAlign = ['line-left', 'center', 'line-right'][col];
  const lineAlign = ['start', 'center', 'end'][row];
  let x;
  let y;
  if (line.position == null) {
    if (col === 1 && row === 2) return '';
    x = [5, 50, 95][col];
    y = [5, 50, 95][row];
  } else {
    x = clampPct((line.position.x / dims.width) * 100);
    y = clampPct((line.position.y / dims.height) * 100);
  }
  const n = (v) => Math.round(v * 100) / 100;
  return ` line:${n(y)}%,${lineAlign} position:${n(x)}%,${posAlign} align:${align}`;
}

function clampPct(v) {
  return Math.min(Math.max(v, 0), 100);
}

function escapeText(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function writeVtt(doc) {
  const dims = doc.videoDimensions ?? { width: 1280, height: 720 };
  const classes = new KeyedList();
  const cues = [];

  const lines = doc.lines.filter((l) => l.end > l.start && l.sections.some((s) => s.text.length > 0));
  for (const line of lines) {
    let text = '';
    let lastOffset = 0;
    const ss = line.sections;
    for (let i = 0; i < ss.length; i++) {
      const s = ss[i];
      if (s.startOffset > lastOffset) {
        text += `<${formatTime(line.start + s.startOffset)}>`;
        lastOffset = s.startOffset;
      }
      if (s.rubyPart === RubyPart.Base && i + 3 < ss.length) {
        text += `<ruby>${sectionText(s, classes)}<rt>${sectionText(ss[i + 2], classes)}</rt></ruby>`;
        i += 3;
        continue;
      }
      text += sectionText(s, classes);
    }
    // Linha vazia dentro da fala terminaria o bloco: vira um espaço inquebrável.
    text = text.replace(/\r\n|\r/g, '\n').replace(/\n(?=\n)/g, '\n&nbsp;').replace(/-->/g, '--&gt;');
    if (text.startsWith('\n')) text = '&nbsp;' + text;
    cues.push(`${formatTime(line.start)} --> ${formatTime(line.end)}${cueSettings(line, dims)}\n${text}`);
  }

  const out = ['WEBVTT' + (doc.language ? `\nLanguage: ${doc.language}` : ''), ''];
  if (classes.items.length) {
    out.push('STYLE', ...classes.items.map((css, id) => `::cue(.s${id}) { ${css}; }`), '');
  }
  for (const cue of cues) out.push(cue, '');
  return out.join('\n');
}

/** Texto de um trecho com a classe de estilo e <b>/<i>/<u>. */
function sectionText(section, classes) {
  let text = escapeText(section.text);
  if (section.underline) text = `<u>${text}</u>`;
  if (section.italic) text = `<i>${text}</i>`;
  if (section.bold) text = `<b>${text}</b>`;
  const css = sectionCss(section);
  if (css) text = `<c.s${classes.idOf(css)}>${text}</c>`;
  return text;
}
