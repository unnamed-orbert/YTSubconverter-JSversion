#!/usr/bin/env node
// Uso: ytsubconverter <entrada.(srt|sbv|ass|ytt|srv3|json3|ttml|vtt)> [saida.(ytt|srv3|srt|ass|ttml|vtt)]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { extname } from 'node:path';
import { loadDocument, convertDocument, getInputFormat } from '../src/convert.js';
import { InputFormat, isFrameFormat } from '../src/detect.js';
import { canFixMassiveDuplication, fixMassiveDuplication } from '../src/dedup.js';
import { recoverTags } from '../src/recover/recoverTags.js';
import { formatMessage } from '../src/messages.js';
import { MESSAGES } from '../web/messages.i18n.js';

const rawArgs = process.argv.slice(2);
const aliases = {
  '--fade-shadows': '--fade-sombras',
  '--original-mode': '--modo-original',
  '--no-wrap': '--sem-quebra',
  '--fit-edges': '--bordas',
  '--layers': '--camadas',
  '--no-alpha-wave': '--sem-onda-alpha',
  '--no-font-size-animation': '--sem-animacao-fs',
  '--no-shake': '--sem-tremor',
  '--no-color-animation': '--sem-animacao-cor',
  '--frames': '--quadros',
  '--fps-target': '--fps-alvo',
  '--duration': '--duracao',
  '--no-chroma': '--sem-chroma',
  '--static': '--estatica',
  '--keep-duplication': '--manter-duplicacao',
  '--fix-duplication': '--corrigir-duplicacao',
  '--interpret-tags': '--interpretar-tags',
  '--recover-tags': '--recuperar-tags',
  '--capture-radius': '--raio-captura',
};
const langArg = rawArgs.find((a) => a.startsWith('--lang=') || a.startsWith('--idioma='));
const langValue = langArg?.split('=')[1]?.trim().toLowerCase();
const english = langValue
  ? langValue.startsWith('en')
  : rawArgs.some((a) => Object.hasOwn(aliases, a.split('=')[0])) ||
    /^(en|C\.UTF-8$)/i.test(process.env.LC_ALL || process.env.LANG || '');
const args = rawArgs.filter((a) => a !== langArg).map((a) => {
  const eq = a.indexOf('=');
  const name = eq === -1 ? a : a.slice(0, eq);
  const rest = eq === -1 ? '' : a.slice(eq);
  return (aliases[name] ?? name) + rest;
});

// Uma língua por execução: mensagem traduzível usa a tabela do idioma escolhido, e erro interno
// antigo em inglês é traduzido no modo português em vez de misturar os dois na mesma saída.
function errorText(err) {
  if (err?.i18nKey) {
    return formatMessage(
      { key: err.i18nKey, params: err.i18nParams },
      (key) => (english ? MESSAGES.en : MESSAGES.pt)[key],
    );
  }
  const text = String(err?.message ?? err);
  if (english) return text;
  const patterns = [
    [/^ENOENT: no such file or directory, open '(.+)'$/, 'arquivo não encontrado: $1'],
    [/^EACCES: permission denied, open '(.+)'$/, 'permissão negada: $1'],
    [/^EISDIR: illegal operation on a directory, read$/, 'a entrada é uma pasta'],
    [/^abstract$/, 'método abstrato não implementado'],
    [/^(.+) is not a valid alignment$/, '$1 não é um alinhamento válido'],
    [/^(.+) is not a valid anchor point$/, '$1 não é um ponto de âncora válido'],
    [/^(.+) is not a valid color$/, '$1 não é uma cor válida'],
    [/^(.+) is not a valid timestamp$/, '$1 não é um tempo válido'],
    [/^The given key '(.+)' was not present in the dictionary\.$/, "a chave '$1' não estava no dicionário."],
    [/^An item with the same key has already been added: (.+)$/, 'já existe um item com a mesma chave: $1'],
    [/^Section has no Format line \(needed for field "(.+)"\)$/, 'a seção não tem linha Format (necessária para o campo "$1")'],
    [/^Item "(.+)" has no value for field "(.+)"$/, 'o item "$1" não tem valor para o campo "$2"'],
    [/^Invalid shadow type (.+)$/, 'tipo de sombra inválido: $1'],
    [/^Invalid boolean (.+)$/, 'booleano inválido: $1'],
    [/^Invalid ruby sequence$/, 'sequência ruby inválida'],
    [/^No style matches the structure \(background box\/shadow types\) of section "(.+)"$/, 'nenhum estilo combina com a estrutura da seção "$1"'],
    [/^Invalid offset type: (.+)$/, 'tipo de deslocamento inválido: $1'],
    [/^Tag argument (.+) is not an int \(wrap floats in Float\)$/, 'o argumento de tag $1 não é inteiro'],
    [/^Not supported tag argument$/, 'argumento de tag não suportado'],
    [/^Sequence contains no elements \(the \.ass file has no styles\)$/, 'o arquivo .ass não tem estilos'],
    [/^Line "(.+)" refers to style "(.+)" which doesn't exist\.$/, 'a linha "$1" usa o estilo "$2", que não existe.'],
    [/^Unrecognized line in \.ass: (.+)$/, 'linha não reconhecida no .ass: $1'],
    [/^Line (.+) is not inside a section$/, 'a linha $1 não está dentro de uma seção'],
    [/^Section has multiple Format items$/, 'a seção tem mais de um item Format'],
    [/^The \.ass file has no \[(.+)\] section$/, 'o arquivo .ass não tem a seção [$1]'],
    [/^Duplicate tag handler (.+)$/, 'manipulador de tag duplicado: $1'],
    [/^(.+) does not support saving$/, '$1 não suporta salvar'],
    [/^YTT lines must be reduced to one shadow color before saving$/, 'as linhas YTT precisam ficar com uma cor de sombra antes de salvar'],
    [/^Attributes must be written right after the element start$/, 'atributos precisam vir logo depois do início do elemento'],
    [/^Invalid XML character in text: (.+)$/, 'caractere XML inválido no texto: $1'],
    [/^Invalid HTML color: (.+)$/, 'cor HTML inválida: $1'],
    [/^Can't intersect with a non-overlapping time range$/, 'não dá para cruzar intervalos que não se sobrepõem'],
    [/^Can't union with a non-overlapping time range$/, 'não dá para unir intervalos que não se sobrepõem'],
    [/^No size factor defined for font (.+)$/, 'nenhum fator de tamanho definido para a fonte $1'],
    [/^Invalid timestamp: (.+)$/, 'tempo inválido: $1'],
    [/^Invalid anchor point: (.+)$/, 'ponto de âncora inválido: $1'],
    [/^Invalid id: (.+)$/, 'id inválido: $1'],
    [/^Invalid opacity: (.+)$/, 'opacidade inválida: $1'],
    [/^Invalid edge type id: (.+)$/, 'id de tipo de borda inválido: $1'],
    [/^Invalid offset type id: (.+)$/, 'id de tipo de deslocamento inválido: $1'],
    [/^Invalid anchor point id: (.+)$/, 'id de ponto de âncora inválido: $1'],
    [/^Invalid ruby part: (.+)$/, 'parte ruby inválida: $1'],
  ];
  for (const [pattern, replacement] of patterns) {
    if (pattern.test(text)) return text.replace(pattern, replacement);
  }
  return text;
}
// --fade-sombras[=40]: no fade, tira sombra/contorno quando a opacidade do texto fica abaixo de 40% (ver YttDocument)
const fadeArg = args.find((a) => a === '--fade-sombras' || a.startsWith('--fade-sombras='));
const fadeShadowCutoff = fadeArg ? Number(fadeArg.split('=')[1] ?? 40) : null;
// Hierarquia de tags (docs/hierarquia-de-tags.md): fade, karaokê e \ytchroma compõem em vez de um cancelar o outro,
// e no fade a cor do contorno vai até a do texto; abaixo de 40% (ou do valor de --fade-sombras=N) o contorno sai.
// Ligada por padrão; --modo-original deixa as sombras como no YTSubConverter.
const ORIGINAL_FLAG = '--modo-original';
const tagHierarchy = !args.includes(ORIGINAL_FLAG);
// --sem-quebra: o preenchimento invisível do começo/fim de cada linha do .ytt não cria pontos de quebra de linha
// (teste para legendas perto das bordas, que o YouTube passou a quebrar; ver noWrapPadding em YttDocument).
const NOWRAP_FLAG = '--sem-quebra';
const noWrapPadding = args.includes(NOWRAP_FLAG);
// --bordas: legenda perto da borda esquerda/direita troca a âncora para o lado da borda, para o YouTube não espremer
// a largura (ver fitEdges / getWindowPosition em YttDocument).
const EDGES_FLAG = '--bordas';
const fitEdges = args.includes(EDGES_FLAG);
// Experimental, para baixar a taxa do .ytt (src/formats/yttReduce.js):
// --camadas=N: no máximo N cópias simultâneas do mesmo texto (camadas de sombra, \ytchroma, linhas repetidas)
// --sem-onda-alpha: as letras que aparecem/somem com opacidade intermediária quadro a quadro passam direto
const layersArg = args.find((a) => a.startsWith('--camadas='));
const maxLayers = layersArg ? Number(layersArg.split('=')[1]) || null : null;
const NOWAVE_FLAG = '--sem-onda-alpha';
const noAlphaWave = args.includes(NOWAVE_FLAG);
// --sem-animacao-fs: cada letra fica com um tamanho só (sem os quadros de \fs/\fscx/\fscy animados)
const NOFS_FLAG = '--sem-animacao-fs';
const noFontSizeAnimation = args.includes(NOFS_FLAG);
// --sem-tremor: posição que vai e volta (\shake) fica parada; --sem-animacao-cor: cor que troca a cada quadro fica
// no estado estável; --quadros=N: mantém cerca de N% dos quadros das animações
const NOSHAKE_FLAG = '--sem-tremor';
const noShake = args.includes(NOSHAKE_FLAG);
const NOCOLOR_FLAG = '--sem-animacao-cor';
const noColorAnimation = args.includes(NOCOLOR_FLAG);
const framesArg = args.find((a) => a.startsWith('--quadros='));
const framePercent = framesArg ? Number(framesArg.split('=')[1]) || 100 : 100;
// --sem-chroma: tira as cópias coloridas do \ytchroma; --estatica: cada fala num quadro só, no estado final
const NOCHROMA_FLAG = '--sem-chroma';
const noChroma = args.includes(NOCHROMA_FLAG);
const STATIC_FLAG = '--estatica';
const staticLines = args.includes(STATIC_FLAG);
// --sami: negrito/sublinhado no celular pelas tags SAMI escondidas no ruby (experimental, ver addSamiTags em ytt.js)
const SAMI_FLAG = '--sami';
const samiTags = args.includes(SAMI_FLAG);
// Corrigir duplicação massiva (src/dedup.js): de .ytt/.json3 para .srt, e de .srt/.sbv com duplicação massiva para qualquer saída, é automático, como na ferramenta YTT → SRT.
// --manter-duplicacao desliga; --corrigir-duplicacao aplica também na saída .ytt/.ass.
const DEDUP_FLAG = '--corrigir-duplicacao';
const KEEP_DUP_FLAG = '--manter-duplicacao';
const forceDedup = args.includes(DEDUP_FLAG);
const keepDuplication = args.includes(KEEP_DUP_FLAG);
// --interpretar-tags: .srt/.sbv com tags do .ass/.ytt no texto vira um .ass e é lido como tal (src/srtTags.js)
const TAGS_FLAG = '--interpretar-tags';
const srtTags = args.includes(TAGS_FLAG);
// --recuperar-tags: .ytt/.json3 -> .ass tentando reconstruir as tags originais (src/recover/recoverTags.js)
const RECOVER_FLAG = '--recuperar-tags';
const recover = args.includes(RECOVER_FLAG);
// --raio-captura=40: raio (px) em que as cópias do \ytchroma são capturadas e ligadas à linha principal
const radiusArg = args.find((a) => a.startsWith('--raio-captura='));
const captureRadius = radiusArg ? Number(radiusArg.split('=')[1]) : undefined;
// Experimental, para AUMENTAR a fluidez (src/animationFps.js): --fps=N quadros por segundo nas animações (o original
// usa ~15: um quadro a cada 2 do pseudo-vídeo fixo de 29,97 fps; até 30 fica nessa grade, 60 sai dela e não foi
// testado); --fps=auto escolhe o maior (até 30) que deixa a taxa até --fps-alvo=80 (% do limite do navegador, 10240 bits/s),
// usando a duração --duracao=m:ss (sem ela, o fim da última legenda). Num .ytt/.json3 passa pela recuperação das tags.
const fpsArg = args.find((a) => a.startsWith('--fps='));
const fpsValue = fpsArg ? fpsArg.split('=')[1].trim().toLowerCase() : null;
const fpsTargetArg = args.find((a) => a.startsWith('--fps-alvo='));
const fpsTarget = fpsTargetArg ? Number(fpsTargetArg.split('=')[1]) / 100 : undefined;
const durationArg = args.find((a) => a.startsWith('--duracao='));
const durationMs = durationArg ? parseDurationArg(durationArg.split('=')[1]) : null;
function parseDurationArg(text) {
  const parts = String(text).trim().replace(',', '.').split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  return Math.round(parts.reduce((acc, n) => acc * 60 + n, 0) * 1000) || null;
}
const [input, outputArg] = args.filter((a) => a !== fpsArg && a !== fpsTargetArg && a !== durationArg && a !== fadeArg && a !== ORIGINAL_FLAG && a !== NOWRAP_FLAG && a !== EDGES_FLAG && a !== layersArg && a !== NOWAVE_FLAG && a !== NOFS_FLAG && a !== NOSHAKE_FLAG && a !== NOCOLOR_FLAG && a !== framesArg && a !== NOCHROMA_FLAG && a !== STATIC_FLAG && a !== SAMI_FLAG && a !== DEDUP_FLAG && a !== KEEP_DUP_FLAG && a !== RECOVER_FLAG && a !== radiusArg && a !== TAGS_FLAG);
if (!input || input === '-h' || input === '--help' || input === '--ajuda') {
  if (english) {
    console.error('Usage: ytsubconverter <input.(srt|sbv|ass|ytt|srv3|json3|ttml|vtt)> [output.(ytt|srv3|srt|ass|ttml|vtt)] [--lang=en|pt] [--fade-shadows[=40]] [--original-mode] [--no-wrap] [--fit-edges] [--layers=N] [--no-alpha-wave] [--no-font-size-animation] [--no-shake] [--no-color-animation] [--frames=N] [--fps=N|auto [--fps-target=80] [--duration=m:ss]] [--no-chroma] [--static] [--sami] [--keep-duplication | --fix-duplication] [--interpret-tags] [--recover-tags [--capture-radius=40]]');
  } else {
    console.error('Uso: ytsubconverter <entrada.(srt|sbv|ass|ytt|srv3|json3|ttml|vtt)> [saida.(ytt|srv3|srt|ass|ttml|vtt)] [--idioma=pt|en] [--fade-sombras[=40]] [--modo-original] [--sem-quebra] [--bordas] [--camadas=N] [--sem-onda-alpha] [--sem-animacao-fs] [--sem-tremor] [--sem-animacao-cor] [--quadros=N] [--fps=N|auto [--fps-alvo=80] [--duracao=m:ss]] [--sem-chroma] [--estatica] [--sami] [--manter-duplicacao | --corrigir-duplicacao] [--interpretar-tags] [--recuperar-tags [--raio-captura=40]]');
  }
  process.exit(input ? 0 : 1);
}

// O formato de entrada é reconhecido pelo conteúdo; a extensão só é usada se o conteúdo não for reconhecido.
let content;
try {
  content = readFileSync(input);
} catch (err) {
  console.error(`${english ? 'Error' : 'Erro'}: ${errorText(err)}`);
  process.exit(1);
}
const inputFormat = getInputFormat(input, content);
// Sem saída: .ytt/.srv3/json3/.ttml/.vtt viram .srt, o resto vira .ytt, com o nome da entrada sem a extensão.
const base = input.replace(/\.txt$/i, '').replace(/\.[a-z0-9]{1,5}$/i, '') || input;
const isYttLike = isFrameFormat(inputFormat);
if (recover && !isYttLike) {
  console.error(english
    ? 'Error: --recover-tags only works with .ytt/.srv3/.json3/.ttml/.vtt input.'
    : 'Erro: --recuperar-tags só vale para entrada .ytt/.srv3/.json3/.ttml/.vtt.');
  process.exit(1);
}
const defaultExt = recover ? (english ? '.recovered.ass' : '.recuperado.ass') : isYttLike ? '.srt' : '.ytt';
// Nunca sobrescreve a entrada (ex.: um .ytt salvo como "legenda.srt" convertido para .srt).
const output = outputArg ?? (base + defaultExt === input ? `${base}.${english ? 'converted' : 'convertido'}${defaultExt}` : base + defaultExt);

try {
  const doc = await loadDocument(input, content, { tagHierarchy, srtTags });
  if (recover) {
    if (extname(output).toLowerCase() !== '.ass') {
      throw new Error(english
        ? '--recover-tags produces .ass: use an .ass output.'
        : '--recuperar-tags gera .ass: use uma saída .ass.');
    }
    const result = recoverTags({ lines: doc.lines, videoDimensions: doc.videoDimensions }, { captureRadius });
    writeFileSync(output, '\uFEFF' + result.ass, 'utf8');
    console.log(`${input} -> ${output} (${result.events.length} ${english ? 'lines' : 'linhas'})`);
    const tags = Object.entries(result.summary).map(([tag, n]) => `\\${tag} ×${n}`).join(', ');
    console.log(`${english ? 'Recovered tags' : 'Tags recuperadas'}: ${tags || (english ? 'none' : 'nenhuma')}`);
    if (result.styles.some((st) => st.shadowTypes.length > 1)) {
      const xml = output.replace(/\.ass$/i, '') + '.StyleOptions.xml';
      writeFileSync(xml, result.styleOptionsXml, 'utf8');
      console.log(english
        ? `Styles with multiple shadows: ${xml} (StyleOptions.xml for the original YTSubConverter)`
        : `Estilos com várias sombras: ${xml} (StyleOptions.xml para o YTSubConverter original)`);
    }
    // Refaz o .ytt a partir do .ass recuperado e compara com o original (a cada 100 ms).
    const { remakeYtt } = await import('../src/compare/remake.js');
    const { compareDocuments } = await import('../src/compare/compareYtt.js');
    const { doc: remade } = await remakeYtt(result);
    const cmp = compareDocuments((await loadDocument(input, content)).lines, remade.lines);
    const p = (v) => v.toFixed(1);
    console.log(english
      ? `Similarity between the rebuilt .ytt and the original: ${p(cmp.similarity)}% (text ${p(cmp.byProperty.text)}%, ` +
        `position ${p(cmp.byProperty.position)}%, color ${p(cmp.byProperty.color)}%, opacity ${p(cmp.byProperty.opacity)}%; ` +
        `${cmp.segments.length} differing segments)`
      : `Semelhança do .ytt refeito com o original: ${p(cmp.similarity)}% (texto ${p(cmp.byProperty.text)}%, ` +
        `posição ${p(cmp.byProperty.position)}%, cor ${p(cmp.byProperty.color)}%, opacidade ${p(cmp.byProperty.opacity)}%; ` +
        `${cmp.segments.length} trechos com diferença)`);
    process.exit(0);
  }
  const outputExt = extname(output).toLowerCase();
  const toSrt = outputExt === '.srt';
  // Num .srt/.sbv com duplicação massiva a correção vale para qualquer saída (as repetições não são animação).
  const plainInput = inputFormat === InputFormat.Srt || inputFormat === InputFormat.Sbv;
  if ((forceDedup || ((toSrt || plainInput) && !keepDuplication)) && canFixMassiveDuplication(doc)) fixMassiveDuplication(doc, { plainText: toSrt });
  const plain = inputFormat === InputFormat.Srt || inputFormat === InputFormat.Sbv;
  if (srtTags && plain && outputExt === '.ass') {
    // Grava o .ass montado direto, com os estilos wp2, ws1… (o escritor .ass trocaria pelos estilos YT*).
    const { srtTagsToAss } = await import('../src/srtTags.js');
    writeFileSync(output, '\uFEFF' + srtTagsToAss(content, inputFormat), 'utf8');
    console.log(`${input} -> ${output}`);
    process.exit(0);
  }
  const yttOptions = { fadeShadowCutoff, tagHierarchy, noWrapPadding, fitEdges, maxLayers, noAlphaWave, noFontSizeAnimation, noShake, noColorAnimation, framePercent, noChroma, staticLines, samiTags };
  if (fpsValue && ['.ytt', '.srv3'].includes(outputExt)) {
    const { convertWithAnimationFps, ORIGINAL_ANIMATION_FPS } = await import('../src/animationFps.js');
    const { gzipSync } = await import('node:zlib');
    const r = await convertWithAnimationFps(input, content, fpsValue === 'auto' ? 'auto' : Number(fpsValue), {
      loadOptions: { tagHierarchy, srtTags }, yttOptions, durationMs, target: fpsTarget, gzip: async (t) => gzipSync(t).length,
    });
    writeFileSync(output, '\uFEFF' + r.ytt, 'utf8');
    const n = (v) => Math.round(v).toLocaleString(english ? 'en-US' : 'pt-BR');
    console.log(english
      ? `${input} -> ${output} (${r.fps ?? ORIGINAL_ANIMATION_FPS} fps in animations, ~${n(r.bitsPerSecond)} bits/s)`
      : `${input} -> ${output} (${r.fps ?? ORIGINAL_ANIMATION_FPS} fps nas animações, ~${n(r.bitsPerSecond)} bits/s)`);
    if (r.recovered) {
      console.log(english
        ? '.ytt/.json3 input: tags were recovered (heuristic) and the .ytt was rebuilt with more frames.'
        : 'Entrada .ytt/.json3: as tags foram recuperadas (heurística) e o .ytt foi refeito com mais quadros.');
    }
    if (r.tries) {
      console.log(english
        ? `Tested: ${r.tries.map((x) => `${x.fps ?? ORIGINAL_ANIMATION_FPS} fps = ${n(x.bitsPerSecond)} bits/s${x.fits ? '' : ' (above target)'}`).join('; ')}. Target: ${n(r.targetBitsPerSecond)} bits/s.`
        : `Testados: ${r.tries.map((x) => `${x.fps ?? ORIGINAL_ANIMATION_FPS} fps = ${n(x.bitsPerSecond)} bits/s${x.fits ? '' : ' (acima do alvo)'}`).join('; ')}. Alvo: ${n(r.targetBitsPerSecond)} bits/s.`);
    }
    if (!durationMs) {
      console.log(english
        ? 'Without --duration: the rate uses the end of the last subtitle; on a longer video it is lower.'
        : 'Sem --duracao: a taxa usa o fim da última legenda; num vídeo mais longo ela é menor.');
    }
    if (r.bitsPerSecond > 500) {
      console.log(english
        ? 'Warning: above ~500 bits/s, subtitles may not appear on TV (test estimate).'
        : 'Aviso: acima de ~500 bits/s a legenda pode não aparecer na TV (estimativa dos testes).');
    }
    process.exit(0);
  }
  const result = convertDocument(doc, outputExt, yttOptions);
  writeFileSync(output, result.save({ bom: true }), 'utf8');
  console.log(`${input} -> ${output}`);
} catch (err) {
  console.error(`${english ? 'Error' : 'Erro'}: ${errorText(err)}`);
  process.exit(1);
}
