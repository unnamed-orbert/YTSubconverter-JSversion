// Truque SAMI (experimental): negrito/sublinhado no celular (YTSubConverter issue #101).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDocument, convertDocument } from '../src/convert.js';
import { YttDocument } from '../src/formats/ytt.js';
import { checkCompatibility } from '../src/compat.js';
import { RubyPart } from '../src/enums.js';
import { phoneLines, PhoneMode } from '../web/phoneSim.js';

const ASS = (text) => `[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: N,Arial,40,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,2,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:06.00,N,,0,0,0,,${text}
`;

async function ytt(text, options = {}) {
  const doc = await loadDocument('a.ass', ASS(text));
  return convertDocument(doc, '.ytt', options).save();
}

const body = (xml) => xml.slice(xml.indexOf('<body>'));

test('desligado por padrão: nada muda', async () => {
  const a = await ytt('It was very {\\b1}bold{\\b0} of you.');
  const b = await ytt('It was very {\\b1}bold{\\b0} of you.', { samiTags: false });
  assert.equal(a, b);
  assert.ok(!a.includes('&lt;b&gt;'));
});

test('ligado: <s> vazio no começo e tags escondidas no ruby, como na issue #101', async () => {
  const xml = await ytt('It was very {\\b1}bold{\\b0} of you.', { samiTags: true });
  const p = body(xml).match(/<p [^>]*>.*?<\/p>/s)[0];
  assert.match(p, /^<p [^>]*><s p="\d+"><\/s>/);
  assert.ok(p.includes('‍</s><s p="') && p.includes('">&lt;b&gt;</s>'), p);
  assert.ok(p.includes('">&lt;/b&gt;</s>'), p);
  // pens de ruby: base (rb=1), parêntese (rb=2), texto (rb=4)
  for (const rb of [1, 2, 4]) assert.match(xml, new RegExp(`<pen [^>]*rb="${rb}"`));
  // o trecho em negrito continua com b="1" para o PC
  assert.match(xml, /<pen [^>]*b="1"/);
});

test('itálico também vira tag', async () => {
  const xml = await ytt('Normal {\\i1}itálico', { samiTags: true });
  assert.ok(xml.includes('>&lt;i&gt;<') && xml.includes('>&lt;/i&gt;<'));
});

test('os grupos usam sempre os mesmos 3 pens', async () => {
  const xml = await ytt('{\\c&H0000FF&\\b1}a{\\c&H00FF00&}b{\\c&HFF0000&\\fs60}c{\\b0} d', { samiTags: true });
  assert.equal((xml.match(/<pen [^>]*rb=/g) || []).length, 3);
});

test('linha sem negrito/itálico/sublinhado não ganha nada', async () => {
  const a = await ytt('Normal {\\c&H0000FF&}azul', { samiTags: true });
  assert.ok(!a.includes('&lt;'));
  assert.ok(!/<s p="\d+"><\/s>/.test(a));
});

test('negrito e sublinhado aninhados: abre/fecha na ordem certa', async () => {
  const xml = await ytt('a {\\b1}b {\\u1}c{\\b0} d{\\u0} e', { samiTags: true });
  const tags = [...body(xml).matchAll(/>((?:&lt;\/?[bu]&gt;)+)</g)].map((m) => m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>')).join('');
  assert.equal(tags, '<b><u></u></b><u></u>');
});

test('leitura normal tira os grupos e marca a linha; o texto volta igual', async () => {
  const xml = await ytt('It was very {\\b1}bold{\\b0} of you.', { samiTags: true });
  const doc = YttDocument.parse(xml);
  const line = doc.lines.find((l) => l.text.includes('bold'));
  assert.equal(line.samiTags, true);
  assert.equal(line.text, 'It was very bold of you.');
  assert.ok(line.sections.every((s) => s.rubyPart === RubyPart.None));
  assert.ok(line.sections.find((s) => s.text.includes('bold')).bold);
});

test('celular: sem o truque o negrito some; com ele aparece (leitura normal e "simular o player")', async () => {
  const plain = YttDocument.parse(await ytt('It was very {\\b1}bold{\\b0} of you.'));
  const sami = await ytt('It was very {\\b1}bold{\\b0} of you.', { samiTags: true });
  const boldText = (lines) => phoneLines(lines, PhoneMode.Android).flatMap((l) => l.sections).filter((s) => s.bold).map((s) => s.text).join('');
  assert.equal(boldText(plain.lines), '');
  assert.equal(boldText(YttDocument.parse(sami).lines), 'bold');
  const raw = phoneLines(YttDocument.parse(sami, { raw: true }).lines, PhoneMode.Android);
  const text = raw.map((l) => l.text).join('');
  assert.ok(!text.includes('<b>') && !text.includes('</b>'), text);
  assert.equal(raw.flatMap((l) => l.sections).filter((s) => s.bold).map((s) => s.text).join('').replace(/[​-‍⁠ ]/g, ''), 'bold');
});

test('compatibilidade: aviso de negrito no celular e do truque na TV', async () => {
  const plain = await checkCompatibility(await ytt('It was very {\\b1}bold{\\b0} of you.'));
  assert.ok(plain.devices.phone.notes.some((n) => n.key === 'compatBoldPhone'));
  const sami = await checkCompatibility(await ytt('It was very {\\b1}bold{\\b0} of you.', { samiTags: true }));
  assert.ok(!sami.devices.phone.notes.some((n) => n.key === 'compatBoldPhone' || n.key === 'compatPcOnly'));
  assert.ok(sami.devices.phone.notes.some((n) => n.key === 'compatSamiPhone'));
  assert.ok(sami.devices.tv.notes.some((n) => n.key === 'compatSamiTv'));
});
