import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TtmlDocument, looksLikeTtml, parseTtmlColor, parseTime } from '../src/formats/ttml.js';
import { loadDocument, convertDocument, getInputFormat } from '../src/convert.js';
import { detectFormat, InputFormat, isFrameFormat } from '../src/detect.js';
import { canFixMassiveDuplication, fixMassiveDuplication } from '../src/dedup.js';
import { AnchorPoint, ShadowType } from '../src/enums.js';

const ZW = '​';
// Trecho no formato que o YouTube serve em /api/timedtext?fmt=ttml (cada linha do .ytt em 3 cópias, uma por
// camada de sombra, com o preenchimento entre zwsp do escritor).
const pad = (text) => `<span style="s3">${ZW}</span>${ZW}<span style="s4">${ZW} ${ZW}${text}${ZW} ${ZW}</span><span style="s3">${ZW}</span>`;
const youtubeTtml = `<?xml version="1.0" encoding="utf-8" ?>
<tt xml:lang="de-DE" xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" xmlns:tts="http://www.w3.org/ns/ttml#styling" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:profile="http://www.w3.org/TR/profile/sdp-us" >
<head>
<styling>
<style xml:id="s1" tts:textAlign="center" tts:extent="90% 90%" tts:origin="5% 5%" tts:displayAlign="after"/>
<style xml:id="s2" tts:fontSize=".72c" tts:backgroundColor="black" tts:color="white"/>
<style xml:id="s3" tts:color="#A0AAB4"/>
<style xml:id="s4" tts:color="#BAFAFE"/>
<style xml:id="s5" tts:color="#E000FF" tts:fontStyle="italic" tts:fontWeight="bold"/>
</styling>
<layout>
<region xml:id="r1" style="s1"/>
</layout>
</head>
<body region="r1">
<div>
<p begin="00:00:01.185" end="00:00:01.819" style="s2">${pad('ru')}</p>
<p begin="00:00:01.185" end="00:00:01.819" style="s2">${pad('ru')}</p>
<p begin="00:00:01.185" end="00:00:01.819" style="s2">${pad('ru')}</p>
<p begin="00:00:02.000" end="00:00:04.000" style="s2"><span style="s3">${ZW}</span>${ZW}<span style="s5">${ZW} ${ZW}君と${ZW} ${ZW}</span><span style="s3">${ZW}</span></p>
<p begin="00:00:02.000" end="00:00:04.000" style="s2">${pad('Kimi to')}</p>
</div>
</body>
</tt>`;

test('ttml: reconhecido pelo conteúdo, com ou sem prefixo e sem depender da extensão', () => {
  assert.equal(detectFormat(youtubeTtml), InputFormat.Ttml);
  assert.equal(getInputFormat('timedtext', youtubeTtml), InputFormat.Ttml);
  assert.equal(getInputFormat('legenda.srt', youtubeTtml), InputFormat.Ttml);
  assert.ok(looksLikeTtml('<tt:tt xmlns:tt="http://www.w3.org/ns/ttml"></tt:tt>'));
  assert.ok(!looksLikeTtml('<?xml version="1.0"?><timedtext format="3"></timedtext>'));
  assert.equal(detectFormat('<?xml version="1.0"?><timedtext format="3"><body></body></timedtext>'), InputFormat.Ytt);
  assert.ok(isFrameFormat(InputFormat.Ttml));
});

test('ttml do YouTube: tira o preenchimento, junta as cópias iguais e mantém cores/negrito/itálico', async () => {
  const doc = await loadDocument('timedtext', youtubeTtml);
  assert.ok(doc instanceof TtmlDocument);
  assert.equal(doc.language, 'de-DE');
  assert.deepEqual(doc.lines.map((l) => [l.start, l.end, l.text]), [
    [1185, 1819, 'ru'],
    [2000, 4000, '君と'],
    [2000, 4000, 'Kimi to'],
  ]);
  const [ru, kimi] = doc.lines;
  assert.equal(ru.position, null);
  assert.equal(ru.anchorPoint, AnchorPoint.BottomCenter);
  const s = ru.sections.find((x) => x.text === 'ru');
  assert.equal(s.foreColor.r, 0xba);
  assert.equal(s.foreColor.b, 0xfe);
  // Feito pelo YTSubConverter (zwsp de preenchimento): o "black" que o YouTube sempre escreve não vira caixa
  assert.equal(s.backColor.a, 0);
  const k = kimi.sections.find((x) => x.text === '君と');
  assert.ok(k.bold && k.italic);
});

test('ttml: correção de duplicação para .srt mantém as falas simultâneas (empilhadas)', async () => {
  const doc = await loadDocument('timedtext', youtubeTtml);
  assert.ok(canFixMassiveDuplication(doc));
  fixMassiveDuplication(doc, { plainText: true });
  const srt = convertDocument(doc, '.srt').save();
  assert.match(srt, /00:00:02,000 --> 00:00:04,000\r?\n君と/);
  assert.match(srt, /00:00:02,000 --> 00:00:04,000\r?\nKimi to/);
});

test('ttml: tempos de relógio, quadros e deslocamento', () => {
  const ctx = { frameRate: 25, subFrameRate: 1, tickRate: 10000000 };
  assert.equal(parseTime(ctx, '00:01:02.5'), 62500);
  assert.equal(parseTime(ctx, '00:00:01:05'), 1200);
  assert.equal(parseTime(ctx, '1.5s'), 1500);
  assert.equal(parseTime(ctx, '250ms'), 250);
  assert.equal(parseTime(ctx, '2m'), 120000);
  assert.equal(parseTime(ctx, '50f'), 2000);
  assert.equal(parseTime(ctx, '15000000t'), 1500);
  assert.throws(() => parseTime(ctx, 'agora'));
});

test('ttml comum: fundo preto opaco é a caixa padrão, texto preto continua visível', async () => {
  const ttml = `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:tts="http://www.w3.org/ns/ttml#styling"><body><div>
<p begin="1s" end="2s" tts:backgroundColor="black"><span tts:color="black">preto</span></p></div></body></tt>`;
  const doc = await loadDocument('x', ttml);
  const s = doc.lines[0].sections.find((x) => x.text === 'preto');
  assert.equal(s.backColor.toArgb(), (192 << 24) | 0x080808);
  assert.ok(s.foreColor.a > 0);
});

test('ttml: cores com nome, #RRGGBBAA, rgb() e rgba()', () => {
  assert.deepEqual(parseTtmlColor('white'), [255, 255, 255, 255]);
  assert.deepEqual(parseTtmlColor('#FF000080'), [255, 0, 0, 128]);
  assert.deepEqual(parseTtmlColor('rgb(1,2,3)'), [1, 2, 3, 255]);
  assert.deepEqual(parseTtmlColor('rgba(1,2,3,64)'), [1, 2, 3, 64]);
  assert.equal(parseTtmlColor('banana'), null);
});

test('ttml genérico: região vira posição, span com begin vira karaokê, herança de estilo e <br/>', async () => {
  const ttml = `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:tts="http://www.w3.org/ns/ttml#styling" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:tickRate="10000000" xml:lang="en">
  <head>
    <styling>
      <style xml:id="base" tts:color="yellow" tts:fontSize="100%" tts:textOutline="black 2px"/>
      <style xml:id="big" style="base" tts:fontSize="150%" tts:fontWeight="bold"/>
    </styling>
    <layout>
      <region xml:id="top" tts:origin="10% 10%" tts:extent="80% 20%" tts:displayAlign="before" tts:textAlign="center"/>
    </layout>
  </head>
  <body style="base">
    <div begin="10s">
      <p begin="0s" dur="2s" region="top">
        Hello
        <span style="big">world</span><br/>
        <span begin="1s" tts:color="#00FF0080">again</span>
      </p>
      <p begin="30000000t" end="40000000t">Bottom line</p>
    </div>
  </body>
</tt>`;
  const doc = await loadDocument('x.xml', ttml);
  assert.equal(doc.lines.length, 2);
  const [top, bottom] = doc.lines;
  assert.equal(top.start, 10000);
  assert.equal(top.end, 12000);
  assert.equal(top.text.replace(/\r/g, ''), 'Hello world\nagain');
  assert.equal(top.anchorPoint, AnchorPoint.TopCenter);
  assert.ok(top.position && Math.abs(top.position.y / 720 - 0.1) < 0.02);
  const world = top.sections.find((s) => s.text.includes('world'));
  assert.ok(world.bold);
  assert.ok(world.scale > 1);
  assert.equal(world.foreColor.r, 255);
  assert.equal(world.foreColor.g, 255);
  assert.ok(world.shadowColors.has(ShadowType.Glow));
  const again = top.sections.find((s) => s.text.includes('again'));
  assert.equal(again.startOffset, 1000);
  assert.equal(again.foreColor.a, 128);
  assert.equal(bottom.start, 13000);
  assert.equal(bottom.end, 14000);
  assert.equal(bottom.position, null);
});

test('ttml: escrita e leitura de volta mantêm texto, tempos, cores, estilos e posição', async () => {
  const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Roboto,40,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\b1}Negrito{\\b0} e {\\c&H0000FF&}vermelho
Dialogue: 0,0:00:04.00,0:00:05.50,Default,,0,0,0,,{\\an7\\pos(128,72)}Canto\\Nde cima
`;
  const doc = await loadDocument('a.ass', ass);
  const ttml = convertDocument(doc, '.ttml').save();
  assert.match(ttml, /^<\?xml/);
  assert.match(ttml, /<br\/>/);
  const back = await loadDocument('saida', ttml);
  assert.ok(back instanceof TtmlDocument);
  // Os tempos são os do .ass lido (o leitor de .ass já arredonda para os quadros).
  assert.deepEqual(back.lines.map((l) => [l.start, l.end, l.text.replace(/\r/g, '')]), [
    [doc.lines[0].start, doc.lines[0].end, 'Negrito e vermelho'],
    [doc.lines[1].start, doc.lines[1].end, 'Canto\nde cima'],
  ]);
  const [first, second] = back.lines;
  assert.ok(first.sections.find((s) => s.text.startsWith('Negrito')).bold);
  const red = first.sections.find((s) => s.text.includes('vermelho'));
  assert.equal(red.foreColor.r, 255);
  assert.equal(red.foreColor.g, 0);
  assert.ok(red.shadowColors.has(ShadowType.Glow));
  assert.equal(second.anchorPoint, AnchorPoint.TopLeft);
  assert.ok(Math.abs(second.position.x - 128) < 15 && Math.abs(second.position.y - 72) < 15);
});

test('ttml do YouTube feito pelo YTSubConverter: texto preto e o zwsp #A0AAB4 voltam a ser invisíveis, sem caixa', async () => {
  // "Os universos" com "s universos" ainda escondido (no .ytt: fc #000000 fo=0); o YouTube perde a opacidade.
  const ttml = youtubeTtml
    .replace('<style xml:id="s5"', '<style xml:id="s6" tts:color="black" tts:fontWeight="bold"/>\n<style xml:id="s5"')
    .replace('<div>', `<div>\n<p begin="00:00:05.000" end="00:00:06.000" style="s2"><span style="s3">${ZW}</span>${ZW}<span style="s4">${ZW} ${ZW}O</span><span style="s6">s universos${ZW} ${ZW}</span><span style="s3">${ZW}</span></p>`);
  const doc = await loadDocument('timedtext.xml', ttml);
  const line = doc.lines.find((l) => l.start === 5000);
  assert.equal(line.text, 'Os universos');
  const hidden = line.sections.find((s) => s.text.includes('universos'));
  assert.equal(hidden.foreColor.a, 0);
  const visible = line.sections.find((s) => s.text === 'O');
  assert.ok(visible.foreColor.a > 0);
  assert.ok(doc.lines.every((l) => l.sections.every((s) => s.backColor.a === 0)));
});
