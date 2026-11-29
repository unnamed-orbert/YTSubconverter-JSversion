import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanSrtText, hasSrtCleanup } from '../src/srtCleanup.js';
import { loadDocument } from '../src/convert.js';

const SAMPLE = [
  '1',
  '00:00:01,000 --> 00:00:02,000 X1:100 X2:200 Y1:300 Y2:400',
  '{\\an8}<ws id="1"><font color="#ff0000">Olá</font> <i>mundo</i></ws>',
  '',
  '2',
  '00:00:02,000 --> 00:00:03,000',
  '{\\pos(10,20)\\c&H0000FF&\\b1}<wp id="2">Tudo</wp> <b>bem</b>',
  '',
].join('\r\n');

const textOf = (out) => out.split('\r\n').filter((l, i) => i % 4 === 2);

test('limpeza .srt: sem opções não muda nada', () => {
  assert.equal(cleanSrtText(SAMPLE).text, SAMPLE);
  assert.equal(hasSrtCleanup({}), false);
  assert.equal(hasSrtCleanup({ styles: true }), true);
});

test('limpeza .srt: só posições', () => {
  const { text, removed } = cleanSrtText(SAMPLE, { positions: true });
  assert.deepEqual(textOf(text), ['<ws id="1"><font color="#ff0000">Olá</font> <i>mundo</i></ws>', '{\\c&H0000FF&\\b1}Tudo <b>bem</b>']);
  assert.match(text, /^00:00:01,000 --> 00:00:02,000$/m);
  assert.equal(removed.positions, 5);
});

test('limpeza .srt: só estilos da janela (<ws>)', () => {
  const { text } = cleanSrtText(SAMPLE, { windowStyles: true });
  assert.equal(textOf(text)[0], '{\\an8}<font color="#ff0000">Olá</font> <i>mundo</i>');
});

test('limpeza .srt: só estilos', () => {
  const { text } = cleanSrtText(SAMPLE, { styles: true });
  assert.deepEqual(textOf(text), ['{\\an8}<ws id="1">Olá mundo</ws>', '{\\pos(10,20)}<wp id="2">Tudo</wp> bem']);
});

test('limpeza .srt: remover todos deixa só o texto', () => {
  const { text } = cleanSrtText(SAMPLE, { positions: true, windowStyles: true, styles: true });
  assert.deepEqual(textOf(text), ['Olá mundo', 'Tudo bem']);
});

test('limpeza .srt: loadDocument aplica antes da leitura (só em .srt/.sbv)', async () => {
  const doc = await loadDocument('x.srt', SAMPLE, { srtCleanup: { positions: true, windowStyles: true, styles: true } });
  assert.deepEqual(doc.lines.map((l) => l.text), ['Olá mundo', 'Tudo bem']);
  assert.equal(doc.lines[0].sections.length, 1);
});
