// Port of Formats/Ass/KaraokeTypes/*.cs and the type selection of AssKaraokeTypeTagHandler.cs.
//
// apply(context) receives the AssKaraokeStepContext:
// { document, originalLine, activeSectionsPerStep (SortedNumberMap offset -> active section count),
//   stepLine, stepIndex, numActiveSections, singingSections }
// and returns an iterable of lines.

import { BackColorAnimation, GlitchingCharAnimation, ForeColorAnimation, KaraokeColorAnimation, ShadowColorAnimation } from '../../animations/animations.js';
import { RubyPart, ShadowType } from '../../enums.js';
import { changeAlpha, Color } from '../../util/color.js';
import { CharacterRange } from '../../util/misc.js';
import { toInt, tryParseFloat, tryParseHexInt, tryParseInt } from '../../util/numbers.js';
import { TIME_BASE, addMs, frameToEndTime, minTime, roundTimeToFrameCenter, startTimeToFrame } from '../../util/time.js';
import { AssLine, getRequired } from './assModel.js';

const INT_MAX = 2147483647;

function removeAnimations(section, predicate) {
  section.animations = section.animations.filter((a) => !predicate(a));
}

export class SimpleKaraokeType {
  apply(context) {
    for (const singingSection of context.singingSections) {
      if (!singingSection.currentWordForeColor.isEmpty) {
        singingSection.foreColor = singingSection.currentWordForeColor;
        removeAnimations(singingSection, (a) => a instanceof ForeColorAnimation);
      }

      if (!singingSection.currentWordShadowColor.isEmpty) {
        for (const shadowType of [...singingSection.shadowColors.keys()]) {
          singingSection.shadowColors.set(shadowType, singingSection.currentWordShadowColor);
          removeAnimations(singingSection, (a) => a instanceof ShadowColorAnimation && a.shadowType === shadowType);
        }
      }

      if (!singingSection.currentWordOutlineColor.isEmpty && singingSection.shadowColors.has(ShadowType.Glow)) {
        singingSection.shadowColors.set(ShadowType.Glow, singingSection.currentWordOutlineColor);
        removeAnimations(singingSection, (a) => a instanceof ShadowColorAnimation && a.shadowType === ShadowType.Glow);
      }
    }
    return [context.stepLine];
  }
}

SimpleKaraokeType.instance = new SimpleKaraokeType();
AssLine.defaultKaraokeType = SimpleKaraokeType.instance;

export class FadeKaraokeType {
  apply(context) {
    applyFadeInKaraokeEffect(context.stepLine, context.singingSections);
    if (context.document?.tagHierarchy) applyFadeInDecorationOpacity(context.stepLine, context.singingSections);
    applyFadeOutKaraokeEffect(context.originalLine, context.stepLine, context.activeSectionsPerStep, context.stepIndex);
    return [context.stepLine];
  }
}

/** Os \\t de cor do trecho, com que a troca de cor do karaokê se compõe (ver KaraokeColorAnimation). */
export function colorTransforms(section) {
  return section.animations.filter((a) => a instanceof ForeColorAnimation && !(a instanceof KaraokeColorAnimation));
}

/** Dictionary.GetOrDefault: default(Color) is Color.Empty */
function getOrEmpty(map, key) {
  return map.has(key) ? map.get(key) : Color.Empty;
}

function applyFadeInKaraokeEffect(stepLine, singingSections) {
  const fadeEndTime = minTime(addMs(stepLine.start, 500), stepLine.end);
  for (const s of singingSections) {
    if (s.currentWordForeColor.isEmpty) {
      if (!s.foreColor.equals(s.secondaryColor))
        s.animations.push(new KaraokeColorAnimation(stepLine.start, s.secondaryColor, fadeEndTime, s.foreColor, 1, colorTransforms(s)));
    } else if (!s.currentWordForeColor.equals(s.secondaryColor)) {
      s.animations.push(new ForeColorAnimation(stepLine.start, s.secondaryColor, fadeEndTime, s.currentWordForeColor, 1));
    }

    if (!s.currentWordShadowColor.isEmpty) {
      for (const [shadowType, color] of s.shadowColors) {
        if (!s.currentWordShadowColor.equals(color))
          s.animations.push(new ShadowColorAnimation(shadowType, stepLine.start, color, fadeEndTime, s.currentWordShadowColor, 1));
      }
    }

    if (!s.currentWordOutlineColor.isEmpty && !s.currentWordOutlineColor.equals(getOrEmpty(s.shadowColors, ShadowType.Glow))) {
      s.animations.push(new ShadowColorAnimation(
        ShadowType.Glow, stepLine.start, getRequired(s.shadowColors, ShadowType.Glow), fadeEndTime, s.currentWordOutlineColor, 1));
    }
  }
}

/**
 * Extensão do port (hierarquia de tags, ver docs/hierarquia-de-tags.md): no C# só o texto da sílaba sai da opacidade
 * do \\2c e chega à do \\1c; a sombra, o contorno e a caixa aparecem inteiros no primeiro quadro, então a sílaba
 * "nasce" como um contorno preto antes do texto. Aqui o destaque (karaokê) é uma transição que também vale para as
 * decorações: elas começam com a mesma fração de opacidade que o texto (\\2c / cor final) e chegam à delas junto.
 */
function applyFadeInDecorationOpacity(stepLine, singingSections) {
  const fadeEndTime = minTime(addMs(stepLine.start, 500), stepLine.end);
  for (const s of singingSections) {
    const target = s.currentWordForeColor.isEmpty ? s.foreColor : s.currentWordForeColor;
    if (target.a === 0 || s.secondaryColor.a >= target.a) continue;
    const ratio = s.secondaryColor.a / target.a;
    const scaled = (c) => changeAlpha(c, toInt(c.a * ratio));

    for (const [shadowType, color] of s.shadowColors) {
      const existing = s.animations.find(
        (a) => a instanceof ShadowColorAnimation && a.shadowType === shadowType && a.startTime === stepLine.start && a.endTime === fadeEndTime,
      );
      if (existing) existing.startColor = scaled(existing.startColor);
      else if (color.a > 0) s.animations.push(new ShadowColorAnimation(shadowType, stepLine.start, scaled(color), fadeEndTime, color, 1));
    }

    if (!s.backColor.isEmpty && s.backColor.a > 0)
      s.animations.push(new BackColorAnimation(stepLine.start, scaled(s.backColor), fadeEndTime, s.backColor, 1));
  }
}

function applyFadeOutKaraokeEffect(originalLine, stepLine, activeSectionsPerStep, stepIdx) {
  let stepFirstSectionIdx = 0;
  for (let prevStepIdx = 0; prevStepIdx < stepIdx; prevStepIdx++) {
    const fadeStartTime = originalLine.start + activeSectionsPerStep.keys[prevStepIdx + 1];
    const fadeEndTime = addMs(fadeStartTime, 1000);

    const stepLastSectionIdx = activeSectionsPerStep.values[prevStepIdx] - 1;
    for (let sectionIdx = stepFirstSectionIdx; sectionIdx <= stepLastSectionIdx; sectionIdx++) {
      const s = stepLine.sections[sectionIdx];
      if (!s.currentWordForeColor.isEmpty && !s.currentWordForeColor.equals(s.foreColor))
        s.animations.push(new ForeColorAnimation(fadeStartTime, s.currentWordForeColor, fadeEndTime, s.foreColor, 1));

      if (!s.currentWordShadowColor.isEmpty) {
        for (const [shadowType, color] of s.shadowColors) {
          if (!s.currentWordShadowColor.equals(color))
            s.animations.push(new ShadowColorAnimation(shadowType, fadeStartTime, s.currentWordShadowColor, fadeEndTime, color, 1));
        }
      }

      if (!s.currentWordOutlineColor.isEmpty && !s.currentWordOutlineColor.equals(getOrEmpty(s.shadowColors, ShadowType.Glow))) {
        s.animations.push(new ShadowColorAnimation(
          ShadowType.Glow, fadeStartTime, s.currentWordOutlineColor, fadeEndTime, getRequired(s.shadowColors, ShadowType.Glow), 1));
      }
    }

    stepFirstSectionIdx = stepLastSectionIdx + 1;
  }
}

const LANGUAGE_CHARACTER_RANGES = [
  [new CharacterRange('A', 'Z'), new CharacterRange('a', 'z')],
  [CharacterRange.IdeographRange, CharacterRange.IdeographExtensionRange, CharacterRange.IdeographCompatibilityRange],
  [CharacterRange.HiraganaRange],
  [CharacterRange.KatakanaRange],
  [CharacterRange.HangulRange],
];

const RANDOM_CHARACTER_RANGES = [new CharacterRange(0x2300, 0x231a), new CharacterRange(0x231c, 0x23e1)];

function getGlitchKaraokeCharacterRanges(c) {
  for (const ranges of LANGUAGE_CHARACTER_RANGES) {
    if (ranges.some((r) => r.contains(c))) return ranges;
  }
  return RANDOM_CHARACTER_RANGES;
}

export class GlitchKaraokeType extends SimpleKaraokeType {
  apply(context) {
    const candidates = context.singingSections.filter((s) => s.rubyPart === RubyPart.None || s.rubyPart === RubyPart.Base);
    const singingSection = candidates.length > 0 ? candidates[candidates.length - 1] : null;
    if (singingSection == null || singingSection.text.length === 0) return [context.stepLine];

    super.apply(context);
    const glitchEndTime = frameToEndTime(startTimeToFrame(context.stepLine.start) + 1);
    const charRanges = getGlitchKaraokeCharacterRanges(singingSection.text.charCodeAt(0));
    singingSection.animations.push(new GlitchingCharAnimation(context.stepLine.start, glitchEndTime, charRanges));
    return [context.stepLine];
  }
}

export class CursorKaraokeType extends SimpleKaraokeType {
  /**
   * @param {string[]} cursors cursor texts (may contain override tags)
   * @param {number} intervalMs
   * @param {boolean} beforeSinging
   */
  constructor(cursors, intervalMs, beforeSinging) {
    super();
    this._cursors = cursors;
    this._intervalMs = toInt(intervalMs);
    this._beforeSinging = beforeSinging;
  }

  *apply(context) {
    super.apply(context);

    const startCursorStepIdx = toInt(toInt(context.stepLine.start - context.originalLine.start) / this._intervalMs);
    const endCursorStepIdx = toInt(toInt(context.stepLine.end - context.originalLine.start) / this._intervalMs);
    for (let cursorStepIdx = startCursorStepIdx; cursorStepIdx <= endCursorStepIdx; cursorStepIdx++) {
      const cursorStepLine = context.stepLine.clone();
      if (cursorStepIdx > startCursorStepIdx)
        cursorStepLine.start = roundTimeToFrameCenter(addMs(context.originalLine.start, Math.imul(cursorStepIdx, this._intervalMs)));

      if (cursorStepIdx < endCursorStepIdx)
        cursorStepLine.end = roundTimeToFrameCenter(addMs(context.originalLine.start, Math.imul(cursorStepIdx + 1, this._intervalMs)));

      if (cursorStepLine.start === cursorStepLine.end) continue;

      const cursorSectionIdx = this._beforeSinging ? context.numActiveSections - context.singingSections.length : context.numActiveSections;
      const initialFormatting = cursorStepLine.sections[Math.max(cursorSectionIdx - 1, 0)];
      const cursorSections = this._generateCursor(
        context.document,
        initialFormatting,
        this._cursors[cursorStepIdx % this._cursors.length],
      );
      cursorStepLine.sections.splice(cursorSectionIdx, 0, ...cursorSections);
      yield cursorStepLine;
    }
  }

  _generateCursor(doc, initialFormatting, cursor) {
    const section = initialFormatting.clone();
    section.text = '';
    const line = new AssLine(TIME_BASE, TIME_BASE);
    // Like the C# code, the context has no style: cursor tags that need one (e.g. "\c" without a value) fail.
    const context = {
      document: doc,
      initialStyle: null,
      initialStyleOptions: null,
      style: null,
      styleOptions: null,
      line,
      section,
      postProcessors: [],
    };
    doc.createTagSections(line, cursor, context);
    return line.sections;
  }
}

/**
 * Extensão do port (conceito do Carlos, docs/karaoke-gradiente.md): karaokê em gradiente. Uma paleta de cores é
 * empurrada pelo tempo do karaokê; as sílabas cantadas são partidas em letras para caber as cores.
 *
 * \ytktGradient(modo,[número],cor1,cor2,...)  (também \ytkt(Gradient,modo,...))
 * - Time: cada letra passa pela paleta inteira depois de cantada (número = duração em ms, padrão 800).
 *   É o \ytkt(Fade) com várias cores: precisa de um quadro por frame enquanto alguma letra está mudando.
 * - Stretch: a paleta inteira cobre o trecho já cantado (primeira letra = cor1, letra do cursor = última cor).
 * - Trail: a cor1 fica no cursor e as seguintes ficam para trás (número = letras por cor, padrão 2); o resto
 *   da linha acumula a última cor.
 * Stretch e Trail só mudam quando começa uma sílaba (um quadro por sílaba, como o karaokê simples).
 * Só a cor (RGB) do texto muda: a opacidade (\fad, \alpha, \1a) continua valendo.
 * Com \ytktFade na mesma linha (fade = true), a letra entra vindo do \2c (cor e opacidade) em vez de trocar de
 * uma vez: no Time a paleta começa no \2c; no Stretch/Trail a letra vai do \2c até a cor dela em 500 ms.
 * Os nomes dos modos são só em inglês, como os das outras tags (pedido do Carlos).
 */
export class GradientKaraokeType {
  /**
   * @param {'time'|'stretch'|'trail'} mode
   * @param {Color[]} colors
   * @param {number|null} amount
   */
  constructor(mode, colors, amount) {
    this.mode = mode;
    this.colors = colors;
    this.amount = amount;
    /** \\ytktFade na mesma linha */
    this.fade = false;
  }

  apply(context) {
    const { stepLine, originalLine, activeSectionsPerStep, numActiveSections } = context;
    if (this.colors.length === 0) return SimpleKaraokeType.instance.apply(context);

    // Momento em que cada trecho cantado começou (o passo em que ele ficou ativo).
    const sungAt = [];
    for (let step = 0, idx = 0; idx < numActiveSections; idx++) {
      while (activeSectionsPerStep.values[step] <= idx) step++;
      sungAt.push(roundTimeToFrameCenter(originalLine.start + activeSectionsPerStep.keys[step]));
    }

    // Parte os trechos cantados em letras ("partir as palavras até completar a janela de cores").
    const sung = [];
    const letters = [];
    for (let idx = 0; idx < numActiveSections; idx++) {
      const section = stepLine.sections[idx];
      const chars = section.rubyPart === RubyPart.None ? Array.from(section.text) : [section.text];
      if (chars.length <= 1) {
        sung.push(section);
        letters.push({ section, time: sungAt[idx], blank: section.text.trim().length === 0 });
        continue;
      }
      let previous = null;
      for (const ch of chars) {
        // Espaço vai junto com a letra anterior do mesmo trecho (não vira um trecho vazio no .ytt)
        if (previous != null && ch.trim().length === 0) {
          previous.text += ch;
          continue;
        }
        const part = section.clone();
        part.text = ch;
        sung.push(part);
        letters.push({ section: part, time: sungAt[idx], blank: ch.trim().length === 0 });
        previous = part;
      }
    }
    stepLine.sections.splice(0, numActiveSections, ...sung);

    const visible = letters.filter((l) => !l.blank);
    const n = visible.length;
    visible.forEach((letter, j) => {
      const s = letter.section;
      const unsung = s.secondaryColor;
      s.animations = s.animations.filter((a) => !(a instanceof ForeColorAnimation) || a.channel === 'alpha');
      if (this.mode === 'time') {
        const total = this.amount ?? 800;
        // Com fade, a paleta começa no \\2c (cor e opacidade): a letra entra em fade e já segue pelas cores.
        const palette = this.fade && !unsung.isEmpty ? [unsung, ...this.colors] : this.colors;
        const segment = total / Math.max(1, palette.length - 1);
        const target = (k) => (k === 0 && palette[0] === unsung ? unsung : withRgbOf(s.foreColor, palette[k]));
        const startColor = target(0);
        for (let k = 1; k < palette.length; k++) {
          const anim = new ForeColorAnimation(
            addMs(letter.time, (k - 1) * segment), target(k - 1), addMs(letter.time, k * segment), target(k), 1);
          anim.channel = k === 1 && palette[0] === unsung ? 'all' : 'rgb';
          s.animations.push(anim);
        }
        s.foreColor = startColor;
        if (palette.length === 1) s.foreColor = withRgbOf(s.foreColor, palette[0]);
      } else {
        const color = this.mode === 'trail'
          ? this.colors[Math.min(toInt((n - 1 - j) / Math.max(1, toInt(this.amount ?? 2))), this.colors.length - 1)]
          : paletteAt(this.colors, n > 1 ? j / (n - 1) : 0);
        s.foreColor = withRgbOf(s.foreColor, color);
        // Com fade, a letra cantada há menos de 500 ms ainda está saindo do \\2c.
        if (this.fade && !unsung.isEmpty && addMs(letter.time, 500) > stepLine.start) {
          s.animations.push(new ForeColorAnimation(letter.time, unsung, addMs(letter.time, 500), s.foreColor, 1));
        }
      }
    });
    if (this.fade && context.document?.tagHierarchy) {
      const justSung = visible.filter((l) => l.time >= stepLine.start).map((l) => l.section);
      applyFadeInDecorationOpacity(stepLine, justSung);
    }
    return [stepLine];
  }
}

function withRgbOf(current, color) {
  return Color.fromArgb(current.isEmpty ? 255 : current.a, color.r, color.g, color.b);
}

function paletteAt(colors, x) {
  const pos = Math.max(0, Math.min(1, x)) * (colors.length - 1);
  const i = Math.floor(pos);
  if (i >= colors.length - 1) return colors[colors.length - 1];
  const f = pos - i;
  const a = colors[i];
  const b = colors[i + 1];
  const mix = (u, v) => Math.round(u + (v - u) * f);
  return Color.fromArgb(255, mix(a.r, b.r), mix(a.g, b.g), mix(a.b, b.b));
}

const GRADIENT_MODES = { time: 'time', stretch: 'stretch', trail: 'trail' };

/** Cor do .ass (&HBBGGRR&) para Color, sem depender de tags.js. */
function parseAssColor(text) {
  const bgr = tryParseHexInt(text.replaceAll('&', '').replaceAll('H', '').replaceAll('h', '').trim());
  if (bgr == null) return null;
  return Color.fromArgb(255, bgr & 255, (bgr >> 8) & 255, (bgr >> 16) & 255);
}

/** \ytktGradient(modo,[número],cores...) ou \ytkt(Gradient,modo,[número],cores...): args sem o "Gradient". */
function createGradientKaraokeType(args) {
  let rest = [...args];
  let mode = 'time';
  if (rest.length > 0 && GRADIENT_MODES[rest[0].toLowerCase()]) mode = GRADIENT_MODES[rest.shift().toLowerCase()];
  let amount = null;
  if (rest.length > 0 && !rest[0].includes('&') && tryParseFloat(rest[0]) != null) amount = tryParseFloat(rest.shift());
  const colors = rest.map(parseAssColor).filter((c) => c != null);
  return new GradientKaraokeType(mode, colors, amount);
}

const fadeKaraokeType = new FadeKaraokeType();
const glitchKaraokeType = new GlitchKaraokeType();

/**
 * \ytktCursor
 * \ytkt(Cursor,<cursor>)
 * \ytkt(Cursor,<formatting tags>,<cursor>)
 * \ytkt(Cursor,interval,<tags1>,<cursor1>,<tags2>,<cursor2>,...)
 */
function createCursorKaraokeType(args, beforeSinging) {
  let intervalMs;
  const cursors = [];
  if (args == null || args.length === 1) {
    intervalMs = 3600000;
    cursors.push('_');
  } else if (args.length === 2) {
    intervalMs = 3600000;
    cursors.push(args[1]);
  } else if (args.length === 3) {
    intervalMs = 3600000;
    cursors.push('{' + args[1] + '}' + args[2]);
  } else {
    intervalMs = tryParseInt(args[1]) ?? INT_MAX;
    for (let i = 2; i < args.length; i += 2) cursors.push('{' + args[i] + '}' + (i + 1 < args.length ? args[i + 1] : '_'));
  }
  return new CursorKaraokeType(cursors, intervalMs, beforeSinging);
}

/** AssKaraokeTypeTagHandler.GetKaraokeType */
export function createKaraokeType(typeName, args) {
  switch (typeName.toLowerCase()) {
    case 'fade': return fadeKaraokeType;
    case 'glitch': return glitchKaraokeType;
    case 'cursor': return createCursorKaraokeType(args, false);
    case 'lcursor': return createCursorKaraokeType(args, true);
    case 'gradient': return createGradientKaraokeType(args ? args.slice(1) : []);
    default: return SimpleKaraokeType.instance;
  }
}
