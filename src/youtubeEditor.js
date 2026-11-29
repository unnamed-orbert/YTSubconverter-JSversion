// Simula o que o editor de legendas do YouTube (YouTube Studio) faz com um .ytt/.srv3 (extensão do port).
//
// O editor trabalha com o XML do .ytt (não com as tags do .ass): quando a legenda é aberta e salva ali, o <head>
// se perde. As falas continuam no <body>, mas os ids que elas usam (p="…", ws="…", wp="…") deixam de apontar para
// alguma definição, e o player usa o padrão: texto branco simples, janela padrão e posição embaixo no centro.
// Aqui as definições do <head> são tiradas por grupo, para ver no preview o que cada perda causa.

import { decodeText } from './util/misc.js';

/**
 * @typedef {{positions?: boolean, windowStyles?: boolean, styles?: boolean}} EditorLoss
 * positions: as posições (<wp>); windowStyles: os estilos da janela (<ws>); styles: os estilos do texto (<pen>)
 */

/** Diz se alguma perda foi pedida. */
export function hasEditorLoss(loss) {
  return !!(loss && (loss.positions || loss.windowStyles || loss.styles));
}

const ELEMENTS = { positions: 'wp', windowStyles: 'ws', styles: 'pen' };

/**
 * Tira do <head> do .ytt as definições pedidas, como o editor do YouTube faz ao perder o <head>.
 * @param {string | Uint8Array} ytt
 * @param {EditorLoss} loss
 * @returns {string}
 */
export function simulateYouTubeEditor(ytt, loss) {
  let text = decodeText(ytt);
  if (!hasEditorLoss(loss)) return text;
  const tags = Object.entries(ELEMENTS).filter(([key]) => loss[key]).map(([, tag]) => tag);
  const element = new RegExp(`<(${tags.join('|')})\\b[^<>]*?(\\/>|>[\\s\\S]*?<\\/\\1\\s*>)`, 'g');
  return text.replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/, (head) => head.replace(element, ''));
}
