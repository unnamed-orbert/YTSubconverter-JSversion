// Calculadora de taxa da área de debug (src/rate.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BROWSER_LIMIT_BITS_PER_SECOND, gzipSize, measureSubtitleRate, rateVerdict } from '../src/rate.js';
import { parseDuration } from '../web/ratePanel.js';

const YTT = '<?xml version="1.0" encoding="utf-8"?><timedtext format="3"><head>'
  + '<pen id="0"/><pen id="1" b="1" fc="#FF0000"/><ws id="0"/><wp id="0" ap="7" ah="50" av="100"/><wp id="1" ap="1"/></head><body>'
  + '<p t="0" d="2000" wp="0" ws="0"><s p="1">Um</s><s t="500"> dois</s></p>'
  + '<p t="1500" d="1000" wp="1"><s>Três</s></p>'
  + '<p t="12000" d="500">quatro</p>'
  + '</body></timedtext>';

test('conta <p>, <s>, pens, ws e wp e acha o pico e as linhas simultâneas', () => {
  const m = measureSubtitleRate(YTT);
  assert.deepEqual(m.counts, { events: 3, segments: 4, pens: 2, windowStyles: 1, windowPositions: 2 });
  assert.equal(m.firstStart, 0);
  assert.equal(m.lastEnd, 12500);
  assert.equal(m.peak.start, 0); // o primeiro <p> tem dois <s>: mais bytes
  assert.equal(m.peak.events, 1);
  assert.equal(m.buckets[0].events + m.buckets[1].events + m.buckets[12].events, 3);
  assert.deepEqual(m.simultaneous, { count: 2, time: 1500 });
  const json = JSON.parse(m.json3Text);
  assert.equal(json.pens[1].fcForeColor, 0xff0000);
  assert.equal(json.events[0].segs[1].tOffsetMs, 500);
  assert.equal(m.json3Bytes, Buffer.byteLength(m.json3Text));
});

test('os trechos mais pesados não se sobrepõem e vêm do mais pesado ao mais leve', () => {
  const ps = [];
  for (let i = 0; i < 50; i++) ps.push(`<p t="${i * 100}" d="100">denso ${i}</p>`); // 0–5 s: denso
  ps.push('<p t="30000" d="1000">sozinho</p>');
  const m = measureSubtitleRate(`<timedtext format="3"><body>${ps.join('')}</body></timedtext>`, { windowMs: 10000 });
  assert.ok(m.heaviest.length >= 2);
  assert.equal(m.heaviest[0].events, 50);
  assert.ok(m.heaviest[0].bytes > m.heaviest[1].bytes);
  assert.ok(Math.abs(m.heaviest[0].start - m.heaviest[1].start) >= 10000);
});

test('json3 de entrada é medido igual ao .ytt equivalente', () => {
  const json = JSON.stringify({ wireMagic: 'pb3', pens: [{}], events: [{ tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: 'Oi' }] }] });
  const m = measureSubtitleRate(json);
  assert.equal(m.counts.events, 1);
  assert.equal(m.lastEnd, 1000);
});

test('limite do navegador: 10240 bits por segundo de vídeo, com o json3 compactado', async () => {
  assert.equal(BROWSER_LIMIT_BITS_PER_SECOND, 10240);
  // 128 KB compactados = 1048576 bits: cabem em 102,4 s
  const bytes = 128 * 1024;
  assert.equal(rateVerdict(bytes, 102400).status, 'near');
  assert.equal(rateVerdict(bytes, 102400).bitsPerSecond, 10240);
  assert.equal(rateVerdict(bytes, 100000).status, 'over');
  assert.equal(rateVerdict(bytes, 200000).status, 'ok');
  assert.equal(rateVerdict(bytes, 60000).minDurationMs, 102400);
  assert.equal(rateVerdict(bytes, 10000).maxCompressedBytes, 12800);

  const m = measureSubtitleRate(YTT);
  const gz = await gzipSize(m.json3Text);
  assert.ok(gz > 0 && gz < m.json3Bytes + 30);
});

test('duração digitada', () => {
  assert.equal(parseDuration('3:25'), 205000);
  assert.equal(parseDuration('1:02:03'), 3723000);
  assert.equal(parseDuration('205,5'), 205500);
  assert.equal(parseDuration(' '), null);
  assert.equal(parseDuration('abc'), null);
  assert.equal(parseDuration('0'), null);
});
