import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SrtDocument, SbvDocument } from '../src/formats/srt.js';

// .srt de teste do Carlos. O .json3 que o YouTube devolveu depois do envio tinha só a segunda entrada, com todo o
// texto literal (tags do .ass, <wp> e também o <b>) e pens/ws/wp vazios.
const SAMPLE = [
  '1',
  '00:00:01,000 --> 00:00:02,000 X1:100 X2:200 Y1:300 Y2:400',
  '{\\an8}<ws id="1"><font color="#ff0000">Olá</font> <i>mundo</i></ws>',
  '',
  '2',
  '00:00:02,000 --> 00:00:03,000',
  '{\\pos(10,20)\\c&H0000FF&\\b1}<wp id="2">Tudo</wp> <b>bem</b>',
].join('\r\n');
const RETURNED = '{\\pos(10,20)\\c&H0000FF&\\b1}<wp id="2">Tudo</wp> <b>bem</b>';

test('envio ao YouTube: reproduz o .json3 devolvido para o .srt de teste', () => {
  const doc = SrtDocument.parse(SAMPLE, { youtube: true });
  assert.equal(doc.lines.length, 1);
  assert.equal(doc.lines[0].start, 2000);
  assert.equal(doc.lines[0].end, 3000);
  assert.equal(doc.lines[0].sections.length, 1);
  assert.equal(doc.lines[0].text, RETURNED);
  assert.equal(doc.lines[0].sections[0].bold, false);
});

test('envio ao YouTube: sem outras tags, <b>/<i>/<u>/<font> continuam valendo', () => {
  const doc = SrtDocument.parse('1\r\n00:00:01,000 --> 00:00:02,000\r\n<b>Oi</b> {\\an8}<i>tudo</i>\r\n', { youtube: true });
  assert.deepEqual(doc.lines[0].sections.map((s) => [s.text, s.bold, s.italic]), [['Oi', true, false], [' {\\an8}', false, false], ['tudo', false, true]]);
});

test('envio ao YouTube: sem a opção, a leitura continua a mesma', () => {
  const doc = SrtDocument.parse(SAMPLE);
  assert.equal(doc.lines.length, 2);
  assert.equal(doc.lines[1].sections.at(-1).bold, true);
});

test('envio ao YouTube: .sbv também', () => {
  const sbv = '0:00:01.000,0:00:02.000 extra\r\nSome\r\n\r\n0:00:02.000,0:00:03.000\r\n<ws id="1"><b>Fica</b></ws>\r\n';
  const doc = SbvDocument.parse(sbv, { youtube: true });
  assert.deepEqual(doc.lines.map((l) => l.text), ['<ws id="1"><b>Fica</b></ws>']);
});
