// Calculadora de "taxa" de uma legenda .ytt: quanto dado ela manda ao player por segundo de vídeo.
//
// Não existe no YTSubConverter original como código; o limite vem da seção "Limitations" do README dele:
//   "On browsers, YTT subtitles will not display if the compressed file size in bits of the JSON3 converted YTT
//    file divided by the total seconds runtime of the video is larger than 10240."
//   "On mobile, YTT subtitles making considerable utilization of effects such as transforms, fades, or movements
//    will not be displayed as an option to the viewer."
// Ou seja: no navegador o limite é a média do arquivo inteiro (json3 compactado, em bits, dividido pela duração do
// vídeo). Para celular e TV não há número documentado, então aqui só medimos onde o arquivo pesa mais.
//
// Teste do Carlos (04/12/2026): o limite não é aplicado de verdade. Acima dele a legenda vira um "talvez não funcione":
// pode aparecer, mas demorar para carregar ou travar a página do vídeo (um .ytt de 13,8 MB, ~140% do limite, funcionou).
// Por isso a página trata o limite como recomendado; 'over' quer dizer "acima do recomendado".

import { json3ToSrv3, looksLikeJson3, srv3ToJson3 } from './formats/json3.js';

/** Limite recomendado do navegador, em bits por segundo de vídeo (README do YTSubConverter, "Limitations"). */
export const BROWSER_LIMIT_BITS_PER_SECOND = 10240;
/**
 * TV: não há número documentado. Nos testes do Carlos no YouTube (2026-11-29) uma legenda de 310 bits/s apareceu na
 * TV e o limite parece ficar abaixo de 500. A calculadora usa 500 como limite estimado e 310 como o último valor
 * que funcionou; entre os dois é "não testado".
 */
export const TV_ESTIMATE_BITS_PER_SECOND = 500;
export const TV_TESTED_OK_BITS_PER_SECOND = 310;
/** A partir desta fração do limite o arquivo é mostrado como "perto do limite". */
export const NEAR_LIMIT = 0.8;

const encoder = new TextEncoder();
const utf8Length = (s) => encoder.encode(s).length;

/**
 * Mede o volume de dados da legenda (.ytt/srv3 ou json3).
 * @param {string} text conteúdo do arquivo
 * @param {{bucketMs?: number, windowMs?: number, top?: number}} [opts]
 *   bucketMs: tamanho da janela do pico "por segundo"; windowMs: janela dos trechos mais pesados; top: quantos trechos
 */
export function measureSubtitleRate(text, { bucketMs = 1000, windowMs = 10000, top = 5 } = {}) {
  text = String(text).replace(/^﻿/, '');
  const json = looksLikeJson3(text) ? srv3ToJson3(json3ToSrv3(text)) : srv3ToJson3(text);
  const json3Text = JSON.stringify(json);

  const counts = {
    events: json.events.length,
    segments: json.events.reduce((n, e) => n + e.segs.length, 0),
    pens: json.pens.length,
    windowStyles: json.wsWinStyles.length,
    windowPositions: json.wpWinPositions.length,
  };

  // Bytes de cada evento no json3 (+1 da vírgula), somados na janela em que o evento começa.
  const buckets = [];
  let firstStart = Infinity;
  let lastEnd = 0;
  const edges = [];
  for (const event of json.events) {
    const start = Math.max(0, event.tStartMs ?? 0);
    const end = start + Math.max(0, event.dDurationMs ?? 0);
    firstStart = Math.min(firstStart, start);
    lastEnd = Math.max(lastEnd, end);
    const i = Math.floor(start / bucketMs);
    while (buckets.length <= i) buckets.push({ start: buckets.length * bucketMs, events: 0, bytes: 0 });
    buckets[i].events++;
    buckets[i].bytes += utf8Length(JSON.stringify(event)) + 1;
    if (end > start) edges.push([start, 1], [end, -1]);
  }
  if (!Number.isFinite(firstStart)) firstStart = 0;

  let peak = { start: 0, events: 0, bytes: 0 };
  for (const b of buckets) if (b.bytes > peak.bytes) peak = b;

  // Mais linhas ao mesmo tempo na tela (quem termina num instante sai antes de quem começa nele).
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let onScreen = 0;
  const simultaneous = { count: 0, time: 0 };
  for (const [time, delta] of edges) {
    onScreen += delta;
    if (onScreen > simultaneous.count) Object.assign(simultaneous, { count: onScreen, time });
  }

  return {
    sourceBytes: utf8Length(text),
    json3Text,
    json3Bytes: utf8Length(json3Text),
    counts,
    firstStart,
    lastEnd,
    bucketMs,
    buckets,
    peak,
    windowMs,
    heaviest: heaviestWindows(buckets, Math.max(1, Math.round(windowMs / bucketMs)), bucketMs, top),
    simultaneous,
  };
}

/** Os `top` trechos de `size` janelas seguidas com mais bytes, sem sobreposição, do mais pesado ao mais leve. */
function heaviestWindows(buckets, size, bucketMs, top) {
  const sums = [];
  let bytes = 0;
  let events = 0;
  for (let i = 0; i < buckets.length; i++) {
    bytes += buckets[i].bytes;
    events += buckets[i].events;
    if (i >= size) {
      bytes -= buckets[i - size].bytes;
      events -= buckets[i - size].events;
    }
    if (bytes > 0) sums.push({ first: Math.max(0, i - size + 1), bytes, events });
  }
  sums.sort((a, b) => b.bytes - a.bytes || a.first - b.first);
  const chosen = [];
  for (const s of sums) {
    if (chosen.length >= top) break;
    if (chosen.some((c) => Math.abs(c.first - s.first) < size)) continue;
    chosen.push(s);
  }
  return chosen.map((c) => ({ start: c.first * bucketMs, end: (c.first + size) * bucketMs, bytes: c.bytes, events: c.events }));
}

/** Tamanho em bytes do texto compactado com gzip (como o YouTube entrega o json3). */
export async function gzipSize(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const reader = stream.getReader();
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return size;
    size += value.length;
  }
}

/**
 * Compara com o limite do navegador.
 * @param {number} compressedBytes json3 compactado
 * @param {number} durationMs duração do vídeo
 */
export function rateVerdict(compressedBytes, durationMs, limit = BROWSER_LIMIT_BITS_PER_SECOND) {
  const bits = compressedBytes * 8;
  const seconds = durationMs / 1000;
  const bitsPerSecond = seconds > 0 ? bits / seconds : Infinity;
  const ratio = bitsPerSecond / limit;
  return {
    bitsPerSecond,
    ratio,
    status: ratio > 1 ? 'over' : ratio >= NEAR_LIMIT ? 'near' : 'ok',
    /** Duração mínima do vídeo para este arquivo caber no limite. */
    minDurationMs: Math.ceil((bits / limit) * 1000),
    /** Maior json3 compactado que cabe nesta duração. */
    maxCompressedBytes: Math.floor((limit * seconds) / 8),
  };
}
