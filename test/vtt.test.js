import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VttDocument, looksLikeVtt, parseCssColor, parseVttTime, vttToSrv3 } from '../src/formats/vtt.js';
import { loadDocument, convertDocument, getInputFormat } from '../src/convert.js';
import { detectFormat, InputFormat, isFrameFormat } from '../src/detect.js';
import { canFixMassiveDuplication, fixMassiveDuplication } from '../src/dedup.js';
import { AnchorPoint, RubyPart, ShadowType } from '../src/enums.js';

const ZW = '​';
// Trecho no formato que o YouTube serve em /api/timedtext?fmt=vtt para um .ytt do YTSubConverter: classes
// c.colorRRGGBB no cabeçalho "Style:", o preenchimento entre zwsp e as quebras dentro do zwsp escondido.
const pad = (cls, text) => `<c.colorA0AAB4>${ZW}${ZW}</c><c.${cls}>${ZW} ${ZW}${text}${ZW} ${ZW}</c><c.colorA0AAB4>${ZW}</c>`;
const youtubeVtt = `WEBVTT
Kind: captions
Language: pt-BR
Style:
::cue(c.color946DE9) { color: rgb(148,109,233);
 }
::cue(c.colorA0AAB4) { color: rgb(160,170,180);
 }
::cue(c.colorFAFAFA) { color: rgb(250,250,250);
 }
##

00:00:01.285 --> 00:00:06.256
${pad('colorFAFAFA', 'Tu tu ru')}

00:00:01.285 --> 00:00:06.256
${pad('colorFAFAFA', 'Tu tu ru')}

00:00:07.000 --> 00:00:08.000 position:64%
<c.colorA0AAB4>${ZW}${ZW}</c><c.colorFAFAFA><i><b>${ZW} ${ZW}E o </b></i></c><c.color946DE9><i><b>vento${ZW} ${ZW}</b></i></c><c.colorA0AAB4>${ZW}</c>

00:00:07.000 --> 00:00:08.000 position:56% line:0%
${pad('colorFAFAFA', 'Y el viento')}

00:03:56.753 --> 00:03:58.000 align:start position:0% line:0%
<c.colorA0AAB4>${ZW}${ZW}</c><c.colorFAFAFA>${ZW} ${ZW}Cuando la gente${ZW} ${ZW}</c><c.colorA0AAB4>${ZW}
${ZW}</c><c.colorFAFAFA>${ZW} ${ZW} me pregunta${ZW} ${ZW}</c><c.colorA0AAB4>${ZW}</c>

00:03:56.753 --> 00:03:58.000 align:end position:100% line:0%
${pad('colorFAFAFA', 'Quando as pessoas')}

00:03:58.000 --> 00:04:00.000 align:start position:0% line:0%
<c.colorA0AAB4>${ZW}${ZW}</c><c.colorFAFAFA>${ZW} ${ZW}Cuando la gente${ZW} ${ZW}</c><c.colorA0AAB4>${ZW}
${ZW}</c><c.colorFAFAFA>${ZW} ${ZW} me pregunta${ZW} ${ZW}</c><c.colorA0AAB4>${ZW}</c>

00:03:58.000 --> 00:04:00.000 align:end position:100% line:0%
${pad('colorFAFAFA', 'Quando as pessoas')}
`;

test('vtt: reconhecido pelo conteúdo, antes do .srt e sem depender da extensão', () => {
  assert.equal(detectFormat(youtubeVtt), InputFormat.Vtt);
  assert.equal(getInputFormat('timedtext', youtubeVtt), InputFormat.Vtt);
  assert.equal(getInputFormat('legenda.srt', youtubeVtt), InputFormat.Vtt);
  assert.equal(getInputFormat('legenda.vtt', '1\n00:00:01,000 --> 00:00:02,000\noi\n'), InputFormat.Srt);
  assert.ok(looksLikeVtt('WEBVTT'));
  assert.ok(looksLikeVtt('﻿WEBVTT - legenda\r\n\r\n'));
  assert.ok(!looksLikeVtt('WEBVTTX\n'));
  assert.ok(isFrameFormat(InputFormat.Vtt));
});

test('vtt do YouTube: tira o preenchimento, junta as cópias iguais, mantém cores/negrito/itálico, posição e quebras', async () => {
  const doc = await loadDocument('timedtext', youtubeVtt);
  assert.ok(doc instanceof VttDocument);
  assert.equal(doc.language, 'pt-BR');
  assert.deepEqual(doc.lines.map((l) => [l.start, l.end, l.text.replace(/\r/g, '')]), [
    [1285, 6256, 'Tu tu ru'],
    [7000, 8000, 'E o vento'],
    [7000, 8000, 'Y el viento'],
    [236753, 238000, 'Cuando la gente\n me pregunta'],
    [236753, 238000, 'Quando as pessoas'],
    [238000, 240000, 'Cuando la gente\n me pregunta'],
    [238000, 240000, 'Quando as pessoas'],
  ]);
  const [tu, vento, viento, left, right] = doc.lines;
  assert.equal(tu.position, null);
  assert.equal(tu.anchorPoint, AnchorPoint.BottomCenter);
  const s = tu.sections.find((x) => x.text === 'Tu tu ru');
  assert.equal(s.foreColor.r, 0xfa);
  // Feito pelo YTSubConverter (zwsp de preenchimento): sem a caixa padrão do VTT
  assert.equal(s.backColor.a, 0);
  const v = vento.sections.find((x) => x.text === 'vento');
  assert.ok(v.bold && v.italic);
  assert.equal(v.foreColor.r, 0x94);
  // Coordenadas do .ytt direto (o YouTube escreve o ah do .ytt em position)
  assert.equal(vento.anchorPoint, AnchorPoint.BottomCenter);
  assert.ok(Math.abs(vento.position.x / 1280 - (2 + 64 * 0.96) / 100) < 0.01);
  assert.equal(viento.anchorPoint, AnchorPoint.TopCenter);
  assert.equal(left.anchorPoint, AnchorPoint.TopLeft);
  assert.equal(right.anchorPoint, AnchorPoint.TopRight);
});

test('vtt do YouTube: zwsp #A0AAB4 e texto preto voltam a ser invisíveis', () => {
  const vtt = youtubeVtt.replace('##', '::cue(c.color000000) { color: rgb(0,0,0);\n }\n##') +
    `\n00:00:09.000 --> 00:00:10.000\n<c.colorA0AAB4>${ZW}${ZW}</c><c.colorFAFAFA>${ZW} ${ZW}O</c><c.color000000>s universos${ZW} ${ZW}</c><c.colorA0AAB4>${ZW}</c>\n`;
  const srv3 = vttToSrv3(vtt);
  assert.match(srv3, /<pen id="\d+" fc="#A0AAB4" fo="0" bo="0"\/>/);
  assert.match(srv3, /<pen id="\d+" fc="#000000" fo="0" bo="0"\/>/);
});

test('vtt: correção de duplicação para .srt junta os quadros do karaokê e mantém as falas simultâneas', async () => {
  const doc = await loadDocument('timedtext', youtubeVtt);
  assert.ok(canFixMassiveDuplication(doc));
  fixMassiveDuplication(doc, { plainText: true });
  const srt = convertDocument(doc, '.srt').save().replace(/\r/g, '');
  assert.match(srt, /00:00:07,000 --> 00:00:08,000\nE o vento/);
  assert.match(srt, /00:00:07,000 --> 00:00:08,000\nY el viento/);
  assert.match(srt, /03:56,753 --> 00:04:00,000\nCuando la gente\nme pregunta/);
  assert.equal((srt.match(/Quando as pessoas/g) ?? []).length, 1);
});

test('vtt: tempos com e sem hora, e vírgula', () => {
  assert.equal(parseVttTime('01:02.500'), 62500);
  assert.equal(parseVttTime('1:01:02.5'), 3662500);
  assert.equal(parseVttTime('00:00:01,250'), 1250);
  assert.equal(parseVttTime('agora'), null);
});

test('vtt: cores do CSS (nome, #rgb, #rrggbbaa, rgb(), rgba() com 0-1 e %)', () => {
  assert.deepEqual(parseCssColor('yellow'), [255, 255, 0, 255]);
  assert.deepEqual(parseCssColor('#f00'), [255, 0, 0, 255]);
  assert.deepEqual(parseCssColor('#FF000080'), [255, 0, 0, 128]);
  assert.deepEqual(parseCssColor('rgb(1, 2, 3)'), [1, 2, 3, 255]);
  assert.deepEqual(parseCssColor('rgba(0,0,0,0.5)'), [0, 0, 0, 128]);
  assert.deepEqual(parseCssColor('rgb(0 0 0 / 50%)'), [0, 0, 0, 128]);
  assert.equal(parseCssColor('banana'), null);
});

test('vtt comum: STYLE, classes padrão, voz, entidades, karaokê, ruby, região e posição', async () => {
  const vtt = `WEBVTT - exemplo

NOTE comentário
que ocupa duas linhas

STYLE
::cue { background-color: rgba(0, 0, 255, 0.5); }
::cue(.grande) { font-size: 150%; font-weight: bold; text-shadow: 0 0 2px black; }
::cue(v[voice="Ana"]) { color: #00FF00; }
::cue(#fala2) { font-style: italic; }

REGION
id:baixo width:40% lines:3 regionanchor:0%,100% viewportanchor:10%,90%

1
00:01.000 --> 00:03.000 line:10% position:50% align:center
Olá <c.grande>mundo</c> &amp; <c.yellow.bg_black>amarelo</c>
<v Ana>Ana fala</v>

fala2
00:00:04.000 --> 00:00:06.000 region:baixo
Uma <00:00:05.000>palavra depois

00:00:07.000 --> 00:00:08.000
<ruby>漢<rt>kan</rt></ruby>字
`;
  const doc = await loadDocument('x.txt', vtt);
  assert.ok(doc instanceof VttDocument);
  assert.equal(doc.lines.length, 3);
  const [top, region, ruby] = doc.lines;
  assert.equal(top.start, 1000);
  assert.equal(top.end, 3000);
  assert.equal(top.text.replace(/\r/g, ''), 'Olá mundo & amarelo\nAna fala');
  assert.equal(top.anchorPoint, AnchorPoint.TopCenter);
  assert.ok(Math.abs(top.position.y / 720 - 0.1) < 0.02);
  const mundo = top.sections.find((s) => s.text === 'mundo');
  assert.ok(mundo.bold);
  assert.ok(mundo.scale > 1);
  assert.ok(mundo.shadowColors.has(ShadowType.Glow));
  // ::cue sem classe: fundo azul translúcido em toda a fala
  assert.equal(mundo.backColor.b, 255);
  assert.equal(mundo.backColor.a, 128);
  const amarelo = top.sections.find((s) => s.text.startsWith('amarelo'));
  assert.deepEqual([amarelo.foreColor.r, amarelo.foreColor.g, amarelo.foreColor.b], [255, 255, 0]);
  assert.equal(amarelo.backColor.a, 255);
  const ana = top.sections.find((s) => s.text.includes('Ana fala'));
  assert.equal(ana.foreColor.g, 255);
  assert.equal(ana.foreColor.r, 0);

  assert.equal(region.anchorPoint, AnchorPoint.BottomLeft);
  assert.ok(Math.abs(region.position.x / 1280 - 0.1) < 0.02);
  assert.ok(region.sections.every((s) => s.italic));
  const depois = region.sections.find((s) => s.text.includes('palavra'));
  assert.equal(depois.startOffset, 1000);

  assert.equal(ruby.sections[0].rubyPart, RubyPart.Base);
  assert.equal(ruby.sections[0].text, '漢');
  assert.equal(ruby.sections[2].text, 'kan');
  assert.equal(ruby.text, '漢(kan)字');
});

test('vtt: escrita e leitura de volta mantêm texto, tempos, cores, estilos e posição', async () => {
  const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Roboto,40,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\b1}Negrito{\\b0} e {\\c&H0000FF&}vermelho <b>
Dialogue: 0,0:00:04.00,0:00:05.50,Default,,0,0,0,,{\\an7\\pos(128,72)}Canto\\N\\Nde cima
`;
  const doc = await loadDocument('a.ass', ass);
  const vtt = convertDocument(doc, '.vtt').save();
  assert.match(vtt, /^WEBVTT\n/);
  assert.match(vtt, /\nSTYLE\n::cue\(\.s0\)/);
  assert.match(vtt, /&lt;b&gt;/);
  const back = await loadDocument('saida', vtt);
  assert.ok(back instanceof VttDocument);
  assert.deepEqual(back.lines.map((l) => [l.start, l.end, l.text.replace(/\r/g, '')]), [
    [doc.lines[0].start, doc.lines[0].end, 'Negrito e vermelho <b>'],
    [doc.lines[1].start, doc.lines[1].end, 'Canto\n \nde cima'],
  ]);
  const [first, second] = back.lines;
  assert.ok(first.sections.find((s) => s.text.startsWith('Negrito')).bold);
  const red = first.sections.find((s) => s.text.includes('vermelho'));
  assert.equal(red.foreColor.r, 255);
  assert.equal(red.foreColor.g, 0);
  assert.ok(red.shadowColors.has(ShadowType.Glow));
  assert.equal(first.position, null);
  assert.equal(second.anchorPoint, AnchorPoint.TopLeft);
  assert.ok(Math.abs(second.position.x - 128) < 15 && Math.abs(second.position.y - 72) < 15);
});

test('vtt: .vtt é destino de conversão e o do YouTube vira .ytt', async () => {
  const doc = await loadDocument('timedtext', youtubeVtt);
  const ytt = convertDocument(doc, '.ytt').save();
  assert.match(ytt, /<timedtext format="3">/);
  assert.match(ytt, /Cuando la gente/);
  const again = convertDocument(await loadDocument('timedtext', youtubeVtt), '.webvtt').save();
  assert.match(again, /line:\d+(\.\d+)?%,start position:\d+(\.\d+)?%,line-left align:start\n/);
});
