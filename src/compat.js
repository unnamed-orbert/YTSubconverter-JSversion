// Aviso de compatibilidade de um .ytt por aparelho (PC, celular, TV), mostrado na lista de arquivos convertidos.
//
// Taxa: o limite do navegador vem do README do YTSubConverter original (10240 bits/s, ver rate.js). No celular o
// limite parece o mesmo do navegador (teste do Carlos). Acima dele a legenda ainda pode funcionar (teste de 04/12/2026),
// então passar do limite é aviso, não erro. Na TV não há número documentado: 310 bits/s funcionou e o
// limite estimado fica abaixo de 500 (testes do Carlos, 2026-11-29).
// Legibilidade no celular: as mesmas regras do "Testar como usuário de smartphone" (web/phoneSim.js), que seguem o
// README original: fundo sempre preto opaco; o Android ignora a transparência (e mostra a cópia clara do texto
// escuro, quando ela existe); o iOS respeita a transparência e não mostra a cópia clara, então texto escuro fica
// preto no preto. Ruby, sub/sobrescrito e texto vertical só funcionam no PC.
// Negrito/sublinhado do pen não aparecem no celular (YTSubConverter issue #101); o truque SAMI experimental (ver
// addSamiTags em ytt.js) resolve isso, mas não foi testado na TV/console.

import { OffsetType, RubyPart, VerticalTextType } from './enums.js';
import { YttDocument } from './formats/ytt.js';
import { BROWSER_LIMIT_BITS_PER_SECOND, TV_ESTIMATE_BITS_PER_SECOND, TV_TESTED_OK_BITS_PER_SECOND, gzipSize, measureSubtitleRate, rateVerdict } from './rate.js';
import { brighten, isDark } from './util/color.js';

/** Contraste mínimo com o fundo preto para o texto ser legível (WCAG, texto grande). */
export const MIN_CONTRAST = 3;
/** Uma fala só conta como "escura" se ficar assim por pelo menos este tempo (quadros de fade passam rápido). */
export const MIN_DARK_MS = 300;

/** O conversor grava texto opaco como fo=254 (ver ytt.js), então 254 já conta como opaco. */
const OPAQUE = 254;

const hasText = (s) => /[^\s​-‍⁠﻿]/.test(s.text);

function luminance({ r, g, b }) {
  const c = (v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}

/** Contraste (WCAG) de uma cor sobre o preto, com a transparência misturando a cor com o preto. */
export function contrastOnBlack(color, alpha = 255) {
  const k = alpha / 255;
  return (luminance({ r: color.r * k, g: color.g * k, b: color.b * k }) + 0.05) / 0.05;
}

/** Cor do texto no app: no Android sempre opaca (e clara, se o conversor pôs a cópia clara); no iOS como está. */
function phoneForeContrast(line, section, android) {
  let color = section.foreColor;
  if (android) {
    if (line.androidDarkTextHackAllowed && color.a > 0 && isDark(color)) color = brighten(color);
    return contrastOnBlack(color);
  }
  return contrastOnBlack(color, color.a);
}

const brightOutline = (s) => [...s.shadowColors.values()].some((c) => c.a > 0 && contrastOnBlack(c, c.a) >= MIN_CONTRAST);

/**
 * Problemas de leitura no celular, por fala (texto da linha; os quadros de uma animação contam uma vez só).
 * @param {import('./model.js').Line[]} lines linhas lidas do .ytt (YttDocument.parse)
 */
export function phoneIssues(lines) {
  const sets = { darkAndroid: new Set(), darkIos: new Set(), outlined: new Set(), opacity: new Set(), hidden: new Set(), background: new Set(), pcOnly: new Set(), boldLost: new Set(), sami: new Set() };
  for (const line of lines) {
    const text = line.text.trim();
    const sections = line.sections.filter(hasText);
    if (!text || sections.length === 0) continue;
    const long = line.end - line.start >= MIN_DARK_MS;
    for (const s of sections) {
      // Texto invisível (alpha 0) aparece no Android; se a cor dele for escura, continua sumido no fundo preto.
      if (s.foreColor.a === 0) {
        if (phoneForeContrast(line, s, true) >= MIN_CONTRAST) sets.hidden.add(text);
      } else if (s.foreColor.a < OPAQUE) sets.opacity.add(text);
      if (long && s.foreColor.a > 0) {
        const outlined = brightOutline(s);
        const darkAndroid = phoneForeContrast(line, s, true) < MIN_CONTRAST;
        const darkIos = phoneForeContrast(line, s, false) < MIN_CONTRAST;
        if ((darkAndroid || darkIos) && outlined) sets.outlined.add(text);
        else {
          if (darkAndroid) sets.darkAndroid.add(text);
          if (darkIos) sets.darkIos.add(text);
        }
      }
      const bg = s.backColor;
      // Caixa colorida: no celular ela fica preta (a transparência da caixa também não vale, mas isso não atrapalha a leitura).
      // Quase preto (#080808, a caixa padrão do YouTube) conta como preto.
      if (bg.a > 0 && Math.max(bg.r, bg.g, bg.b) > 16) sets.background.add(text);
      if (s.rubyPart !== RubyPart.None || s.offset !== OffsetType.Regular) sets.pcOnly.add(text);
    }
    if (line.verticalTextType !== VerticalTextType.None) sets.pcOnly.add(text);
    if (line.samiTags) sets.sami.add(text);
    else if (sections.some((s) => s.bold || s.underline)) sets.boldLost.add(text);
  }
  return Object.fromEntries(Object.entries(sets).map(([k, v]) => [k, v.size]));
}

const worst = (levels) => (levels.includes('bad') ? 'bad' : levels.includes('warn') ? 'warn' : 'ok');
const pct = (v) => Math.round(v.ratio * 100);
const bps = (v) => Math.round(v.bitsPerSecond);

/**
 * Compatibilidade de um .ytt/srv3 (texto) por aparelho.
 * @param {string} ytt conteúdo do .ytt
 * @param {{durationMs?: number}} [opts] duração do vídeo; sem ela, o fim da última legenda
 * @returns {Promise<{bitsPerSecond: number, durationMs: number, devices: {pc: Device, phone: Device, tv: Device}}>}
 * @typedef {{level: 'ok'|'warn'|'bad', notes: {key: string, level: string, params?: object}[]}} Device
 */
export async function checkCompatibility(ytt, { durationMs } = {}) {
  const stats = measureSubtitleRate(ytt);
  const compressed = await gzipSize(stats.json3Text);
  const ms = durationMs ?? stats.lastEnd;
  const browser = rateVerdict(compressed, ms, BROWSER_LIMIT_BITS_PER_SECOND);
  const tv = rateVerdict(compressed, ms, TV_ESTIMATE_BITS_PER_SECOND);
  const rateParams = { bps: bps(browser), limit: BROWSER_LIMIT_BITS_PER_SECOND, pct: pct(browser) };
  const rateNote = browser.status === 'ok' ? null : { key: browser.status === 'over' ? 'compatRateOver' : 'compatRateNear', level: 'warn', params: rateParams };

  const pc = { notes: rateNote ? [rateNote] : [] };

  const doc = YttDocument.parse(String(ytt).replace(/^﻿/, ''));
  const issues = phoneIssues(doc.lines);
  const phone = { notes: rateNote ? [rateNote] : [] };
  const add = (count, key, level) => count > 0 && phone.notes.push({ key, level, params: { n: count } });
  // Texto que não dá para ler: o problema mais grave depois da taxa.
  if (issues.darkAndroid > 0 && issues.darkIos > 0) add(Math.max(issues.darkAndroid, issues.darkIos), 'compatDarkBoth', 'bad');
  else {
    add(issues.darkAndroid, 'compatDarkAndroid', 'bad');
    add(issues.darkIos, 'compatDarkIos', 'bad');
  }
  add(issues.outlined, 'compatDarkOutlined', 'warn');
  add(issues.hidden, 'compatHidden', 'warn');
  add(issues.opacity, 'compatOpacity', 'warn');
  add(issues.background, 'compatBackground', 'warn');
  add(issues.pcOnly, 'compatPcOnly', 'warn');
  add(issues.boldLost, 'compatBoldPhone', 'warn');
  add(issues.sami, 'compatSamiPhone', 'warn');

  const tvBps = bps(tv);
  const tvNote = tv.bitsPerSecond <= TV_TESTED_OK_BITS_PER_SECOND
    ? null
    : tv.status === 'over'
      ? { key: 'compatTvOver', level: 'bad', params: { bps: tvBps, limit: TV_ESTIMATE_BITS_PER_SECOND } }
      : { key: 'compatTvUntested', level: 'warn', params: { bps: tvBps, ok: TV_TESTED_OK_BITS_PER_SECOND, limit: TV_ESTIMATE_BITS_PER_SECOND } };
  const tvDevice = { notes: tvNote ? [tvNote] : [] };
  if (issues.sami > 0) tvDevice.notes.push({ key: 'compatSamiTv', level: 'warn', params: { n: issues.sami } });

  for (const d of [pc, phone, tvDevice]) d.level = worst(d.notes.map((n) => n.level));
  return { bitsPerSecond: browser.bitsPerSecond, durationMs: ms, issues, devices: { pc, phone, tv: tvDevice } };
}
