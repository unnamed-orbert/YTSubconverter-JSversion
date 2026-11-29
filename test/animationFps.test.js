import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { loadDocument, convertDocument } from '../src/convert.js';
import { pickAnimationFps, convertWithAnimationFps, normalizeAnimationFps } from '../src/animationFps.js';

// Opção experimental "mais fluidez": fps das animações (o original usa ~15, um quadro a cada 2 de 29,97).
const HEADER = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: 2,Arial,60,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,5,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
const ASS = `${HEADER}Dialogue: 0,0:00:01.00,0:00:03.00,2,,0,0,0,,{\\fad(1000,0)\\move(100,500,1800,500,0,1000)}abc\n`;
const gzip = async (t) => gzipSync(t).length;

async function yttAt(fps) {
  return convertDocument(await loadDocument('x.ass', ASS, { animationFps: fps }), '.ytt').save();
}

/** [início, fim] de cada <p>. */
const times = (ytt) => [...ytt.matchAll(/<p t="(\d+)" d="(\d+)"/g)].map((m) => [Number(m[1]), Number(m[1]) + Number(m[2])]);

test('sem a opção (ou com 15) o .ytt é o mesmo do original', async () => {
  const original = convertDocument(await loadDocument('x.ass', ASS), '.ytt').save();
  assert.equal(await yttAt(null), original);
  assert.equal(await yttAt(15), original);
  assert.equal(normalizeAnimationFps(10), null);
  assert.equal(normalizeAnimationFps(500), 120);
});

test('30 fps: o dobro de quadros durante a animação, seguidos e terminando no estado final', async () => {
  const at15 = times(await yttAt(null));
  const at30 = times(await yttAt(30));
  const at60 = times(await yttAt(60));
  assert.ok(Math.abs(at30.length - 2 * at15.length) <= 3, `${at15.length} -> ${at30.length}`);
  assert.ok(Math.abs(at60.length - 4 * at15.length) <= 6, `${at15.length} -> ${at60.length}`);
  // Quadros encostados um no outro, de ~33 ms, e o último vai até o fim da fala.
  for (let i = 1; i < at30.length; i++) assert.equal(at30[i][0], at30[i - 1][1]);
  const steps = at30.slice(0, -1).map(([s, e]) => e - s);
  assert.ok(steps.every((d) => d >= 33 && d <= 34), steps.join(','));
  assert.equal(at30.at(-1)[1], at15.at(-1)[1]);
  // Depois da animação: no destino do \move e opaco (igual ao original).
  const last = (ytt) => {
    const p = [...ytt.matchAll(/<p t="(\d+)" d="(\d+)" wp="(\d+)"/g)].at(-1);
    const wp = ytt.match(new RegExp(`<wp id="${p[3]}"([^>]*)>`))[1];
    return `${p[1]} ${p[2]} ${wp}`;
  };
  assert.equal(last(await yttAt(30)), last(await yttAt(null)));
});

test('automático: o maior fps que fica até o alvo; nenhum cabe -> original', async () => {
  const rates = { 20: 1000, 24: 1200, 30: 1500, 40: 2000, 50: 2500, 60: 3000 };
  const fakeGzip = async (t) => { const fps = Number(String(t).match(/fps(\d+)/)?.[1]); return ((rates[fps] ?? 750) * 10) / 8; };
  // measureSubtitleRate precisa de um .ytt de verdade: simula com um .ytt mínimo que carrega o fps no texto.
  const ytt = (fps) => `<?xml version="1.0" encoding="utf-8"?><timedtext format="3"><body><p t="0" d="10000">fps${fps}</p></body></timedtext>`;
  const r = await pickAnimationFps(async (fps) => ytt(fps), { durationMs: 10000, limit: 2500, target: 0.8, gzip: fakeGzip });
  assert.equal(r.fps, 40); // 40 -> 2000 = 80% de 2500
  assert.deepEqual(r.tries.map((x) => x.fps), [20, 24, 30, 40, 50, 60]);
  const none = await pickAnimationFps(async (fps) => ytt(fps), { durationMs: 10000, limit: 1000, target: 0.8, gzip: fakeGzip });
  assert.equal(none.fps, null);
  const all = await pickAnimationFps(async (fps) => ytt(fps), { durationMs: 10000, limit: 10000, target: 0.8, gzip: fakeGzip });
  assert.equal(all.fps, 60);
  assert.equal(all.tries.length, 1); // o maior coube: não precisa testar os outros
});

test('.ytt de entrada: as tags são recuperadas e o .ytt refeito com mais quadros', async () => {
  const ytt15 = await yttAt(null);
  const r = await convertWithAnimationFps('x.ytt', ytt15, 30, { gzip });
  assert.equal(r.recovered, true);
  assert.ok(times(r.ytt).length > times(ytt15).length * 1.5, `${times(ytt15).length} -> ${times(r.ytt).length}`);
  const fromAss = await convertWithAnimationFps('x.ass', ASS, 'auto', { gzip, durationMs: 60000 });
  assert.equal(fromAss.recovered, false);
  assert.equal(fromAss.fps, 60);
});
