import { test } from 'node:test';
import assert from 'node:assert/strict';
import { YttDocument } from '../src/formats/ytt.js';
import { simulateYouTubeEditor, hasEditorLoss } from '../src/youtubeEditor.js';

const YTT = `<?xml version="1.0" encoding="utf-8"?><timedtext format="3"><head>
<pen id="1" fc="#FF0000" b="1"/><ws id="1" ju="0"/><wp id="1" ap="0" ah="10" av="10"/>
</head><body><p t="0" d="1000" p="1" ws="1" wp="1">Olá</p></body></timedtext>`;

test('editor do YouTube: sem perdas o .ytt fica igual', () => {
  assert.equal(simulateYouTubeEditor(YTT, {}), YTT);
  assert.equal(hasEditorLoss({ windowStyles: true }), true);
});

test('editor do YouTube: cada grupo sai do <head> separado', () => {
  const styles = simulateYouTubeEditor(YTT, { styles: true });
  assert.doesNotMatch(styles, /<pen /);
  assert.match(styles, /<ws id="1"/);
  assert.match(styles, /<wp id="1"/);
  assert.match(styles, /p="1" ws="1" wp="1">Olá/, 'o <body> não muda');

  const all = simulateYouTubeEditor(YTT, { positions: true, windowStyles: true, styles: true });
  assert.doesNotMatch(all, /<(pen|ws|wp) /);
});

test('editor do YouTube: sem o <head> a fala fica com o estilo e a posição padrão', () => {
  const before = YttDocument.parse(YTT).lines[0];
  const after = YttDocument.parse(simulateYouTubeEditor(YTT, { positions: true, windowStyles: true, styles: true })).lines[0];
  assert.equal(after.text, 'Olá');
  assert.equal(before.sections[0].bold, true);
  assert.equal(after.sections[0].bold, false);
  assert.notDeepEqual(after.position, before.position);
});
