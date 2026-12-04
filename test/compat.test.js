import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDocument, convertDocument } from '../src/convert.js';
import { checkCompatibility, contrastOnBlack, phoneIssues } from '../src/compat.js';
import { Line, Section } from '../src/model.js';
import { Color } from '../src/util/color.js';

const ASS = (events) => `[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: N,Arial,40,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,2,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join('\n')}
`;

async function ytt(events) {
  const doc = await loadDocument('a.ass', ASS(events));
  return convertDocument(doc, '.ytt').save();
}

const line = (fore, { start = 0, end = 2000, text = 'Texto', shadow } = {}) => {
  const s = new Section(text);
  s.foreColor = fore;
  s.backColor = Color.fromArgb(0, 0, 0, 0);
  if (shadow) s.shadowColors.set('Glow', shadow);
  const l = new Line(start, end);
  l.sections.push(s);
  return l;
};

test('contraste com o preto: azul puro é ilegível, branco e vermelho não', () => {
  assert.ok(contrastOnBlack(Color.fromArgb(255, 0, 0, 255)) < 3);
  assert.ok(contrastOnBlack(Color.fromArgb(255, 255, 0, 0)) >= 3);
  assert.ok(contrastOnBlack(Color.fromArgb(255, 255, 255, 255)) > 20);
  // Branco quase transparente fica escuro (no iPhone, que respeita a transparência)
  assert.ok(contrastOnBlack(Color.fromArgb(255, 255, 255, 255), 30) < 3);
});

test('texto branco simples: tudo com suporte', async () => {
  const r = await checkCompatibility(await ytt(['Dialogue: 0,0:00:00.00,0:00:30.00,N,,0,0,0,,Olá mundo']));
  for (const d of Object.values(r.devices)) assert.equal(d.level, 'ok', JSON.stringify(d));
});

test('texto azul (como no print do celular): ilegível no Android e no iPhone', async () => {
  const r = await checkCompatibility(await ytt(['Dialogue: 0,0:00:00.00,0:00:30.00,N,,0,0,0,,{\\c&HFF0000&}Giyu Tomioka']));
  assert.equal(r.devices.phone.level, 'bad');
  assert.deepEqual(r.devices.phone.notes.map((n) => n.key), ['compatDarkBoth']);
  assert.equal(r.devices.pc.level, 'ok');
});

test('texto preto com a cópia clara do conversor: só o iPhone tem problema', async () => {
  const r = await checkCompatibility(await ytt(['Dialogue: 0,0:00:00.00,0:00:30.00,N,,0,0,0,,{\\c&H000000&}Preto']));
  assert.equal(r.issues.darkAndroid, 0);
  assert.equal(r.issues.darkIos, 1);
  assert.deepEqual(r.devices.phone.notes.map((n) => n.key), ['compatDarkIos']);
});

test('texto escuro com contorno claro: aviso, não erro', () => {
  const issues = phoneIssues([line(Color.fromArgb(254, 0, 0, 0), { shadow: Color.fromArgb(255, 255, 100, 200) })]);
  assert.equal(issues.outlined, 1);
  assert.equal(issues.darkAndroid + issues.darkIos, 0);
});

test('transparência: aviso do Android; quadros curtos de fade não contam como texto escuro', () => {
  const lines = [line(Color.fromArgb(40, 255, 255, 255), { end: 100 }), line(Color.fromArgb(254, 255, 255, 255), { start: 100 })];
  const issues = phoneIssues(lines);
  assert.equal(issues.opacity, 1);
  assert.equal(issues.darkIos, 0);
});

test('texto invisível claro aparece no Android; invisível preto continua sumido', () => {
  assert.equal(phoneIssues([line(Color.fromArgb(0, 255, 255, 255))]).hidden, 1);
  assert.equal(phoneIssues([line(Color.fromArgb(0, 0, 0, 0))]).hidden, 0);
});

test('taxa: acima de 500 bits/s a TV fica vermelha; entre 310 e 500, não testado', async () => {
  const events = [];
  for (let i = 0; i < 60; i++) events.push(`Dialogue: 0,0:00:${String(i).padStart(2, '0')}.00,0:00:${String(i).padStart(2, '0')}.90,N,,0,0,0,,Fala número ${i} com algum texto ${i * 7919}`);
  const text = await ytt(events);
  const base = await checkCompatibility(text);
  const bits = base.bitsPerSecond * (base.durationMs / 1000);
  const short = await checkCompatibility(text, { durationMs: (bits / 600) * 1000 });
  assert.equal(short.devices.tv.level, 'bad');
  assert.equal(short.devices.tv.notes[0].key, 'compatTvOver');
  assert.equal(short.devices.pc.level, 'ok');
  const mid = await checkCompatibility(text, { durationMs: (bits / 400) * 1000 });
  assert.equal(mid.devices.tv.notes[0].key, 'compatTvUntested');
  const long = await checkCompatibility(text, { durationMs: (bits / 300) * 1000 });
  assert.equal(long.devices.tv.level, 'ok');
  const over = await checkCompatibility(text, { durationMs: (bits / 20000) * 1000 });
  assert.equal(over.devices.pc.notes[0].key, 'compatRateOver');
  // Acima do limite a legenda ainda pode funcionar (teste de 04/12/2026): é aviso, não erro.
  assert.equal(over.devices.pc.level, 'warn');
  assert.equal(over.devices.phone.level, 'warn');
});
