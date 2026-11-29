import { test } from 'node:test';
import assert from 'node:assert/strict';
import { srtTagsToAss, convertText, hasSrtTags } from '../src/srtTags.js';
import { loadDocument, convertDocument } from '../src/convert.js';

// .srt de teste do Carlos: tags do .ass, do .ytt (<ws>, <wp>) e HTML misturadas.
const SAMPLE = [
  '1',
  '00:00:01,000 --> 00:00:02,000 X1:100 X2:200 Y1:300 Y2:400',
  '{\\an8}<ws id="1"><font color="#ff0000">Olá</font> <i>mundo</i></ws>',
  '',
  '2',
  '00:00:02,000 --> 00:00:03,000',
  '{\\pos(10,20)\\c&H0000FF&\\b1}<wp id="2">Tudo</wp> <b>bem</b>',
].join('\r\n');

const dialogues = (ass) => ass.split('\r\n').filter((l) => l.startsWith('Dialogue:'));

test('tags do .srt: vira .ass com as tags convertidas e os ids do .ytt como estilos', () => {
  assert.equal(hasSrtTags(SAMPLE), true);
  const ass = srtTagsToAss(SAMPLE);
  assert.deepEqual(dialogues(ass), [
    'Dialogue: 0,0:00:01.00,0:00:02.00,ws1,,0,0,0,,{\\an8\\c&H0000FF&}Olá{\\c} {\\i1}mundo{\\i0}',
    'Dialogue: 0,0:00:02.00,0:00:03.00,wp2,,0,0,0,,{\\pos(10,20)\\c&H0000FF&\\b1}Tudo {\\b1}bem{\\b0}',
  ]);
  assert.match(ass, /^Style: wp2,/m);
  assert.match(ass, /^Style: ws1,/m);
});

test('tags do .srt: ids de wp, ws e pen juntos dão um estilo só, e quebras viram \\N', () => {
  assert.deepEqual(convertText('<p p="3"><wp id="2"><ws id="1">A\r\nB</ws></wp></p>'), { text: 'A\\NB', style: 'wp2-ws1-p3' });
  assert.deepEqual(convertText('Sem tags'), { text: 'Sem tags', style: 'Default' });
});

test('tags do .srt: o .ytt sai com posição, cor, negrito e itálico', async () => {
  const doc = await loadDocument('x.srt', SAMPLE, { srtTags: true });
  const [a, b] = doc.lines;
  assert.equal(a.anchorPoint, 'TopCenter');
  assert.deepEqual(a.sections.map((s) => [s.text, s.italic, s.foreColor.r, s.foreColor.g]), [['Olá', false, 255, 0], [' ', false, 255, 255], ['mundo', true, 255, 255]]);
  assert.deepEqual(b.position, { x: 10, y: 20 });
  assert.ok(b.sections.every((s) => s.bold && s.foreColor.r === 255 && s.foreColor.g === 0));
  assert.match(convertDocument(doc, '.ytt').save(), /<pen [^>]*b="1"[^>]*fc="#FF0000"/);
});

test('tags do .srt: sem a opção o .srt é lido como antes', async () => {
  const doc = await loadDocument('x.srt', SAMPLE);
  assert.equal(doc.constructor.name, 'SrtDocument');
  assert.match(doc.lines[0].text, /^\{\\an8\}/);
});
