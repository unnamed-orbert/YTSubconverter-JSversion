import { test } from 'node:test';
import assert from 'node:assert/strict';
import { YttDocument } from '../src/formats/ytt.js';
import { Json3Document } from '../src/formats/json3.js';
import { SrtDocument } from '../src/formats/srt.js';
import { canFixMassiveDuplication, fixMassiveDuplication } from '../src/dedup.js';

// Monta um .ytt com <p> por quadro. frames: [t, d, texto, wp]
function ytt(frames, positions = '<wp id="0" ap="7" ah="50" av="100"/><wp id="1" ap="1" ah="50" av="0"/>') {
  const ps = frames.map(([t, d, text, wp = 0]) => `<p t="${t}" d="${d}" wp="${wp}"><s>${text}</s></p>`).join('');
  return `<?xml version="1.0" encoding="utf-8"?><timedtext format="3"><head>${positions}</head><body>${ps}</body></timedtext>`;
}

/** Quadros de 67 ms de start a end, com `copies` cópias por quadro (camadas de sombra). */
function frames(start, end, text, wp = 0, copies = 4) {
  const out = [];
  for (let t = start; t < end; t += 67) for (let i = 0; i < copies; i++) out.push([t, Math.min(67, end - t), text, wp]);
  return out;
}

const lines = (doc) => doc.lines.map((l) => [l.start, l.end, l.text]);

test('dedup: quadros repetidos viram uma linha por frase, e o buraco pequeno é fechado', () => {
  const doc = YttDocument.parse(ytt([...frames(200, 2000, 'Olá mundo'), ...frames(2300, 4000, 'Tudo bem?')]));
  assert.equal(doc.lines.length > 100, true);
  fixMassiveDuplication(doc);
  // O buraco de 300 ms (<= 500) é fechado: a primeira vai até o começo da segunda.
  assert.deepEqual(lines(doc), [[200, 2300, 'Olá mundo'], [2300, 4000, 'Tudo bem?']]);
});

test('dedup: texto que cresce (karaokê/digitação) fica com a versão mais longa', () => {
  const doc = YttDocument.parse(ytt([...frames(0, 400, 'Um'), ...frames(400, 800, 'Um dois'), ...frames(800, 1500, 'Um dois três')]));
  fixMassiveDuplication(doc);
  assert.deepEqual(lines(doc), [[0, 1500, 'Um dois três']]);
});

test('dedup: frases curtas (< 300 ms) somem e na colisão fica a de baixo', () => {
  const doc = YttDocument.parse(ytt([
    ...frames(0, 200, 'Piscada'),
    ...frames(1000, 3000, 'Em cima', 1),
    ...frames(1000, 3000, 'Embaixo', 0),
  ]));
  fixMassiveDuplication(doc);
  assert.deepEqual(lines(doc), [[1000, 3000, 'Embaixo']]);
});

test('dedup: mantém a formatação do quadro mais opaco (fade)', () => {
  const pens = '<pen id="0" fc="#FF0000" fo="10"/><pen id="1" fc="#FF0000" fo="254"/>';
  const ps = [0, 67, 134, 201, 268, 335].map((t, i) => `<p t="${t}" d="67" wp="0" p="${i < 3 ? 0 : 1}"><s>Some</s></p>`).join('');
  const doc = YttDocument.parse(`<timedtext format="3"><head>${pens}<wp id="0" ap="7" ah="50" av="100"/></head><body>${ps}</body></timedtext>`);
  fixMassiveDuplication(doc);
  assert.equal(doc.lines.length, 1);
  assert.equal(doc.lines[0].sections[0].foreColor.a, 254);
});

test('dedup: .json3 e .ytt dão o mesmo .srt', () => {
  const fr = [...frames(0, 1000, 'Alpha'), ...frames(1100, 2000, 'Beta')];
  const json = JSON.stringify({
    wpWinPositions: [{ apPoint: 7, ahHorPos: 50, avVerPos: 100 }, { apPoint: 1, ahHorPos: 50, avVerPos: 0 }],
    events: fr.map(([t, d, text, wp]) => ({ tStartMs: t, dDurationMs: d, wpWinPosId: wp, segs: [{ utf8: text }] })),
  });
  const a = Json3Document.parse(json);
  const b = YttDocument.parse(ytt(fr));
  assert.equal(canFixMassiveDuplication(a), true);
  assert.equal(new SrtDocument(fixMassiveDuplication(a)).save(), new SrtDocument(fixMassiveDuplication(b)).save());
});

test('dedup: um .srt normal (sem repetições) não é mexido', () => {
  assert.equal(canFixMassiveDuplication(SrtDocument.parse('1\n00:00:01,000 --> 00:00:02,000\nOi\n')), false);
  const entries = Array.from({ length: 20 }, (_, i) => [i * 1000, i * 1000 + 800, `Fala ${i}`]);
  assert.equal(canFixMassiveDuplication(SrtDocument.parse(srt(entries))), false);
});

/** Monta um .srt. entries: [início, fim, texto] em ms. */
function srt(entries) {
  const t = (ms) => {
    const p = (n, l = 2) => String(n).padStart(l, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
  };
  return entries.map(([a, b, text], i) => `${i + 1}\r\n${t(a)} --> ${t(b)}\r\n${text}\r\n`).join('\r\n');
}

/** Entradas de 67 ms de start a end, com `copies` cópias de cada (como o .srt do editor do YouTube). */
function srtFrames(start, end, text, copies = 4) {
  const out = [];
  for (let t = start; t < end; t += 67) for (let i = 0; i < copies; i++) out.push([t, Math.min(t + 67, end), text]);
  return out;
}

test('dedup .srt: entradas repetidas quadro a quadro viram uma por frase', () => {
  const doc = SrtDocument.parse(srt([...srtFrames(0, 1000, 'Tão...'), ...srtFrames(1000, 1500, 'Frio'), ...srtFrames(1500, 1800, 'Frio congelando')]));
  assert.equal(canFixMassiveDuplication(doc), true);
  fixMassiveDuplication(doc, { plainText: true });
  assert.deepEqual(lines(doc), [[0, 1000, 'Tão...'], [1000, 1800, 'Frio congelando']]);
});

test('dedup .srt: falas simultâneas intercaladas (kanji e romaji) ficam as duas', () => {
  const a = srtFrames(0, 2000, '術式天界', 2);
  const b = srtFrames(0, 2000, 'Jutsu shiki tenkai', 2);
  const mixed = a.flatMap((e, i) => [e, b[i]]);
  const doc = SrtDocument.parse(srt([...mixed, ...srtFrames(2000, 3000, 'Depois')]));
  fixMassiveDuplication(doc);
  assert.deepEqual(lines(doc), [[0, 2000, '術式天界'], [0, 2000, 'Jutsu shiki tenkai'], [2000, 3000, 'Depois']]);
});

test('dedup .srt: mantém a quebra de linha dentro da entrada', () => {
  const doc = SrtDocument.parse(srt(srtFrames(0, 1000, 'Linha um\r\nlinha dois')));
  fixMassiveDuplication(doc, { plainText: true });
  assert.deepEqual(lines(doc), [[0, 1000, 'Linha um\r\nlinha dois']]);
});

test('dedup: plainText deixa só o texto, numa linha, como a ferramenta YTT → SRT', () => {
  const doc = YttDocument.parse(ytt([...frames(0, 1000, '  Linha um\nlinha dois ')]));
  fixMassiveDuplication(doc, { plainText: true });
  assert.equal(doc.lines.length, 1);
  assert.equal(doc.lines[0].sections.length, 1);
  assert.equal(doc.lines[0].text, 'Linha um linha dois');
});

test('dedup: ah="0" conta como centro, igual à ferramenta ("ahHorPos || 50")', () => {
  // Esquerda (ah=0) e centro (ah=50) na mesma faixa: para a ferramenta são a mesma célula, então alternar
  // as duas frases quadro a quadro quebra a junção, e o que fica é o que a ferramenta gera.
  const positions = '<wp id="0" ap="7" ah="50" av="100"/><wp id="1" ap="6" ah="0" av="100"/>';
  const fr = [];
  for (let t = 0; t < 2000; t += 100) fr.push([t, 50, 'Centro', 0], [t + 50, 50, 'Esquerda', 1]);
  const doc = YttDocument.parse(ytt(fr, positions));
  fixMassiveDuplication(doc);
  assert.equal(doc.lines.length, 0);
});

test('dedup empilhado: sem posições (editor do YouTube), falas simultâneas continuam e as cópias somem', async () => {
  const { simulateYouTubeEditor } = await import('../src/youtubeEditor.js');
  const { looksMassivelyDuplicated } = await import('../src/dedup.js');
  // Título em cima o tempo todo e a letra embaixo, com 4 cópias por quadro (camadas de sombra).
  const text = ytt([...frames(0, 4000, 'Título', 1), ...frames(1000, 3000, 'Da lâmina serrada', 0)]);
  const doc = YttDocument.parse(simulateYouTubeEditor(text, { positions: true }));
  assert.equal(looksMassivelyDuplicated(doc), true);
  fixMassiveDuplication(doc, { stacked: true });
  assert.deepEqual(lines(doc), [[0, 4000, 'Título'], [1000, 3000, 'Da lâmina serrada']]);
});
