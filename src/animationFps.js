// Opção experimental "fps das animações" (extensão do port, não existe no original).
//
// O YTSubConverter não olha o vídeo de verdade: os tempos das animações ficam num pseudo-vídeo fixo (começa em
// 1/1/2000, 29,97 fps) e ele gera um quadro (um <p> no .ytt) a cada 2 quadros desse
// pseudo-vídeo enquanto uma animação roda, ou seja ~15 por segundo. Aqui 30 = todo quadro do pseudo-vídeo. Quando o arquivo ainda está longe do limite do navegador (10240 bits/s, ver rate.js), dá
// para gastar o que sobra em mais quadros: fades, onda de \alpha, \t, \move e karaokê com transição ficam mais
// fluidos, e o arquivo fica mais pesado mais ou menos na proporção dos quadros.
//
// Num .ass a conta é direta (AssDocument com animationFps). Um .ytt/.json3 não guarda as animações, só os quadros
// prontos: aqui as tags são recuperadas (src/recover/recoverTags.js, heurística) e o .ytt é refeito com mais quadros.

import { loadDocument, convertDocument, getInputFormat } from './convert.js';
import { InputFormat } from './detect.js';
import { loadStyleOptions } from './formats/ass/index.js';
import { ORIGINAL_ANIMATION_FPS, normalizeAnimationFps } from './formats/ass/assDocument.js';
import { recoverTags } from './recover/recoverTags.js';
import { BROWSER_LIMIT_BITS_PER_SECOND, gzipSize, measureSubtitleRate } from './rate.js';

export { ORIGINAL_ANIMATION_FPS, MAX_ANIMATION_FPS, normalizeAnimationFps } from './formats/ass/assDocument.js';

/**
 * fps testados no modo automático: só na grade do pseudo-vídeo de 29,97 fps do original (30 = todo quadro dele).
 * 60 fica só como escolha manual, fora da grade e não testado.
 */
export const AUTO_FPS_CANDIDATES = [20, 24, 30];
/** Alvo padrão do automático: 80% do limite do navegador, para sobrar margem (a medida aqui é aproximada). */
export const DEFAULT_AUTO_TARGET = 0.8;

/** A entrada guarda só os quadros prontos (.ytt/.srv3/.json3): o fps passa pela recuperação das tags. */
export function needsRecoveryForFps(fileName, content) {
  const format = getInputFormat(fileName, content);
  return format === InputFormat.Ytt || format === InputFormat.Json3;
}

/**
 * Prepara a conversão com outro fps. Devolve uma função que lê o documento com o fps pedido; num .ytt/.json3 as tags
 * são recuperadas uma vez só (é a parte demorada) e cada fps refaz o .ass recuperado.
 * @param {string} fileName
 * @param {string | Uint8Array} content
 * @param {object} [loadOptions] opções de loadDocument (tagHierarchy, srtTags...)
 * @param {{captureRadius?: number}} [recoverOptions]
 * @returns {Promise<{recovered: boolean, load: (fps: number | null) => Promise<import('./formats/subtitleDocument.js').SubtitleDocument>}>}
 */
export async function prepareFpsSource(fileName, content, loadOptions = {}, recoverOptions = {}) {
  if (!needsRecoveryForFps(fileName, content)) {
    return { recovered: false, load: (fps) => loadDocument(fileName, content, { ...loadOptions, animationFps: fps }) };
  }
  const original = await loadDocument(fileName, content, loadOptions);
  const result = recoverTags({ lines: original.lines, videoDimensions: original.videoDimensions }, recoverOptions);
  const styleOptions = result.styleOptionsXml && result.styles?.some((s) => s.shadowTypes.length > 1)
    ? loadStyleOptions(result.styleOptionsXml)
    : undefined;
  const assOptions = { tagHierarchy: loadOptions.tagHierarchy, ...(styleOptions ? { styleOptions } : {}) };
  return { recovered: true, load: (fps) => loadDocument('recuperado.ass', result.ass, { ...assOptions, animationFps: fps }) };
}

/** json3 compactado (bytes) e bits/s de um .ytt. Sem duração, usa o fim da última legenda. */
export async function measureYttRate(ytt, durationMs = null, gzip = gzipSize) {
  const stats = measureSubtitleRate(ytt);
  const compressed = await gzip(stats.json3Text);
  const ms = durationMs > 0 ? durationMs : stats.lastEnd;
  return { compressed, durationMs: ms, bitsPerSecond: ms > 0 ? (compressed * 8) / (ms / 1000) : Infinity };
}

/**
 * Modo automático: o maior fps (de AUTO_FPS_CANDIDATES) em que o .ytt fica até `target` do limite do navegador.
 * Testa primeiro o maior (se couber, acabou); senão sobe a partir do menor e para no primeiro que passa do alvo.
 * Se nem o primeiro couber, fica no fps original (null), que é o que o arquivo já teria.
 * @param {(fps: number | null) => Promise<string>} make gera o .ytt com o fps (null = original)
 * @param {{durationMs?: number | null, target?: number, limit?: number, candidates?: number[], gzip?: Function}} [opts]
 * @returns {Promise<{fps: number | null, ytt: string, bitsPerSecond: number, durationMs: number,
 *   tries: {fps: number, bitsPerSecond: number, fits: boolean}[], targetBitsPerSecond: number}>}
 */
export async function pickAnimationFps(make, {
  durationMs = null, target = DEFAULT_AUTO_TARGET, limit = BROWSER_LIMIT_BITS_PER_SECOND,
  candidates = AUTO_FPS_CANDIDATES, gzip = gzipSize,
} = {}) {
  const targetBitsPerSecond = limit * Math.min(Math.max(Number(target) || DEFAULT_AUTO_TARGET, 0.05), 1);
  const list = [...new Set(candidates.map(normalizeAnimationFps).filter(Boolean))].sort((a, b) => a - b);
  const tries = [];
  const attempt = async (fps) => {
    const ytt = await make(fps);
    const rate = await measureYttRate(ytt, durationMs, gzip);
    const entry = { fps, bitsPerSecond: rate.bitsPerSecond, fits: rate.bitsPerSecond <= targetBitsPerSecond };
    tries.push(entry);
    return { ...entry, ytt, durationMs: rate.durationMs };
  };

  let best = null;
  if (list.length) {
    const top = await attempt(list[list.length - 1]);
    if (top.fits) best = top;
    else {
      for (const fps of list.slice(0, -1)) {
        const r = await attempt(fps);
        if (!r.fits) break;
        best = r;
      }
    }
  }
  if (!best) {
    const r = await attempt(null);
    best = { ...r, fps: null };
  }
  tries.sort((a, b) => (a.fps ?? ORIGINAL_ANIMATION_FPS) - (b.fps ?? ORIGINAL_ANIMATION_FPS));
  return { fps: best.fps, ytt: best.ytt, bitsPerSecond: best.bitsPerSecond, durationMs: best.durationMs, tries, targetBitsPerSecond };
}

/**
 * Atalho para a CLI e os testes: converte para .ytt com o fps pedido ('auto' ou um número).
 * @param {object} yttOptions opções de YttDocument (fadeShadowCutoff, tagHierarchy...)
 */
export async function convertWithAnimationFps(fileName, content, fps, { loadOptions = {}, yttOptions = {}, durationMs = null, target, gzip } = {}) {
  const source = await prepareFpsSource(fileName, content, loadOptions);
  const make = async (f) => convertDocument(await source.load(f), '.ytt', yttOptions).save();
  if (fps === 'auto') return { recovered: source.recovered, ...(await pickAnimationFps(make, { durationMs, target, gzip })) };
  const n = normalizeAnimationFps(fps);
  const ytt = await make(n);
  return { recovered: source.recovered, fps: n, ytt, ...(await measureYttRate(ytt, durationMs, gzip ?? gzipSize)) };
}
