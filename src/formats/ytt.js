// YttDocument.cs (writing): YouTube's "srv3" / .ytt timed text format.

import { AnchorPoint, HorizontalTextDirection, OffsetType, RubyPart, ShadowType, VerticalTextType } from '../enums.js';
import { Line, Section, SectionFormatComparer } from '../model.js';
import { brighten, changeAlpha, Color, colorFromHtml, colorToHtml, isDark } from '../util/color.js';
import { CharacterRange, decodeText } from '../util/misc.js';
import { f32, roundHalfEven, tryParseInt } from '../util/numbers.js';
import { roundTimeToFrameCenter, TIME_BASE } from '../util/time.js';
import { parseXml, XmlNodeType } from '../util/xml.js';
import { SubtitleDocument } from './subtitleDocument.js';
import { limitSimultaneousLayers, preferredShadowTypes, removeAlphaWaves, removeColorAnimation, removeFontSizeAnimation, removeShake, thinAnimationFrames, makeStatic, removeChromaCopies } from './yttReduce.js';

const ZERO_WIDTH_SPACE = '​';
// Surrounded with zwsp's so it can be recognized and removed during reverse conversion
const PADDING_SPACE = '​ ​';
// Opção noWrapPadding: as mesmas peças, mas sem pontos de quebra de linha (WORD JOINER no lugar do zwsp e espaço
// rígido no lugar do espaço). O YouTube passou a encolher a largura máxima das legendas perto das bordas da
// tela; aí o preenchimento invisível do começo/fim da linha caía em linhas próprias e a legenda ficava mais alta
// (pulava de lugar, principalmente \an5 com \move).
const WORD_JOINER = '⁠';
const NOWRAP_PADDING_SPACE = '⁠ ⁠';

/** Corte padrão da hierarquia de tags: abaixo de 40% de opacidade do texto a sombra sai. */
const DEFAULT_HIERARCHY_CUTOFF = 40;

const REFERENCE_VIDEO_DIMENSIONS = { width: 1280, height: 720 };

export class YttDocument extends SubtitleDocument {
  /**
   * @param {SubtitleDocument} [doc]
   * @param {{fadeShadowCutoff?: number | null}} [options] fadeShadowCutoff: extensão do port (não existe no original).
   *   O YouTube desenha opaca toda sombra/contorno com "ec" (só #222222 acompanha a opacidade do texto), então num
   *   fade o texto some e o contorno fica, deixando um rastro. Com a opção (porcentagem, ex.: 45), quando a opacidade
   *   do texto fica abaixo dela a sombra/contorno é removida e sobra só o texto, que some pela opacidade ("true fade").
   *   tagHierarchy: extensão do port (ver docs/hierarquia-de-tags.md). Em vez de deixar opaca toda sombra que deveria
   *   estar transparente (fade, \\t de alpha, karaokê \\ytkt(Fade)), a cor do "ec" vai até a cor do texto e, abaixo
   *   do corte (fadeShadowCutoff ou 40%), a sombra sai (ver letShadowsFollowText e shadowFade). E as cópias que o
   *   .ytt cria para cada tipo de sombra deixam de somar a opacidade do texto (cada uma fica com a fração certa).
   *   maxLayers / noAlphaWave: opções experimentais para baixar a taxa do arquivo (ver yttReduce.js). maxLayers deixa
   *   no máximo N cópias simultâneas do mesmo texto (camadas de sombra, \\ytchroma, linhas repetidas, cópia clara do
   *   Android); noAlphaWave troca os quadros de opacidade intermediária pelo estado estável mais próximo.
   *   samiTags: opção experimental para negrito/sublinhado no app de celular (ver addSamiTags).
   */
  constructor(doc, {
    fadeShadowCutoff = null, tagHierarchy = false, shadowFade = 'cor', noWrapPadding = false, fitEdges = false,
    maxLayers = null, noAlphaWave = false, noFontSizeAnimation = false, noShake = false, noColorAnimation = false, framePercent = 100, staticLines = false, noChroma = false,
    samiTags = false,
  } = {}) {
    super(doc);
    /** Máximo de camadas simultâneas (null = todas). Extensão do port, experimental. */
    this.maxLayers = maxLayers != null && maxLayers >= 1 ? Math.floor(maxLayers) : null;
    /** Sem onda de \\alpha. Extensão do port, experimental. */
    this.noAlphaWave = noAlphaWave;
    /** Sem animação de \\fs (cada letra fica com o tamanho que dura mais). Extensão do port, experimental. */
    this.noFontSizeAnimation = noFontSizeAnimation;
    /** Sem tremor (\\shake): posição que vai e volta fica parada. Extensão do port, experimental. */
    this.noShake = noShake;
    /** Sem animação rápida de cor (arco-íris, cores do \\ytchroma, varredura do \\kf). Extensão do port, experimental. */
    this.noColorAnimation = noColorAnimation;
    /** Porcentagem de quadros mantidos nas animações (100 = todos). Extensão do port, experimental. */
    this.framePercent = Number(framePercent) || 100;
    /** Legenda estática: cada fala num quadro só, no estado final. Extensão do port, experimental. */
    this.staticLines = staticLines;
    /** Sem as cópias coloridas do \\ytchroma. Extensão do port, experimental. */
    this.noChroma = noChroma;
    /** Tags SAMI escondidas no ruby para o celular mostrar negrito/sublinhado. Extensão do port, experimental. */
    this.samiTags = samiTags;
    /** Âncora trocada para o lado perto da borda (ver getWindowPosition). Extensão do port, desligada por padrão. */
    this.fitEdges = fitEdges;
    /** Preenchimento sem pontos de quebra (ver NOWRAP_PADDING_SPACE). Extensão do port, desligada por padrão. */
    this.noWrapPadding = noWrapPadding;
    this.fadeShadowCutoff = fadeShadowCutoff;
    this.tagHierarchy = tagHierarchy;
    /** Com tagHierarchy: 'cor' (sombra vai para a cor do texto) ou 'cinza' (sombra automática #222222). */
    this.shadowFade = shadowFade;
  }

  /**
   * Reads a .ytt/.srv3 file (YttDocument(TextReader) in the C# code).
   * @param {string | Uint8Array} content
   * @param {{raw?: boolean}} [options] raw: mantém os truques do escritor (preenchimento, zwsp, trechos como estão no
   *   arquivo), para simular o que o player do YouTube desenha (preview "simular o player atual"). Extensão do port.
   * @returns {YttDocument}
   */
  static parse(content, { raw = false } = {}) {
    const doc = new YttDocument();
    doc.load(decodeText(content), { raw });
    return doc;
  }

  /** @param {string} text */
  load(text, { raw = false } = {}) {
    const root = parseXml(text);
    this.videoDimensions = { ...REFERENCE_VIDEO_DIMENSIONS };

    // XPath "/timedtext/head" and "/timedtext/body/p": names without a namespace
    const isNamed = (elem, name) => elem.name === name && elem.namespaceUri === '';
    const timedText = isNamed(root, 'timedtext') ? root : null;
    const head = timedText?.children.find((e) => isNamed(e, 'head')) ?? null;
    const { positions, windowStyles, pens } = this.readHead(head);

    const paragraphs = (timedText?.children ?? []).filter((e) => isNamed(e, 'body')).flatMap((b) => b.children.filter((e) => isNamed(e, 'p')));

    let awaitingAndroidHack = false;
    for (const elem of paragraphs) {
      const line = readLine(elem, positions, windowStyles, pens, raw);
      if (line.sections.some((s) => isDark(s.foreColor))) {
        awaitingAndroidHack = true;
      } else if (awaitingAndroidHack) {
        awaitingAndroidHack = false;

        // Skip the invisible bright copy that the writer adds after dark text (see expandLineForDarkText)
        const prevLine = this.lines[this.lines.length - 1];
        if (
          line.sections.every((s) => !isDark(s.foreColor) && s.foreColor.a === 0 && s.backColor.a === 0 && s.shadowColors.size === 0) &&
          line.start === prevLine.start && line.end === prevLine.end && line.text === prevLine.text
        )
          continue;

        prevLine.androidDarkTextHackAllowed = false;
      }

      this.lines.push(line);
    }

    if (awaitingAndroidHack) this.lines[this.lines.length - 1].androidDarkTextHackAllowed = false;

    if (!raw) this.mergeIdenticallyFormattedSections();
  }

  readHead(headElement) {
    const positions = [];
    const windowStyles = [];
    const pens = [];
    if (headElement != null) {
      for (const elem of headElement.children) {
        switch (elem.localName) {
          case 'wp': setItemAtIndexSafe(positions, this.readWindowPosition(elem)); break;
          case 'ws': setItemAtIndexSafe(windowStyles, readWindowStyle(elem)); break;
          case 'pen': setItemAtIndexSafe(pens, readPen(elem)); break;
        }
      }
    }
    return { positions, windowStyles, pens };
  }

  readWindowPosition(elem) {
    const id = getIntAttribute(elem, 'id') ?? 0;
    const position = new Line(TIME_BASE, TIME_BASE);
    position.anchorPoint = getAnchorPointFromId(getIntAttribute(elem, 'ap') ?? 7);
    const ah = getIntAttribute(elem, 'ah') ?? 0;
    const av = getIntAttribute(elem, 'av') ?? 0;
    position.position = {
      x: getPixelCoord(ah, this.videoDimensions.width),
      y: getPixelCoord(av, this.videoDimensions.height),
    };
    return [id, position];
  }

  /**
   * Serializes to .ytt. Like the C# original this mutates the document (merges lines, applies workarounds).
   * @param {{bom?: boolean}} [options] bom: prepend a UTF-8 BOM, as the C# StreamWriter does (default false)
   * @returns {string}
   */
  save({ bom = false } = {}) {
    this.closeGaps();
    this.mergeSimultaneousLines();
    this.orderByLayer();
    this.reduceRate();
    this.mergeIdenticallyFormattedSections();
    this.applyEnhancements();
    this.mergeIdenticallyFormattedSections();

    const positions = SubtitleDocument.extractAttributes(this.lines, (l) => this.linePositionKey(l));
    const windowStyles = SubtitleDocument.extractAttributes(this.lines, lineAlignmentKey);
    const pens = SubtitleDocument.extractAttributes(this.lines.flatMap((l) => l.sections), normalizedSectionKey);

    const w = new XmlWriter();
    w.start('timedtext');
    w.attr('format', '3');
    this.writeHead(w, positions, windowStyles, pens);
    this.writeBody(w, positions, windowStyles, pens);
    w.end();

    return (bom ? '﻿' : '') + insertLineBreaks(w.toString());
  }

  /**
   * Extensão do port: o Layer do .ass decide quem fica por cima (o maior); no mesmo Layer, quem vem depois no
   * arquivo. No .ytt fica por cima o <p> que vem depois, e o C# ordenava só pelo início, ignorando o Layer: numa
   * sobreposição, uma linha de Layer baixo que começasse depois cobria a de Layer alto. Aqui os <p> vão por Layer
   * e, dentro dele, pelo início (ordenação estável: com tudo no Layer 0 nada muda).
   */
  orderByLayer() {
    if (!this.lines.some((l) => (l.layer ?? 0) !== 0)) return;
    this.lines = [...this.lines].sort((a, b) => (a.layer ?? 0) - (b.layer ?? 0) || a.start - b.start);
  }

  /** Opções experimentais maxLayers, noFontSizeAnimation e noAlphaWave (ver yttReduce.js). */
  reduceRate() {
    if (this.maxLayers != null) {
      this.lines = limitSimultaneousLayers(this.lines, {
        maxLayers: this.maxLayers, windowPosition: (l) => this.getYouTubePositionWithAnchor(l), alignmentKey: lineAlignmentKey,
      });
    }
    const chainOpts = {
      positionKey: (l) => this.linePositionKey(l), alignmentKey: lineAlignmentKey, sectionKey: normalizedSectionKey,
      videoDimensions: this.videoDimensions,
    };
    if (this.noChroma) this.lines = removeChromaCopies(this.lines);
    if (this.noShake) this.lines = removeShake(this.lines, chainOpts);
    if (this.noFontSizeAnimation) {
      this.lines = removeFontSizeAnimation(this.lines, {
        positionKey: (l) => this.linePositionKey(l), alignmentKey: lineAlignmentKey, sectionKey: normalizedSectionKey,
        scaleKey: (scale) => String(getYouTubeFontScale(scale)),
      });
    }
    if (this.noAlphaWave) {
      this.lines = removeAlphaWaves(this.lines, {
        positionKey: (l) => this.linePositionKey(l), alignmentKey: lineAlignmentKey, sectionKey: normalizedSectionKey,
      });
    }
    if (this.noColorAnimation) this.lines = removeColorAnimation(this.lines, chainOpts);
    if (this.staticLines) this.lines = makeStatic(this.lines, chainOpts);
    if (this.framePercent < 100) this.lines = thinAnimationFrames(this.lines, { ...chainOpts, percent: this.framePercent });
  }

  getYouTubePositionWithAnchor(line) {
    return { anchorPoint: line.anchorPoint, ...this.getYouTubePosition(line) };
  }

  // ---------------------------------------------------------------- enhancements

  applyEnhancements() {
    this.addItalicPrefetch();
    for (let i = 0; i < this.lines.length; i++) {
      this.makeInvisibleTextBlack(i);
      this.preventShadowClipping(i);
      this.hardenSpaces(i);
      this.limitColors(i);
      i += this.expandLineForMultiShadows(i) - 1;
      i += this.expandLineForDarkText(i) - 1;
    }
    if (this.samiTags) for (const line of this.lines) addSamiTags(line);
    this.applyManualLinePadding();
  }

  /**
   * On PC, the first piece of italic text shows up with a noticeable delay. Adding an invisible italic
   * subtitle at the start makes YouTube eagerly load whatever it normally loads lazily.
   */
  addItalicPrefetch() {
    if (!this.lines.some((l) => l.sections.some((s) => s.italic))) return;

    const italicLine = new Line(roundTimeToFrameCenter(TIME_BASE + 5000), roundTimeToFrameCenter(TIME_BASE + 5100));
    italicLine.position = { x: 0, y: 0 };
    italicLine.anchorPoint = AnchorPoint.BottomRight;
    const section = new Section(ZERO_WIDTH_SPACE);
    section.foreColor = Color.fromArgb(1, 255, 255, 255);
    section.backColor = Color.Empty;
    section.italic = true;
    italicLine.sections.push(section);
    this.lines.push(italicLine);
  }

  /** The Android app doesn't support text transparency: make invisible text black so it melts into the background. */
  makeInvisibleTextBlack(lineIndex) {
    for (const section of this.lines[lineIndex].sections) {
      if (section.foreColor.a === 0) section.foreColor = Color.fromArgb(0, 0, 0, 0);
    }
  }

  /**
   * A section with a shadow and no trailing space gets its shadow cut off. Steal the starting space of
   * the next section (or, for RTL text, the ending space of the previous one).
   */
  preventShadowClipping(lineIndex) {
    const line = this.lines[lineIndex];
    for (let i = 0; i < line.sections.length; i++) {
      const curr = line.sections[i];
      if (curr.rubyPart === RubyPart.Base) {
        i += 3;
        continue;
      }
      if (curr.shadowColors.size === 0 || curr.underline) continue;

      if ([...curr.text].some((c) => CharacterRange.isRightToLeft(c))) {
        if (curr.text.startsWith(' ') || i === 0) continue;
        const prev = line.sections[i - 1];
        if (prev.rubyPart === RubyPart.Parenthesis || !prev.text.endsWith(' ')) continue;
        prev.text = prev.text.substring(0, prev.text.length - 1);
        curr.text = ' ' + curr.text;
      } else {
        if (curr.text.endsWith(' ') || i === line.sections.length - 1) continue;
        const next = line.sections[i + 1];
        if (next.rubyPart === RubyPart.Base || !next.text.startsWith(' ')) continue;
        curr.text = curr.text + ' ';
        next.text = next.text.substring(1);
      }
    }
  }

  /** Browsers collapse sequences of spaces: replace them by non-breaking spaces. */
  hardenSpaces(lineIndex) {
    for (const section of this.lines[lineIndex].sections) {
      section.text = section.text.replace(/  +/g, (m) => ' '.repeat(m.length));
    }
  }

  /**
   * Never use 255 for an opacity (the upload strips the attribute and players fall back to user defaults),
   * avoid pure white text (ignored by Android), and normalize shadow opacities.
   */
  limitColors(lineIndex) {
    // Cópias que a linha vai ter (uma por tipo de sombra, ver expandLineForMultiShadows): cada uma mostra o texto com
    // só uma fração da opacidade (splitTextOpacity), e é através dessa fração que o contorno aparece.
    const numLayers = Math.max(1, ...this.lines[lineIndex].sections.map((s) => s.shadowColors.size));
    for (const section of this.lines[lineIndex].sections) {
      if ((section.foreColor.toArgb() & 0xffffff) === 0xffffff)
        section.foreColor = Color.fromArgbInt((section.foreColor.a << 24) | 0xfefefe);
      if (section.foreColor.a === 255) section.foreColor = changeAlpha(section.foreColor, 254);
      if (section.backColor.a === 255) section.backColor = changeAlpha(section.backColor, 254);

      if (this.fadeShadowCutoff != null && section.foreColor.a < (this.fadeShadowCutoff / 100) * 255)
        section.shadowColors.clear();

      for (const [type, color] of [...section.shadowColors]) {
        if (color.a === 0) section.shadowColors.delete(type);
      }

      if (this.tagHierarchy) this.letShadowsFollowText(section, numLayers);

      const toChange = [];
      for (const [type, color] of section.shadowColors) {
        if (color.a !== 254 && ((color.toArgb() & 0xffffff) !== 0x222222 || color.a !== section.foreColor.a)) toChange.push(type);
      }
      for (const type of toChange) section.shadowColors.set(type, changeAlpha(section.shadowColors.get(type), 254));
    }
  }

  /**
   * Hierarquia de tags: o .ytt não tem opacidade de sombra. Com "ec" a sombra é opaca, mas a cor dela pode mudar a cada
   * quadro; sem "ec" ela é #222222 com a opacidade do texto (fo). Uma sombra que deveria estar transparente (fade,
   * karaokê \\ytkt(Fade), \\t de alpha: a opacidade dela está mais perto da do texto do que da opaca) é tratada assim:
   * - 'cor' (padrão): o "ec" do contorno (Glow) vai da cor dele até a cor do texto (a cor em destaque) enquanto o
   *   texto cai até o corte (40%); as sombras deslocadas (suave, dura, relevo) escuras acompanham o texto (#222222)
   *   e as coloridas ficam como estão; abaixo do corte tudo sai e o texto some sozinho, como o fade do libass.
   * - 'cinza': a sombra vira a automática (#222222 acompanhando o fo); as coloridas só abaixo do corte.
   */
  letShadowsFollowText(section, numLayers = 1) {
    const textAlpha = section.foreColor.a;
    // Opacidade do texto em cada cópia (com N tipos de sombra o texto é desenhado N vezes, cada uma mais transparente).
    const copyAlpha = numLayers > 1 && textAlpha < 254 ? 255 * (1 - Math.pow(1 - textAlpha / 255, 1 / numLayers)) : textAlpha;
    const cutoff = ((this.fadeShadowCutoff ?? DEFAULT_HIERARCHY_CUTOFF) / 100) * 255;
    for (const [type, color] of [...section.shadowColors]) {
      if (color.a >= 254) continue;
      if (Math.abs(color.a - textAlpha) >= Math.abs(color.a - 254)) continue;

      if (this.shadowFade === 'cor') {
        if (textAlpha < cutoff || section.foreColor.isEmpty) {
          section.shadowColors.delete(type);
          continue;
        }
        if (type !== ShadowType.Glow) {
          // Só o contorno (Glow) vai para a cor do texto. A sombra suave/dura/relevo deslocada na cor do texto vira
          // um borrão claro em volta das letras ("rastro de desfoque"): a escura acompanha o texto (#222222 com o
          // fo dele, que é quase a mesma cor) e a colorida fica como está até o corte.
          if (isNearAutoEdgeColor(color)) section.shadowColors.set(type, Color.fromArgb(textAlpha, 0x22, 0x22, 0x22));
          continue;
        }
        // r = 1 na sombra opaca, 0 no corte: o contorno chega à cor do texto exatamente no corte.
        // O contorno com "ec" é opaco e fica por baixo do texto. Se ele é mais escuro que o texto (texto claro, contorno
        // preto), com o texto da cópia ainda transparente ele aparece através das letras e elas escurecem por um quadro
        // antes de ficarem opacas (piscada, bem visível com mais fps): aí r não passa do que a opacidade do texto em
        // cada cópia permite. Se o contorno é mais claro (texto preto com contorno colorido), é ele que faz o texto
        // aparecer: a conta continua a do contorno, senão o texto some (preto com contorno preto).
        const text = section.foreColor;
        const darkerOutline = luminance(color) < luminance(text);
        const r = Math.max(0, Math.min(1, ((darkerOutline ? Math.min(color.a, copyAlpha) : color.a) - cutoff) / (254 - cutoff)));
        const mix = (from, to) => Math.round(to + (from - to) * r);
        section.shadowColors.set(type, Color.fromArgb(254, mix(color.r, text.r), mix(color.g, text.g), mix(color.b, text.b)));
        continue;
      }

      if (!isNearAutoEdgeColor(color) && color.a >= cutoff) continue;
      if (textAlpha === 0) section.shadowColors.delete(type);
      else section.shadowColors.set(type, Color.fromArgb(textAlpha, 0x22, 0x22, 0x22));
    }
  }

  /** Multiple shadow types on one subtitle are supported by duplicating it. */
  expandLineForMultiShadows(lineIndex) {
    const line = this.lines[lineIndex];
    let maxNumShadows = Math.max(...line.sections.map((s) => s.shadowColors.size));
    if (maxNumShadows <= 1) return 1;

    const ordered = [ShadowType.SoftShadow, ShadowType.HardShadow, ShadowType.Bevel, ShadowType.Glow];
    let layerTypes = line.sections.map((s) => ordered.filter((t) => s.shadowColors.has(t)));
    if (this.maxLayers != null) {
      // Opção experimental: só as camadas preferidas (contorno primeiro), na ordem de desenho de sempre
      layerTypes = layerTypes.map((types) => {
        const keep = preferredShadowTypes(types, this.maxLayers);
        return types.filter((t) => keep.includes(t));
      });
      line.sections.forEach((s, i) => {
        for (const t of [...s.shadowColors.keys()]) if (!layerTypes[i].includes(t)) s.shadowColors.delete(t);
      });
      maxNumShadows = Math.max(...layerTypes.map((t) => t.length));
      if (maxNumShadows <= 1) return 1;
    }

    this.lines.splice(lineIndex, 1);
    for (let layerIdx = 0; layerIdx < maxNumShadows; layerIdx++) {
      const shadowLine = line.clone();
      shadowLine.sections.forEach((section, sectionIdx) => {
        if (this.tagHierarchy) splitTextOpacity(section, maxNumShadows);
        const types = layerTypes[sectionIdx];
        if (layerIdx > 0) section.backColor = Color.Empty;
        if (layerIdx < types.length) {
          for (const t of [...section.shadowColors.keys()]) if (t !== types[layerIdx]) section.shadowColors.delete(t);
        } else {
          section.shadowColors.clear();
        }
      });
      this.lines.splice(lineIndex + layerIdx, 0, shadowLine);
    }
    return maxNumShadows;
  }

  /**
   * The mobile apps have an unchangeable black background. Overlap dark text with an invisible bright copy:
   * PC shows the dark text, Android (no transparency support) shows the bright one.
   */
  expandLineForDarkText(lineIdx) {
    const line = this.lines[lineIdx];
    // Com maxLayers (experimental) a cópia clara do Android também é uma camada a menos
    if (this.maxLayers != null || !line.androidDarkTextHackAllowed || !line.sections.some((s) => s.foreColor.a > 0 && isDark(s.foreColor))) return 1;

    const brightLine = line.clone();
    for (const section of brightLine.sections) {
      if (section.foreColor.a > 0 && isDark(section.foreColor)) section.foreColor = brighten(section.foreColor);
      section.foreColor = changeAlpha(section.foreColor, 0);
      section.backColor = changeAlpha(section.backColor, 0);
      section.shadowColors.clear();
    }
    this.lines.splice(lineIdx + 1, 0, brightLine);
    return 2;
  }

  /**
   * Works around several YouTube padding/line-height/flicker bugs by surrounding every line of text
   * with padding sections (see the long comment in the C# original).
   */
  applyManualLinePadding() {
    for (const line of this.lines) {
      this.applyManualLinePaddingToLine(line);
      avoidZeroDurationKaraoke(line);
    }
  }

  applyManualLinePaddingToLine(line) {
    if (line.verticalTextType === VerticalTextType.Positioned) return;

    SubtitleDocument.moveLineBreaksToSeparateSections(line);

    // A (hopefully) unique color combination so padding sections won't be merged with others during upload
    const hiddenTemplate = new Section();
    hiddenTemplate.backColor = Color.fromArgb(0, 130, 140, 150);
    hiddenTemplate.foreColor = Color.fromArgb(0, 160, 170, 180);

    const zw = this.noWrapPadding ? WORD_JOINER : ZERO_WIDTH_SPACE;
    const paddingSpace = this.noWrapPadding ? NOWRAP_PADDING_SPACE : PADDING_SPACE;
    const createPadding = (template, text, startOffset) => {
      const padding = template.clone();
      padding.text = text;
      padding.rubyPart = RubyPart.None;
      padding.underline = false;
      padding.startOffset = startOffset;
      return padding;
    };

    let i = 0;
    while (i < line.sections.length) {
      const section = line.sections[i];
      let nextIdx = i + (section.rubyPart === RubyPart.Base ? 4 : 1);
      hiddenTemplate.scale = section.scale;

      if (section.text.includes('\r\n')) {
        line.sections[i] = createPadding(hiddenTemplate, section.text, section.startOffset);
        i = nextIdx;
        continue;
      }

      if (i === 0 || line.sections[i - 1].text.endsWith('\r\n')) {
        line.sections.splice(i, 0, createPadding(hiddenTemplate, zw, section.startOffset), createPadding(section, paddingSpace, section.startOffset));
        nextIdx += 2;
      }

      if (nextIdx === line.sections.length || line.sections[nextIdx].text.startsWith('\r\n')) {
        line.sections.splice(nextIdx, 0, createPadding(section, paddingSpace, section.startOffset), createPadding(hiddenTemplate, zw, section.startOffset));
        nextIdx += 2;
      }

      i = nextIdx;
    }
  }

  // ---------------------------------------------------------------- writing

  writeHead(w, positions, windowStyles, pens) {
    w.start('head');

    // The iOS app ignores the background color of the first pen (and maybe similar items), so write dummies.
    const dummyPos = new Line(TIME_BASE, TIME_BASE);
    dummyPos.position = { x: 0, y: 0 };
    this.writeWindowPosition(w, 0, dummyPos);
    for (const { id, item } of positions.items) this.writeWindowPosition(w, id, item);

    writeWindowStyle(w, 0, new Line(TIME_BASE, TIME_BASE));
    for (const { id, item } of windowStyles.items) writeWindowStyle(w, id, item);

    writePen(w, 0, new Section());
    for (const { id, item } of pens.items) writePen(w, id, item);

    w.end();
  }

  writeWindowPosition(w, id, position) {
    const pos = this.getWindowPosition(position);
    w.start('wp');
    w.attr('id', id);
    w.attr('ap', getAnchorPointId(pos.anchorPoint));
    w.attr('ah', pos.x);
    w.attr('av', pos.y);
    w.end();
  }

  /**
   * Âncora e posição (ah/av) do <wp> da linha. Com fitEdges (extensão do port), troca a âncora quando a legenda
   * ficaria espremida perto da borda.
   *
   * O player do YouTube (captions.js, 2026) limita a largura da janela pelo espaço até a borda, medido a partir do
   * ponto de âncora (l = ah * 0.96 + 2, em % da largura):
   *   âncora à esquerda: max-width = 98 - l;  à direita: l - 2;  no centro: 2 * min(l - 2, 98 - l).
   * Uma coluna de letras com \an2/\an5 em x = 48 px fica com 1,9% de largura: menor que uma letra. O texto quebra
   * em todo lugar possível e a legenda cresce para cima (só as últimas letras aparecem, com vãos enormes).
   * Com fitEdges, se o texto (largura estimada) não cabe, a âncora vai para o lado da borda e a posição é deslocada
   * para o texto ficar no mesmo lugar: a borda da caixa vira o ponto de âncora e o limite passa a ser a tela toda.
   * A justificação (ws) continua a da âncora original, então as linhas seguem centralizadas entre si.
   */
  getWindowPosition(line) {
    const pos = this.getYouTubePosition(line);
    const result = { anchorPoint: line.anchorPoint, x: pos.x, y: pos.y };
    if (!this.fitEdges || line.verticalTextType !== VerticalTextType.None) return result;

    const width = estimateTextWidth(line, this.videoDimensions);
    if (width <= 0) return result;
    const need = width * 1.1 + 1;
    const l = pos.x * 0.96 + 2;
    const [col, row] = anchorColumnRow(line.anchorPoint);
    let newCol = col;
    let newL = l;
    if (col === 1 && 2 * Math.min(l - 2, 98 - l) < need) {
      // centro: vai para o lado da borda mais próxima
      if (l < 50) { newCol = 0; newL = l - width / 2; } else { newCol = 2; newL = l + width / 2; }
    } else if (col === 0 && 98 - l < need) {
      newCol = 2; newL = l + width;
    } else if (col === 2 && l - 2 < need) {
      newCol = 0; newL = l - width;
    }
    if (newCol === col) return result;
    // Obs.: com âncora à esquerda o player divide a posição por (1 + 2 * fontSizeIncrement) da janela, mas esse
    // tamanho vem do pen do <p> (só existe em linha de um trecho; com o preenchimento nunca é o caso) ou da
    // configuração de quem assiste. Com o padrão (0) nada muda, então não há correção aqui.
    result.anchorPoint = ANCHOR_POINT_IDS[row * 3 + newCol];
    result.x = Math.min(Math.max(Math.round((newL - 2) / 0.96), 0), 100);
    return result;
  }

  writeBody(w, positions, windowStyles, pens) {
    w.start('body');
    for (const line of this.lines) writeLine(w, line, positions, windowStyles, pens, this.noWrapPadding ? WORD_JOINER : ZERO_WIDTH_SPACE);
    w.end();
  }

  /**
   * YouTube moves subtitles slightly toward the center (X=0% becomes 2%, 10% becomes 11.6%...).
   * Counteract this so subtitles are displayed where they should be.
   */
  getYouTubePosition(line) {
    const pixelPos = line.position ?? this.getDefaultPosition(line.anchorPoint);
    return {
      x: getYouTubeCoord(pixelPos.x, this.videoDimensions.width),
      y: getYouTubeCoord(pixelPos.y, this.videoDimensions.height),
    };
  }

  linePositionKey(line) {
    const pos = this.getWindowPosition(line);
    return `${pos.anchorPoint}|${pos.x}|${pos.y}`;
  }
}

// ---------------------------------------------------------------- reading helpers

/** XmlExtensions.GetIntAttribute: null if the attribute is missing, empty or not an int. */
function getIntAttribute(elem, name) {
  const value = elem.getAttribute(name);
  if (value == null || value === '') return null;
  return tryParseInt(value);
}

function getItemAtIndexSafe(list, index) {
  return index != null && index >= 0 && index < list.length ? list[index] : null;
}

function setItemAtIndexSafe(list, [index, item]) {
  // A negative id throws in C# (ArgumentOutOfRangeException from the list indexer)
  if (index < 0) throw new RangeError(`Invalid id: ${index}`);
  while (list.length <= index) list.push(null);
  list[index] = item;
}

function readWindowStyle(elem) {
  const id = getIntAttribute(elem, 'id') ?? 0;
  const windowStyle = new Line(TIME_BASE, TIME_BASE);
  const printDirection = getIntAttribute(elem, 'pd') ?? 0;
  const scrollDirection = getIntAttribute(elem, 'sd') ?? 0;
  [windowStyle.horizontalTextDirection, windowStyle.verticalTextType] = getTextDirections(printDirection, scrollDirection);
  return [id, windowStyle];
}

function readPen(elem) {
  const id = getIntAttribute(elem, 'id') ?? 0;
  const pen = new Section();

  pen.font = getFontName(getIntAttribute(elem, 'fs') ?? 0);
  pen.scale = getRealFontScale(getIntAttribute(elem, 'sz') ?? 100);

  pen.offset = getOffsetType(getIntAttribute(elem, 'of') ?? 1);
  pen.bold = (getIntAttribute(elem, 'b') ?? 0) !== 0;
  pen.italic = (getIntAttribute(elem, 'i') ?? 0) !== 0;
  pen.underline = (getIntAttribute(elem, 'u') ?? 0) !== 0;

  const fc = colorFromHtml(elem.getAttribute('fc') ?? '#FFFFFF');
  const fo = getIntAttribute(elem, 'fo') ?? 254;
  pen.foreColor = changeAlpha(fc, fo);

  const bc = colorFromHtml(elem.getAttribute('bc') ?? '#080808');
  const bo = getIntAttribute(elem, 'bo') ?? 192;
  pen.backColor = changeAlpha(bc, bo);

  const et = getIntAttribute(elem, 'et') ?? 0;
  if (et !== 0) {
    const shadowType = getEdgeType(et);
    const ec = elem.getAttribute('ec');
    let shadowColor;
    if (ec != null) {
      shadowColor = changeAlpha(colorFromHtml(ec), 254);
    } else {
      // Color.FromArgb(int, int, int, int) throws for components outside 0-255
      if (fo < 0 || fo > 255) throw new RangeError(`Invalid opacity: ${fo}`);
      shadowColor = Color.fromArgb(fo, 0x22, 0x22, 0x22);
    }
    pen.shadowColors.set(shadowType, shadowColor);
  }

  pen.rubyPart = getRubyPart(getIntAttribute(elem, 'rb') ?? 0);
  pen.packed = (getIntAttribute(elem, 'hg') ?? 0) !== 0;
  return [id, pen];
}

function readLine(elem, positions, windowStyles, pens, raw = false) {
  let t = getIntAttribute(elem, 't') ?? 0;
  let d = getIntAttribute(elem, 'd') ?? 5000;
  if (t === 1) {
    // Reverse Android workaround (see writeLine)
    t--;
    d++;
  }

  const start = TIME_BASE + t;
  const line = new Line(start, start + d);

  const position = getItemAtIndexSafe(positions, getIntAttribute(elem, 'wp'));
  if (position != null) {
    line.anchorPoint = position.anchorPoint;
    line.position = position.position;
  }

  const windowStyle = getItemAtIndexSafe(windowStyles, getIntAttribute(elem, 'ws'));
  if (windowStyle != null) {
    line.horizontalTextDirection = windowStyle.horizontalTextDirection;
    line.verticalTextType = windowStyle.verticalTextType;
  }

  const linePen = getItemAtIndexSafe(pens, getIntAttribute(elem, 'p'));
  for (const node of elem.childNodes) {
    if (node.nodeType === XmlNodeType.Text) line.sections.push(readTextSection(node, linePen, raw));
    else if (node.nodeType === XmlNodeType.Element) line.sections.push(readElementSection(node, pens, linePen, raw));
  }
  if (!raw) {
    removeSamiTags(line);
    undoWorkarounds(line);
  }
  return line;
}

// ---------------------------------------------------------------- truque SAMI (experimental)
//
// Extensão do port, de https://github.com/arcusmaximus/YTSubConverter/issues/101 (recusada no original por ser
// gambiarra). O app de celular não mostra o negrito/sublinhado do pen (b="1"/u="1"), mas interpreta as tags SAMI
// que vêm escritas no texto (&lt;b&gt;), como faz com o .srt enviado. No navegador elas também viram tags e o
// YouTube põe quebras de linha em volta; um <s> vazio no começo da linha faz o navegador ignorá-las. Para não
// aparecerem como texto no navegador, ficam no parêntese de um ruby (rp, escondido no PC): base = ZWJ, parêntese =
// as tags, texto do ruby vazio, parêntese vazio. O celular não tem ruby e mostra tudo em sequência, então lê as tags.
// No PC o negrito continua vindo do pen. Riscos (o motivo da recusa): na TV/console o comportamento não é conhecido
// (as tags podem aparecer como texto) e o YouTube pode corrigir isso e quebrar legendas já publicadas.

const ZERO_WIDTH_JOINER = '\u200d';
/** Tags na ordem em que abrem. O itálico do pen talvez já funcione no celular, mas vai junto por garantia. */
const SAMI_TAGS = [['b', (s) => s.bold], ['i', (s) => s.italic], ['u', (s) => s.underline]];
const SAMI_GROUP_FORE = Color.fromArgb(0, 0, 0, 0);
const SAMI_GROUP_TEXT = /^(?:<\/?[biu]>)+$/;

/**
 * Grupo ruby (4 trechos) que leva as tags no parêntese. O formato é sempre o mesmo (invisível, tamanho 1), para os
 * grupos de toda a legenda usarem só 3 pens: copiar o formato do trecho vizinho criava 3 pens novos para cada
 * cor/tamanho/sombra e mais que dobrava a taxa. Do vizinho só vem o tempo do karaokê.
 */
function samiGroup(template, tags) {
  const make = (text, rubyPart) => {
    const s = new Section(text);
    s.foreColor = SAMI_GROUP_FORE;
    s.backColor = Color.Empty;
    s.rubyPart = rubyPart;
    s.startOffset = template.startOffset;
    return s;
  };
  return [make(ZERO_WIDTH_JOINER, RubyPart.Base), make(tags, RubyPart.Parenthesis), make('', RubyPart.TextBefore), make('', RubyPart.Parenthesis)];
}

/**
 * Põe as tags SAMI de negrito/itálico/sublinhado em volta dos trechos que têm b/i/u no pen. Um ruby que já existe conta como
 * uma unidade (base + 3), com o formato da base.
 */
export function addSamiTags(line) {
  if (line.verticalTextType === VerticalTextType.Positioned) return;
  if (!line.sections.some((s) => SAMI_TAGS.some(([, has]) => has(s)))) return;

  const result = [];
  /** @type {string[]} */
  const open = [];
  const change = (template, wanted) => {
    let keep = 0;
    while (keep < open.length && wanted.includes(open[keep])) keep++;
    let tags = '';
    while (open.length > keep) tags += `</${open.pop()}>`;
    for (const t of wanted) if (!open.includes(t)) { tags += `<${t}>`; open.push(t); }
    if (tags) result.push(...samiGroup(template, tags));
  };
  let i = 0;
  let last = line.sections[0];
  while (i < line.sections.length) {
    const section = line.sections[i];
    const size = section.rubyPart === RubyPart.Base ? 4 : 1;
    change(section, SAMI_TAGS.filter(([, has]) => has(section)).map(([t]) => t));
    result.push(...line.sections.slice(i, i + size));
    last = section;
    i += size;
  }
  change(last, []);
  line.sections = result;
  line.samiTags = true;
}

/** Leitura: tira os grupos do truque SAMI (o negrito/sublinhado continua no pen) e marca a linha. */
function removeSamiTags(line) {
  const ss = line.sections;
  for (let i = 0; i + 3 < ss.length; i++) {
    if (
      ss[i].rubyPart === RubyPart.Base && ss[i].text === ZERO_WIDTH_JOINER &&
      ss[i + 1].rubyPart === RubyPart.Parenthesis && SAMI_GROUP_TEXT.test(ss[i + 1].text) &&
      ss[i + 2].text === '' && ss[i + 3].rubyPart === RubyPart.Parenthesis && ss[i + 3].text === ''
    ) {
      ss.splice(i, 4);
      line.samiTags = true;
      i--;
    }
  }
  if (line.samiTags && ss.length > 1 && ss[0].text === '') ss.shift();
}

/** Reverts the padding sections and karaoke tweaks added by the writer. */
function undoWorkarounds(line) {
  let i = 0;
  let prevStartOffset = 0;
  while (i < line.sections.length) {
    const section = line.sections[i];
    if (/^[\r\n]+$/.test(section.text) && line.sections.length > 1) {
      if ((i > 0 && line.sections[i - 1].scale === section.scale) || i === line.sections.length - 1)
        line.sections[i - 1].text += section.text;
      else
        line.sections[i + 1].text = section.text + line.sections[i + 1].text;

      section.text = '';
    }

    if (section.startOffset - prevStartOffset < 10) {
      section.startOffset = prevStartOffset;
      if (i > 0 && line.sections[i - 1].text.length === 0) {
        line.sections.splice(i - 1, 1);
        continue;
      }
      if (section.text.length === 0) {
        line.sections.splice(i, 1);
        continue;
      }
    } else {
      prevStartOffset = section.startOffset;
    }
    i += section.rubyPart === RubyPart.Base ? 4 : 1;
  }
}

function cleanText(text) {
  return toCrlf(
    text.replaceAll(PADDING_SPACE, '').replaceAll(NOWRAP_PADDING_SPACE, '').replaceAll(ZERO_WIDTH_SPACE, '').replaceAll(WORD_JOINER, ''),
  );
}

/** StringExtensions.ToCrlf */
function toCrlf(str) {
  return str.replace(/(?<!\r)\n/g, '\r\n').replace(/\r(?!\n)/g, '\r\n');
}

function readTextSection(node, linePen, raw = false) {
  const section = linePen?.clone() ?? createDefaultSection();
  section.text = raw ? node.value : cleanText(node.value);
  return section;
}

function readElementSection(elem, pens, linePen, raw = false) {
  const pen = getItemAtIndexSafe(pens, getIntAttribute(elem, 'p')) ?? linePen;
  const section = pen?.clone() ?? createDefaultSection();
  section.text = raw ? elem.innerText : cleanText(elem.innerText);

  const startOffsetMs = getIntAttribute(elem, 't');
  if (startOffsetMs != null) section.startOffset = startOffsetMs;
  return section;
}

function createDefaultSection() {
  const section = new Section();
  section.font = 'Roboto';
  section.backColor = Color.fromArgb(192, 8, 8, 8);
  section.foreColor = Color.fromArgb(255, 255, 255);
  return section;
}

function getPixelCoord(youtubeCoord, maxValue) {
  return f32(f32(f32(2 + f32(youtubeCoord * f32(0.96))) / 100) * maxValue);
}

function getTextDirections(printDirectionId, scrollDirectionId) {
  switch (printDirectionId) {
    case 1: return [HorizontalTextDirection.RightToLeft, VerticalTextType.None];
    case 2: return [scrollDirectionId === 0 ? HorizontalTextDirection.RightToLeft : HorizontalTextDirection.LeftToRight, VerticalTextType.Positioned];
    case 3: return [scrollDirectionId === 0 ? HorizontalTextDirection.LeftToRight : HorizontalTextDirection.RightToLeft, VerticalTextType.Rotated];
    default: return [HorizontalTextDirection.LeftToRight, VerticalTextType.None];
  }
}

function getEdgeType(id) {
  switch (id) {
    case 1: return ShadowType.HardShadow;
    case 2: return ShadowType.Bevel;
    case 3: return ShadowType.Glow;
    case 4: return ShadowType.SoftShadow;
    default: throw new RangeError(`Invalid edge type id: ${id}`);
  }
}

function getOffsetType(id) {
  switch (id) {
    case 0: return OffsetType.Subscript;
    case 1: return OffsetType.Regular;
    case 2: return OffsetType.Superscript;
    default: throw new RangeError(`Invalid offset type id: ${id}`);
  }
}

function getRubyPart(id) {
  switch (id) {
    case 1: return RubyPart.Base;
    case 2: return RubyPart.Parenthesis;
    case 4: return RubyPart.TextBefore;
    case 5: return RubyPart.TextAfter;
    default: return RubyPart.None;
  }
}

/**
 * Quebra a saída em linhas para ficar legível: uma linha por <wp>, <ws>, <pen> e <p>.
 * Só toca no que fica entre elementos (no texto das legendas "<" sempre sai como &lt;), então não muda o conteúdo.
 * Extensão do port: o original em C# escreve tudo numa linha só.
 */
export function insertLineBreaks(text) {
  text = text.replace(/\/><wp/g, '/>\n<wp');
  text = text.replace(/\/><ws/g, '/>\n<ws');
  text = text.replace(/\/><pen/g, '/>\n<pen');
  text = text.replace(/s><\/p><p t/g, 's></p>\n<p t');
  return text;
}

/** YouTube's upload breaks zero-duration karaoke segments, so give them 1ms instead. */
function avoidZeroDurationKaraoke(line) {
  for (let i = 1; i < line.sections.length; i++) {
    const prev = line.sections[i - 1];
    const section = line.sections[i];
    if (section.startOffset > 0 && prev.startOffset >= section.startOffset) section.startOffset = prev.startOffset + 1;
  }
}

function writeWindowStyle(w, id, style) {
  w.start('ws');
  w.attr('id', id);
  w.attr('ju', getJustificationId(style.anchorPoint));
  const [pd, sd] = getPrintAndScrollDirectionIds(style.horizontalTextDirection, style.verticalTextType);
  w.attr('pd', pd);
  w.attr('sd', sd);
  w.attr('wfo', '0');
  w.end();
}

/** Luminância aproximada (0–255) de uma cor, para comparar contorno e texto. */
function luminance(color) {
  return 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
}

/** Uma sombra preta/cinza-escura: trocar pela automática (#222222) não muda a cor de forma visível. */
function isNearAutoEdgeColor(color) {
  return color.r <= 0x44 && color.g <= 0x44 && color.b <= 0x44;
}

/**
 * Hierarquia de tags: as N cópias de uma linha com N tipos de sombra desenham o texto N vezes, então um texto com
 * opacidade a aparece com 1 - (1 - a)^N. Cada cópia fica com a fração que, somada, dá a opacidade pedida. A sombra
 * automática (#222222 sem "ec") acompanha o fo, então ela recebe a mesma fração.
 */
function splitTextOpacity(section, numLayers) {
  const alpha = section.foreColor.a;
  if (alpha === 0 || alpha >= 254) return;
  const layerAlpha = Math.max(1, Math.round(255 * (1 - Math.pow(1 - alpha / 255, 1 / numLayers))));
  for (const [type, color] of [...section.shadowColors]) {
    if ((color.toArgb() & 0xffffff) === 0x222222 && color.a === alpha) section.shadowColors.set(type, changeAlpha(color, layerAlpha));
  }
  section.foreColor = changeAlpha(section.foreColor, layerAlpha);
}

function writePen(w, id, format) {
  w.start('pen');
  w.attr('id', id);

  const fontStyleId = getFontStyleId(format.font);
  if (fontStyleId !== 0) w.attr('fs', fontStyleId);
  w.attr('sz', getYouTubeFontScale(format.scale));
  if (format.offset !== OffsetType.Regular) w.attr('of', getOffsetTypeId(format.offset));
  if (format.bold) w.attr('b', '1');
  if (format.italic) w.attr('i', '1');
  if (format.underline) w.attr('u', '1');

  w.attr('fc', colorToHtml(format.foreColor.isEmpty ? Color.Black : format.foreColor));
  w.attr('fo', format.foreColor.a);
  if (format.backColor.a > 0) w.attr('bc', colorToHtml(format.backColor));
  w.attr('bo', format.backColor.a);

  if (format.shadowColors.size > 0) {
    if (format.shadowColors.size > 1) throw new Error('YTT lines must be reduced to one shadow color before saving');
    const [type, color] = format.shadowColors.entries().next().value;
    if (color.a > 0) {
      w.attr('et', getEdgeTypeId(type));
      // With "ec" the shadow is fully opaque; without it (default #222222) it follows the foreground opacity.
      // So only write "ec" if we have to.
      if ((color.toArgb() & 0xffffff) !== 0x222222 || color.a !== format.foreColor.a) w.attr('ec', colorToHtml(color));
    }
  }

  if (format.rubyPart !== RubyPart.None) w.attr('rb', getRubyPartId(format.rubyPart));
  if (format.packed) w.attr('hg', '1');
  w.end();
}

function writeLine(w, line, positions, windowStyles, pens, workaroundChar = ZERO_WIDTH_SPACE) {
  if (line.sections.length === 0) return;

  let startMs = line.start - TIME_BASE;
  let durationMs = line.end - line.start;

  // Negative/zero start: use 1ms instead (Android doesn't position, or sometimes show, subtitles at 0ms)
  if (startMs <= 0) {
    durationMs -= -startMs + 1;
    startMs = 1;
  }
  if (durationMs <= 0) return;

  w.start('p');
  w.attr('t', startMs);
  w.attr('d', durationMs);
  if (line.sections.length === 1) w.attr('p', pens.idOf(line.sections[0]));
  w.attr('wp', positions.idOf(line));
  w.attr('ws', windowStyles.idOf(line));

  if (line.sections.length === 1) {
    w.text(line.sections[0].text);
  } else {
    // The server removes the pen of the first section unless the line has text outside any section.
    // A zero-width space after the first section avoids visual impact.
    const workaroundIdx = line.sections[0].rubyPart === RubyPart.None ? 0 : 3;
    // Truque SAMI (samiTags): um <s> vazio no começo faz o navegador ignorar as tags SAMI do texto
    if (line.samiTags) {
      w.start('s');
      w.attr('p', pens.idOf(line.sections[0]));
      w.end({ full: true });
    }
    line.sections.forEach((section, i) => {
      w.start('s');
      w.attr('p', pens.idOf(section));
      if (section.startOffset > 0) w.attr('t', Math.trunc(section.startOffset));
      w.text(section.text);
      w.end({ full: line.samiTags });
      if (i === workaroundIdx) w.text(workaroundChar);
    });
  }
  w.end();
}

function getYouTubeCoord(pixelCoord, maxValue) {
  let percentage = f32(f32(pixelCoord / maxValue) * 100);
  percentage = f32(f32(percentage - 2) / f32(0.96));
  percentage = Math.min(Math.max(percentage, 0), 100);
  return roundHalfEven(percentage);
}

/**
 * YouTube applies realScale = 1 + (yttScale - 1) / 4, so 200% gives 125% and the minimum is 75%.
 */
export function getRealFontScale(yttScale) {
  return f32(1 + f32(f32(f32(yttScale / 100) - 1) / 4));
}

export function getYouTubeFontScale(realScale) {
  const yttScale = Math.max(f32(1 + f32(f32(realScale - 1) * 4)), 0);
  return roundHalfEven(f32(yttScale * 100));
}

function lineAlignmentKey(line) {
  return `${getJustificationId(line.anchorPoint)}|${line.horizontalTextDirection}|${line.verticalTextType}`;
}

/** Key equivalent to NormalizedSectionFormatComparer (fonts and scales compared after YouTube's quantization). */
function normalizedSectionKey(s) {
  const shadows = [...s.shadowColors].map(([t, c]) => `${t}=${c.toArgb()}`).sort().join(',');
  return [
    s.bold, s.italic, s.underline,
    getFontName(getFontStyleId(s.font)),
    getYouTubeFontScale(s.scale),
    s.offset, s.foreColor.toArgb(), s.backColor.toArgb(), s.rubyPart, s.packed, shadows,
  ].join('|');
}

export class NormalizedSectionFormatComparer extends SectionFormatComparer {
  normalizeFont(font) {
    return getFontName(getFontStyleId(font));
  }

  normalizeScale(scale) {
    return getRealFontScale(getYouTubeFontScale(scale));
  }
}

const ANCHOR_POINT_IDS = [
  AnchorPoint.TopLeft, AnchorPoint.TopCenter, AnchorPoint.TopRight,
  AnchorPoint.MiddleLeft, AnchorPoint.Center, AnchorPoint.MiddleRight,
  AnchorPoint.BottomLeft, AnchorPoint.BottomCenter, AnchorPoint.BottomRight,
];

export function getAnchorPointId(anchorPoint) {
  const id = ANCHOR_POINT_IDS.indexOf(anchorPoint);
  if (id < 0) throw new RangeError(`Invalid anchor point: ${anchorPoint}`);
  return id;
}

export function getAnchorPointFromId(id) {
  const ap = ANCHOR_POINT_IDS[id];
  if (ap === undefined) throw new RangeError(`Invalid anchor point id: ${id}`);
  return ap;
}

/** [coluna (0 esquerda, 1 centro, 2 direita), linha (0 cima, 1 meio, 2 baixo)] da âncora. */
function anchorColumnRow(anchorPoint) {
  const id = getAnchorPointId(anchorPoint);
  return [id % 3, Math.floor(id / 3)];
}

/**
 * Largura aproximada (em % da largura do vídeo) da linha mais larga do texto como o YouTube desenha: fonte de 16 px
 * a cada 360 px de altura do player (captions.js) vezes a escala do trecho, com larguras médias de caractere.
 */
function estimateTextWidth(line, videoDimensions) {
  const emPercent = (16 / 360) * (videoDimensions.height / videoDimensions.width) * 100;
  let widest = 0;
  let current = 0;
  for (const section of line.sections) {
    const scale = section.offset !== OffsetType.Regular ? section.scale * 0.8 : section.scale;
    for (const ch of section.text) {
      if (ch === '\n') {
        widest = Math.max(widest, current);
        current = 0;
        continue;
      }
      current += charWidthEm(ch, section.bold) * scale * emPercent;
    }
  }
  return Math.max(widest, current);
}

function charWidthEm(ch, bold) {
  if (/[\u200b\u2060\r\ufeff]/.test(ch)) return 0;
  let w;
  if (ch === ' ' || ch === '\u00a0') w = 0.25;
  else if (/[\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(ch)) w = 1;
  else if (/[iIl.,:;'!|]/.test(ch)) w = 0.3;
  else if (/[A-Z0-9MWmw\u00c0-\u00de]/.test(ch)) w = 0.68;
  else w = 0.55;
  return bold ? w * 1.05 : w;
}

function getJustificationId(anchorPoint) {
  switch (anchorPoint) {
    case AnchorPoint.TopLeft: case AnchorPoint.MiddleLeft: case AnchorPoint.BottomLeft: return 0;
    case AnchorPoint.TopCenter: case AnchorPoint.Center: case AnchorPoint.BottomCenter: return 2;
    case AnchorPoint.TopRight: case AnchorPoint.MiddleRight: case AnchorPoint.BottomRight: return 1;
    default: throw new RangeError(`Invalid anchor point: ${anchorPoint}`);
  }
}

function getPrintAndScrollDirectionIds(hor, ver) {
  switch (ver) {
    case VerticalTextType.Positioned: return [2, hor === HorizontalTextDirection.RightToLeft ? 0 : 1];
    case VerticalTextType.Rotated: return [3, hor === HorizontalTextDirection.LeftToRight ? 0 : 1];
    default: return [hor === HorizontalTextDirection.LeftToRight ? 0 : 1, 0];
  }
}

function getEdgeTypeId(type) {
  switch (type) {
    case ShadowType.HardShadow: return 1;
    case ShadowType.Bevel: return 2;
    case ShadowType.Glow: return 3;
    case ShadowType.SoftShadow: return 4;
    default: throw new RangeError(`Invalid shadow type: ${type}`);
  }
}

function getOffsetTypeId(type) {
  switch (type) {
    case OffsetType.Subscript: return 0;
    case OffsetType.Regular: return 1;
    case OffsetType.Superscript: return 2;
    default: throw new RangeError(`Invalid offset type: ${type}`);
  }
}

function getRubyPartId(part) {
  switch (part) {
    case RubyPart.None: return 0;
    case RubyPart.Base: return 1;
    case RubyPart.Parenthesis: return 2;
    case RubyPart.TextBefore: return 4;
    case RubyPart.TextAfter: return 5;
    default: throw new RangeError(`Invalid ruby part: ${part}`);
  }
}

export function getFontStyleId(font) {
  switch (font?.toLowerCase()) {
    case 'courier new': case 'courier': case 'nimbus mono l': case 'cutive mono':
      return 1;
    case 'times new roman': case 'times': case 'georgia': case 'cambria': case 'pt serif caption':
      return 2;
    case 'deja vu sans mono': case 'dejavu sans mono': case 'lucida console': case 'monaco': case 'consolas': case 'pt mono':
      return 3;
    case 'comic sans ms': case 'impact': case 'handlee':
      return 5;
    case 'monotype corsiva': case 'urw chancery l': case 'apple chancery': case 'dancing script':
      return 6;
    case 'carrois gothic sc':
      return 7;
    default:
      return 0;
  }
}

export function getFontName(fontStyleId) {
  switch (fontStyleId) {
    case 1: return 'Courier New';
    case 2: return 'Times New Roman';
    case 3: return 'Lucida Console';
    case 5: return 'Comic Sans Ms';
    case 6: return 'Monotype Corsiva';
    case 7: return 'Carrois Gothic Sc';
    default: return 'Roboto';
  }
}

/**
 * Minimal equivalent of .NET's XmlWriter with default settings: XML declaration, no indentation,
 * `<e a="v" />` for empty elements, newlines in text normalized to "\n".
 */
class XmlWriter {
  constructor() {
    this.out = ['<?xml version="1.0" encoding="utf-8"?>'];
    this.stack = [];
    this.openTag = false;
  }

  closeStartTag() {
    if (this.openTag) {
      this.out.push('>');
      this.openTag = false;
      this.stack[this.stack.length - 1].hasContent = true;
    }
  }

  start(name) {
    this.closeStartTag();
    this.out.push('<', name);
    this.stack.push({ name, hasContent: false });
    this.openTag = true;
  }

  attr(name, value) {
    if (!this.openTag) throw new Error('Attributes must be written right after the element start');
    this.out.push(' ', name, '="', escapeAttr(String(value)), '"');
  }

  text(value) {
    if (value == null || value === '') return;
    checkChars(value);
    this.closeStartTag();
    this.out.push(escapeText(value));
  }

  /** @param {{full?: boolean}} [options] full: escreve <s></s> em vez de <s />, mesmo sem conteúdo */
  end({ full = false } = {}) {
    const elem = this.stack.pop();
    if (this.openTag && !elem.hasContent && !full) {
      this.out.push(' />');
      this.openTag = false;
    } else {
      this.closeStartTag();
      this.out.push('</', elem.name, '>');
    }
  }

  toString() {
    return this.out.join('');
  }
}

function escapeText(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r\n|\r|\n/g, '\n');
}

function escapeAttr(s) {
  return s
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/\t/g, '&#x9;').replace(/\n/g, '&#xA;').replace(/\r/g, '&#xD;');
}

function checkChars(s) {
  // XmlWriter (CheckCharacters = true) rejects characters that are invalid in XML 1.0
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/.test(s)) throw new Error(`Invalid XML character in text: ${JSON.stringify(s)}`);
}
