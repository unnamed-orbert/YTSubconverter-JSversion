import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDocument, convertDocument } from '../src/convert.js';

// Opções experimentais para baixar a taxa do .ytt (src/formats/yttReduce.js).
const head = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: P,Arial,60,&H00FFFFFF,&H00000000,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,3,2,2,10,10,10,1
Style: N,Arial,60,&H00FFFFFF,&H00000000,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,2,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

async function ytt(events, options = {}) {
  return convertDocument(await loadDocument('x.ass', head + events), '.ytt', options).save();
}

/** [início, duração, ids dos pens] de cada <p>. */
function paragraphs(text) {
  return [...text.matchAll(/<p t="(\d+)" d="(\d+)"[^>]*>(.*?)<\/p>/gs)].map((m) => ({
    t: Number(m[1]), d: Number(m[2]), pens: [...m[3].matchAll(/p="(\d+)"/g)].map((x) => x[1]),
  }));
}

function edgeTypes(text) {
  return [...text.matchAll(/<pen [^>]*et="(\d)"/g)].map((m) => Number(m[1])).sort();
}

test('sem as opções: contorno + sombra viram duas cópias da linha', async () => {
  const out = await ytt('Dialogue: 0,0:00:01.00,0:00:03.00,P,,0,0,0,,Texto\n');
  assert.equal(paragraphs(out).length, 2);
  assert.deepEqual(edgeTypes(out), [3, 4]);
});

test('maxLayers 1: fica só a cópia do contorno', async () => {
  const out = await ytt('Dialogue: 0,0:00:01.00,0:00:03.00,P,,0,0,0,,Texto\n', { maxLayers: 1 });
  assert.equal(paragraphs(out).length, 1);
  assert.deepEqual(edgeTypes(out), [3]);
});

test('maxLayers 2: com duas sombras nada muda', async () => {
  const events = 'Dialogue: 0,0:00:01.00,0:00:03.00,P,,0,0,0,,Texto\n';
  assert.equal(await ytt(events, { maxLayers: 2 }), await ytt(events));
});

test('maxLayers 1: cópias simultâneas do mesmo texto quase no mesmo lugar viram uma', async () => {
  const events = [
    'Dialogue: 0,0:00:01.00,0:00:03.00,N,,0,0,0,,{\\pos(960,1000)\\c&H0000FF&}Texto',
    'Dialogue: 0,0:00:01.00,0:00:03.00,N,,0,0,0,,{\\pos(970,1000)\\c&H00FF00&}Texto',
    'Dialogue: 0,0:00:01.00,0:00:03.00,N,,0,0,0,,{\\pos(300,200)}Texto',
  ].join('\n') + '\n';
  assert.equal(paragraphs(await ytt(events)).length, 3);
  // As duas de perto viram uma; a de longe é outra fala e fica.
  assert.equal(paragraphs(await ytt(events, { maxLayers: 1 })).length, 2);
});

test('noAlphaWave: o fade vira um corte seco no meio dele', async () => {
  const events = 'Dialogue: 0,0:00:01.00,0:00:03.00,N,,0,0,0,,{\\fad(600,600)}Texto\n';
  const before = paragraphs(await ytt(events));
  assert.ok(before.length > 10, `fade gera um <p> por quadro (${before.length})`);
  const after = paragraphs(await ytt(events, { noAlphaWave: true }));
  assert.equal(after.length, 1);
  // aparece por volta da metade do fade de entrada e some por volta da metade do de saída
  assert.ok(Math.abs(after[0].t - 1300) <= 70, `início ${after[0].t}`);
  assert.ok(Math.abs(after[0].t + after[0].d - 2700) <= 70, `fim ${after[0].t + after[0].d}`);
});

test('noAlphaWave: palavra por palavra aparecendo com \\alpha fica palavra por palavra', async () => {
  const events = 'Dialogue: 0,0:00:01.00,0:00:04.00,N,,0,0,0,,Um {\\alpha&HFF&\\t(500,800,\\alpha&H00&)}dois {\\alpha&HFF&\\t(1500,1800,\\alpha&H00&)}três\n';
  const before = paragraphs(await ytt(events));
  const after = paragraphs(await ytt(events, { noAlphaWave: true }));
  assert.ok(after.length < before.length, `${after.length} < ${before.length}`);
  // "Um", depois "Um dois", depois "Um dois três"
  assert.equal(after.length, 3);
  assert.ok(Math.abs(after[1].t - 1650) <= 70, `"dois" aparece em ${after[1].t}`);
  assert.ok(Math.abs(after[2].t - 2650) <= 70, `"três" aparece em ${after[2].t}`);
});

test('noAlphaWave: animação só de cor não muda', async () => {
  const events = 'Dialogue: 0,0:00:01.00,0:00:03.00,N,,0,0,0,,{\\t(0,1000,\\c&H0000FF&)}Texto\n';
  assert.equal(await ytt(events, { noAlphaWave: true }), await ytt(events));
});

test('noFontSizeAnimation: um pulo de tamanho (\\t de \\fs) vira um tamanho só', async () => {
  const events = 'Dialogue: 0,0:00:01.00,0:00:03.00,N,,0,0,0,,{\\t(0,300,\\fs90)\\t(300,600,\\fs60)}Texto\n';
  const before = await ytt(events);
  const after = await ytt(events, { noFontSizeAnimation: true });
  assert.ok(paragraphs(before).length > 5, `\\fs animado gera um <p> por quadro (${paragraphs(before).length})`);
  assert.equal(paragraphs(after).length, 1);
  // fica o tamanho de repouso (o do estilo, que dura mais)
  const sizes = (text) => [...new Set([...text.matchAll(/<pen [^>]*sz="(\d+)"/g)].map((m) => m[1]))];
  assert.equal(sizes(after).length, 1);
  assert.ok(sizes(before).length > 2);
});

test('noFontSizeAnimation: sem \\fs animado nada muda', async () => {
  const events = 'Dialogue: 0,0:00:01.00,0:00:03.00,N,,0,0,0,,{\\fad(300,300)}Texto\n';
  assert.equal(await ytt(events, { noFontSizeAnimation: true }), await ytt(events));
});

/** Quadros de 100 ms de "Texto" a partir de 1 s, com o trecho de tags de cada quadro. */
function frames(tags) {
  const ms = (t) => `0:00:0${Math.floor(t / 1000)}.${String(Math.floor((t % 1000) / 10)).padStart(2, '0')}`;
  return tags.map((tag, i) => `Dialogue: 0,${ms(1000 + i * 100)},${ms(1100 + i * 100)},N,,0,0,0,,{${tag}}Texto`).join('\n') + '\n';
}

test('noShake: posição que vai e volta fica parada', async () => {
  const xs = [960, 975, 950, 970, 955, 965, 960, 972];
  const events = frames(xs.map((x) => `\\pos(${x},1000)`));
  assert.equal(paragraphs(await ytt(events)).length, xs.length);
  assert.equal(paragraphs(await ytt(events, { noShake: true })).length, 1);
});

test('noShake: \\move (sempre para o mesmo lado) não muda', async () => {
  const events = frames([960, 965, 970, 975, 980, 985].map((x) => `\\pos(${x},1000)`));
  assert.equal(await ytt(events, { noShake: true }), await ytt(events));
});

test('noColorAnimation: cor que troca a cada quadro fica numa só', async () => {
  const colors = ['&H0000FF&', '&H00FF00&', '&HFF0000&'];
  const events = frames(Array.from({ length: 9 }, (_, i) => `\\c${colors[i % 3]}`));
  assert.equal(paragraphs(await ytt(events)).length, 9);
  assert.equal(paragraphs(await ytt(events, { noColorAnimation: true })).length, 1);
});

test('noColorAnimation: karaokê \\k continua trocando na mesma hora', async () => {
  const events = 'Dialogue: 0,0:00:01.00,0:00:03.00,N,,0,0,0,,{\\k50}Um {\\k50}dois {\\k50}três\n';
  assert.equal(await ytt(events, { noColorAnimation: true }), await ytt(events));
});

test('framePercent: 50% junta metade dos quadros curtos, no mesmo ritmo', async () => {
  const colors = ['&H0000FF&', '&H00FF00&'];
  const events = frames(Array.from({ length: 10 }, (_, i) => `\\c${colors[i % 2]}`));
  const before = paragraphs(await ytt(events));
  const after = paragraphs(await ytt(events, { framePercent: 50 }));
  assert.equal(before.length, 10);
  assert.ok(after.length >= 5 && after.length <= 7, `${after.length} quadros`);
  // começa e termina na mesma hora
  assert.equal(after[0].t, before[0].t);
  assert.equal(after.at(-1).t + after.at(-1).d, before.at(-1).t + before.at(-1).d);
});

test('noChroma: tira as cópias coloridas semitransparentes e deixa o texto', async () => {
  const events = [
    'Dialogue: 0,0:00:01.00,0:00:03.00,N,,0,0,0,,{\\pos(950,1000)\\c&H0000FF&\\alpha&HA0&}Texto',
    'Dialogue: 0,0:00:01.00,0:00:03.00,N,,0,0,0,,{\\pos(970,1000)\\c&HFF0000&\\alpha&HA0&}Texto',
    'Dialogue: 0,0:00:01.00,0:00:03.00,N,,0,0,0,,{\\pos(960,1000)}Texto',
  ].join('\n') + '\n';
  assert.equal(paragraphs(await ytt(events)).length, 3);
  assert.equal(paragraphs(await ytt(events, { noChroma: true })).length, 1);
});

test('staticLines: palavra por palavra vira a fala inteira num quadro só', async () => {
  const events = 'Dialogue: 0,0:00:01.00,0:00:04.00,N,,0,0,0,,{\\k50}Um {\\k50}dois {\\k50}três\n';
  const after = paragraphs(await ytt(events, { staticLines: true }));
  assert.equal(after.length, 1);
});
