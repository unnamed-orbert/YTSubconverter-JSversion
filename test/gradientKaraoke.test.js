import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDocument, convertDocument } from '../src/convert.js';
import { YttDocument } from '../src/formats/ytt.js';

// \ytktGradient (docs/karaoke-gradiente.md): a paleta é empurrada pelo tempo do karaokê
const HEAD = `[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: K,Roboto,38,&H00FFFFFF,&H0000FFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,25,25,15,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
// vermelho, verde, azul
const PAL = '&H0000FF&,&H00FF00&,&HFF0000&';

async function toYtt(text) {
  const doc = await loadDocument('x.ass', HEAD + `Dialogue: 0,0:00:01.00,0:00:05.00,K,,0,0,0,,${text}\n`, {});
  return convertDocument(doc, '.ytt', {}).save();
}

/** Cor (#RRGGBB) de cada letra visível na tela no instante t. */
function lettersAt(ytt, t) {
  const line = YttDocument.parse(ytt).lines.find((l) => l.start <= t && l.end > t);
  const out = [];
  for (const s of line.sections) {
    for (const ch of Array.from(s.text)) {
      if (/[A-Za-zçé]/.test(ch)) out.push([ch, '#' + [s.foreColor.r, s.foreColor.g, s.foreColor.b].map((v) => v.toString(16).padStart(2, '0')).join('')]);
    }
  }
  return out;
}

const SYLS = '\\k50}Ab{\\k50}cd{\\k50}ef';

test('Stretch: a paleta inteira cobre o que já foi cantado, letra por letra', async () => {
  const ytt = await toYtt(`{\\ytktGradient(Stretch,${PAL})${SYLS}`);
  // 1,6 s: "Abcd" cantado → A vermelho, d azul; "ef" ainda no \2c amarelo
  const at = lettersAt(ytt, 1600);
  assert.deepEqual(at.map((l) => l[0]).join(''), 'Abcdef');
  assert.equal(at[0][1], '#ff0000');
  assert.equal(at[3][1], '#0000ff');
  assert.equal(at[4][1], '#ffff00');
  // 2,1 s: tudo cantado, o verde fica no meio
  const end = lettersAt(ytt, 2100);
  assert.equal(end[0][1], '#ff0000');
  assert.equal(end[5][1], '#0000ff');
  assert.ok(end[2][1] !== '#ff0000' && end[2][1] !== '#0000ff');
});

test('Trail: a primeira cor fica no cursor e a última acumula atrás', async () => {
  const ytt = await toYtt(`{\\ytktGradient(Trail,1,${PAL})${SYLS}`);
  const at = lettersAt(ytt, 2100).map((l) => l[1]);
  assert.deepEqual(at, ['#0000ff', '#0000ff', '#0000ff', '#0000ff', '#00ff00', '#ff0000']);
});

test('Time: cada letra passa pela paleta depois de cantada; \\ytkt(Gradient,...) também vale', async () => {
  for (const tag of [`\\ytktGradient(Time,400,${PAL})`, `\\ytkt(Gradient,Time,400,${PAL})`]) {
    const ytt = await toYtt(`{${tag}${SYLS}`);
    // "Ab" cantado em 1,0 s: em 1,05 s ainda perto do vermelho, em 1,45 s já azul
    const early = lettersAt(ytt, 1050)[0][1];
    assert.ok(parseInt(early.slice(1, 3), 16) > 150, `${tag}: começo vermelho (${early})`);
    assert.equal(lettersAt(ytt, 1450)[0][1], '#0000ff');
    // a animação gera vários quadros, não só um por sílaba
    assert.ok(YttDocument.parse(ytt).lines.length > 6);
  }
});

test('Nomes de modo em português não valem (os nomes são só em inglês)', async () => {
  // "Esticar" não é modo: vira o modo padrão (Time, 800 ms). Em 2,1 s a primeira letra (cantada em 1,0 s) já
  // passou pela paleta toda (azul); no Stretch ela continuaria vermelha.
  const ytt = await toYtt(`{\\ytktGradient(Esticar,${PAL})${SYLS}`);
  assert.equal(lettersAt(ytt, 2100)[0][1], '#0000ff');
});

test('Sem cores válidas o \\ytktGradient age como o karaokê simples', async () => {
  const ytt = await toYtt(`{\\ytktGradient(Stretch)${SYLS}`);
  assert.equal(lettersAt(ytt, 2100)[0][1], '#fefefe'); // branco do \1c (o .ytt troca #FFFFFF por #FEFEFE)
});

test('\\ytktFade + \\ytktGradient se combinam: a letra entra vindo do \\2c', async () => {
  for (const tags of [`\\ytktFade\\ytktGradient(Stretch,${PAL})`, `\\ytktGradient(Stretch,${PAL})\\ytktFade`]) {
    const ytt = await toYtt(`{${tags}${SYLS}`);
    // "Ab" cantado em 1,0 s: em 1,25 s está no meio do caminho entre o amarelo do \2c e a cor do gradiente
    const mid = lettersAt(ytt, 1250)[0][1];
    assert.notEqual(mid, '#ff0000', tags);
    assert.notEqual(mid, '#ffff00', tags);
    // depois de 500 ms chega na cor do gradiente
    assert.equal(lettersAt(ytt, 1600)[0][1], '#ff0000', tags);
  }
  // Time: a paleta começa no \2c
  const ytt = await toYtt(`{\\ytktFade\\ytktGradient(Time,400,${PAL})${SYLS}`);
  assert.equal(lettersAt(ytt, 1450)[0][1], '#0000ff');
  const early = lettersAt(ytt, 1050)[0][1];
  assert.ok(parseInt(early.slice(3, 5), 16) > 150, `começo ainda perto do amarelo (${early})`);
});

test('\\ytktFade + \\ytktGradient com \\2c transparente: a letra aparece aos poucos', async () => {
  const ytt = await toYtt(`{\\2a&HFF&\\ytktFade\\ytktGradient(Stretch,${PAL})${SYLS}`);
  const line = YttDocument.parse(ytt).lines.find((l) => l.start <= 1150 && l.end > 1150);
  const a = line.sections.find((s) => s.text.includes('A'));
  assert.ok(a.foreColor.a > 0 && a.foreColor.a < 255, `opacidade no meio do fade: ${a.foreColor.a}`);
});

test('\\ytktfade em minúsculas, em outro bloco de tags, também combina com o \\ytktGradient', async () => {
  const ytt = await toYtt(`{\\k50}{\\ytktfade}{\\ytktGradient(Stretch,${PAL})}Ab{\\k50}cd{\\k50}ef`);
  const mid = lettersAt(ytt, 1250)[0][1];
  assert.notEqual(mid, '#ff0000');
  assert.equal(lettersAt(ytt, 1600)[0][1], '#ff0000');
});
