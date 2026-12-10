// Página do conversor: roda tudo no navegador com os mesmos módulos do port (sem servidor).
import { loadDocument, convertDocument, getInputFormat } from '../src/convert.js';
import { InputFormat, isFrameFormat } from '../src/detect.js';
import { YttDocument } from '../src/formats/ytt.js';
import { YttPreview } from './preview.js';
import { startFromLink } from './youtubeEmbed.js';
import { parseYouTubeLink } from '../src/youtube/api.js';
import { canFixMassiveDuplication, fixMassiveDuplication, looksMassivelyDuplicated } from '../src/dedup.js';
import { simulateYouTubeEditor } from '../src/youtubeEditor.js';
import { srtTagsToAss } from '../src/srtTags.js';
import { errorParam, initI18n, setText, t } from './i18n.js';
import { initTheme } from './theme.js';
import { recoverTags } from '../src/recover/recoverTags.js';
import { remakeYtt } from '../src/compare/remake.js';
import { ComparePanel } from './comparePanel.js';
import { checkCompatibility } from '../src/compat.js';
import { isMediaFile } from './videoFile.js';
import { initOptionGroups } from './optionGroups.js';
import { prepareFpsSource, pickAnimationFps, normalizeAnimationFps } from '../src/animationFps.js';
import { parseDuration } from './ratePanel.js';
import { initYouTubePanel } from './youtubePanel.js';

initI18n(document.getElementById('lang'));
initTheme(document.getElementById('theme'));
initOptionGroups();

/** Erro com mensagem traduzível (chave em i18n.js). */
class PageError extends Error {
  constructor(key) {
    super(key);
    this.i18nKey = key;
  }
}

const drop = document.getElementById('drop');
const input = document.getElementById('file');
const format = document.getElementById('format');
const fadeShadows = document.getElementById('fadeShadows');
const fadeCutoff = document.getElementById('fadeCutoff');
const tagHierarchy = document.getElementById('tagHierarchy');
const noWrapPadding = document.getElementById('noWrapPadding');
const fitEdges = document.getElementById('fitEdges');
const maxLayers = document.getElementById('maxLayers');
const noAlphaWave = document.getElementById('noAlphaWave');
const noFontSize = document.getElementById('noFontSize');
const noShake = document.getElementById('noShake');
const noColorAnim = document.getElementById('noColorAnim');
const framePercent = document.getElementById('framePercent');
const noChroma = document.getElementById('noChroma');
const staticLines = document.getElementById('staticLines');
const samiTags = document.getElementById('samiTags');
const animFps = document.getElementById('animFps');
const fpsTarget = document.getElementById('fpsTarget');
const captureRadius = document.getElementById('captureRadius');
const fixDuplication = document.getElementById('fixDuplication');
const cleanPositions = document.getElementById('cleanPositions');
const cleanWindow = document.getElementById('cleanWindow');
const cleanStyles = document.getElementById('cleanStyles');
const cleanAll = document.getElementById('cleanAll');
const simulateUpload = document.getElementById('simulateUpload');
const interpretTags = document.getElementById('interpretTags');
const results = document.getElementById('results');
const preview = new YttPreview(document.getElementById('preview'));
const compare = new ComparePanel(document.getElementById('compare'));

const YTT_EXTENSIONS = ['.ytt', '.srv3'];

/** Nome sem a extensão ("legenda.json3.txt" -> "legenda"; sem extensão fica como está). */
function baseName(name) {
  return name.replace(/\.txt$/i, '').replace(/\.[a-z0-9]{1,5}$/i, '') || name;
}

/**
 * Converte um arquivo. Devolve o arquivo para baixar e o .ytt usado no preview.
 * O formato de entrada é reconhecido pelo conteúdo (a extensão só é usada se o conteúdo não for reconhecido).
 * O preview sempre existe: se o destino não é .ytt, gera um .ytt só para mostrar.
 * Com as opções experimentais de taxa, `baseline` gera o mesmo .ytt sem elas (o "antes" da calculadora).
 * Com mais fps nas animações, `baseline` é o mesmo arquivo com o fps original e `fpsInfo` diz o que foi escolhido.
 * @returns {Promise<{download: {name: string, blob: Blob}, ytt: string | Uint8Array, baseline: (() => Promise<string>) | null, fpsInfo?: object | null}>}
 */
async function convertFile(file, targetExt) {
  const cutoff = Number(fadeCutoff.value);
  const options = {
    // Com a hierarquia, a porcentagem é sempre o ponto em que o contorno sai e o texto some sozinho.
    fadeShadowCutoff: (fadeShadows.checked || tagHierarchy.checked) && cutoff > 0 ? Math.min(cutoff, 100) : null,
    tagHierarchy: tagHierarchy.checked,
    noWrapPadding: noWrapPadding.checked,
    fitEdges: fitEdges.checked,
    // Experimentais, para baixar a taxa (src/formats/yttReduce.js)
    maxLayers: maxLayers.value ? Number(maxLayers.value) : null,
    noAlphaWave: noAlphaWave.checked,
    noFontSizeAnimation: noFontSize.checked,
    noShake: noShake.checked,
    noColorAnimation: noColorAnim.checked,
    noChroma: noChroma.checked,
    staticLines: staticLines.checked,
    // Experimental: negrito/sublinhado no celular pelas tags SAMI (ver addSamiTags em src/formats/ytt.js)
    samiTags: samiTags.checked,
    framePercent: Math.min(Math.max(Number(framePercent.value) || 100, 10), 100),
  };
  const reducing = options.maxLayers != null || options.noAlphaWave || options.noFontSizeAnimation || options.noShake || options.noColorAnimation || options.framePercent < 100 || options.noChroma || options.staticLines;
  const content = new Uint8Array(await file.arrayBuffer());
  const format = getInputFormat(file.name, content);
  if (!format) throw new PageError('errUnknownFormat');
  // Corrigir duplicação massiva: num .srt/.sbv vale para qualquer saída (as repetições não são animação, voltariam
  // no .ytt/.ass); num .ytt/.json3 só para a saída .srt (no .ytt/.ass os quadros são a animação).
  const plainInput = format === InputFormat.Srt || format === InputFormat.Sbv;
  const dedup = fixDuplication.checked && (targetExt === '.srt' || plainInput);
  const isYtt = format === InputFormat.Ytt;
  const name = baseName(file.name) + targetExt;

  // Um .ytt com destino .ytt não precisa de conversão: o arquivo baixado é o próprio (a não ser que a opção do fade
  // esteja ligada, que muda as sombras).
  if (isYtt && YTT_EXTENSIONS.includes(targetExt) && options.fadeShadowCutoff == null && !reducing && !options.samiTags && !animFps.value) {
    return { download: { name, blob: file }, ytt: content, baseline: null };
  }

  // Mais fluidez (experimental, src/animationFps.js): só na saída .ytt/.srv3 e em entradas com animação (.ass, .srt com
  // tags interpretadas) ou quadros prontos (.ytt/.json3, que passam pela recuperação das tags).
  const fpsChoice = animFps.value;
  const fpsInput = format === InputFormat.Ass || isFrameFormat(format) || (plainInput && interpretTags.checked);
  let fpsNotice = null;
  if (fpsChoice && fpsInput && YTT_EXTENSIONS.includes(targetExt)) {
    const result = await convertWithFps(file, content, fpsChoice, options);
    fpsNotice = result.info;
    if (result.ytt) {
      const download = { name, blob: new Blob(['\uFEFF' + result.ytt], { type: 'text/plain;charset=utf-8' }) };
      // O "antes" da calculadora: o mesmo arquivo com o fps original (e as outras opções iguais).
      const baseline = async () => (isYtt && options.fadeShadowCutoff == null && !reducing && !options.samiTags
        ? new TextDecoder().decode(content)
        : convertDocument(await load(file.name, content, dedup, false), '.ytt', options).save());
      return { download, ytt: result.ytt, baseline, fpsInfo: result.info };
    }
  }

  const doc = await load(file.name, content, dedup, true);
  if (doc.lines.length === 0) throw new PageError('errNoSubtitles');
  // .srt/.sbv com tags interpretadas e saída .ass: baixa o .ass montado direto, com os estilos wp2, ws1… que os ids
  // do .ytt viraram (o escritor .ass trocaria tudo pelos estilos YT*).
  const text = plainInput && interpretTags.checked && targetExt === '.ass'
    ? '\uFEFF' + srtTagsToAss(content, format)
    : convertDocument(doc, targetExt, options).save({ bom: true });
  // O BOM vem como \uFEFF no texto; o Blob grava em UTF-8.
  const download = { name, blob: new Blob([text], { type: 'text/plain;charset=utf-8' }) };

  let ytt;
  // "Simular o envio ao YouTube": o preview mostra o .srt/.sbv como o servidor do YouTube o lê (tags do .ass no
  // texto, entradas descartadas); o arquivo baixado não muda.
  if (plainInput && simulateUpload.checked) {
    const sim = await load(file.name, content, dedup, false, { youtubeUpload: true });
    ytt = convertDocument(sim, '.ytt', options).save();
  } else if (YTT_EXTENSIONS.includes(targetExt)) ytt = text;
  // Saída .ttml/.vtt: o preview mostra o que o arquivo guarda (sem os efeitos que ele não tem), lendo o arquivo gerado.
  else if (targetExt === '.ttml' || targetExt === '.vtt') ytt = convertDocument(await loadDocument(name, text), '.ytt', options).save();
  else if (isYtt && !dedup) ytt = content;
  // save() altera o documento, então o .ytt do preview sai de uma leitura nova.
  // Com a correção, o preview mostra as frases já juntas, mas com as cores e posições.
  else ytt = convertDocument(await load(file.name, content, dedup, false), '.ytt', options).save();
  const baseline = reducing
    ? async () => convertDocument(await load(file.name, content, dedup, false), '.ytt', { ...options, maxLayers: null, noAlphaWave: false, noFontSizeAnimation: false, noShake: false, noColorAnimation: false, framePercent: 100, noChroma: false, staticLines: false }).save()
    : null;
  return { download, ytt, baseline, fpsInfo: fpsNotice };
}

/**
 * Converte com outro fps nas animações (fixo ou automático). ytt é null quando fica no original (o automático não
 * achou fps que caiba): aí a conversão normal segue, sem refazer um .ytt/.json3 pela recuperação.
 * @returns {Promise<{ytt: string | null, info: object | null}>}
 */
async function convertWithFps(file, content, choice, options) {
  const source = await prepareFpsSource(file.name, content,
    { tagHierarchy: tagHierarchy.checked, srtTags: interpretTags.checked }, { captureRadius: Number(captureRadius.value) });
  const make = async (fps) => convertDocument(await source.load(fps), '.ytt', options).save();
  if (choice !== 'auto') {
    const fps = normalizeAnimationFps(choice);
    return fps ? { ytt: await make(fps), info: { auto: false, fps, recovered: source.recovered } } : { ytt: null, info: null };
  }
  const target = Math.min(Math.max(Number(fpsTarget.value) || 80, 10), 100) / 100;
  const result = await pickAnimationFps(make, { durationMs: fpsDuration(), target });
  const info = { auto: true, fps: result.fps, tries: result.tries, target, targetBitsPerSecond: result.targetBitsPerSecond, recovered: source.recovered };
  // Ficou no original: o aviso continua na calculadora, mas o arquivo é o da conversão normal.
  return { ytt: result.fps == null ? null : result.ytt, info };
}

/** Duração para o automático: a digitada na calculadora, a do vídeo do preview ou null (fim da última legenda). */
function fpsDuration() {
  const typed = parseDuration(document.querySelector('.rate-duration-input')?.value);
  if (typed) return typed;
  const video = preview.hasVideo ? preview.video.duration : NaN;
  return Number.isFinite(video) && video > 0 ? video * 1000 : null;
}

/** Lê o arquivo e, se pedido e a entrada for .ytt/.json3 ou um .srt com duplicação massiva, junta as cópias quadro a quadro. */
async function load(fileName, content, dedup, plainText, extra = {}) {
  const doc = await loadDocument(fileName, content, { tagHierarchy: tagHierarchy.checked, srtTags: interpretTags.checked, ...extra });
  if (dedup && canFixMassiveDuplication(doc)) fixMassiveDuplication(doc, { plainText });
  return doc;
}

// A correção de duplicação vale para qualquer saída num .srt/.sbv e só para .srt num .ytt/.json3, então a caixa
// fica sempre disponível (o tipo de cada arquivo só é conhecido na conversão).

/**
 * Arquivos carregados. Cada um guarda a linha da lista e o que está aberto dele, para ser convertido de novo quando
 * uma opção que muda a saída muda (ou no botão "Atualizar arquivos"), sem precisar soltar o arquivo outra vez.
 * @typedef {{file: File, li: HTMLLIElement, status: HTMLElement, actions: HTMLElement, urls: string[],
 *   recovered: boolean, run: number, compat?: HTMLElement}} Entry
 * @type {Entry[]}
 */
const entries = [];
/** Arquivo mostrado no preview e no comparador (para reabrir no mesmo ponto depois de atualizar). */
let previewEntry = null;
let compareEntry = null;

function addEntry(file) {
  const li = document.createElement('li');
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = file.name;
  const status = document.createElement('span');
  const actions = document.createElement('span');
  actions.className = 'actions';
  li.append(name, status, actions);
  results.prepend(li);
  const entry = { file, li, status, actions, urls: [], recovered: false, run: 0 };
  entries.push(entry);
  updateRefreshState();
  return entry;
}

function objectUrl(entry, blob) {
  const url = URL.createObjectURL(blob);
  entry.urls.push(url);
  return url;
}

/**
 * Converte (ou reconverte) um arquivo com as opções atuais e refaz os botões da linha.
 * @param {Entry} entry
 * @param {{open?: boolean, refresh?: boolean}} opts open: abrir o preview; refresh: é uma atualização
 */
async function processEntry(entry, { open = false, refresh = false } = {}) {
  const run = ++entry.run;
  const stale = () => run !== entry.run;
  const { file, status } = entry;
  // Os botões novos são montados fora da página e trocados de uma vez, para a lista não pular durante a atualização.
  const next = document.createElement('span');
  next.className = 'actions';
  const swap = () => {
    entry.actions.replaceWith(next);
    entry.actions = next;
  };
  status.className = '';
  setText(status, refresh ? 'refreshing' : 'converting');
  const oldUrls = entry.urls;
  entry.urls = [];
  try {
    const { download, ytt, baseline, fpsInfo = null } = await convertFile(file, format.value);
    if (stale()) return;
    const dl = { name: download.name, url: objectUrl(entry, download.blob) };
    entry.download = dl;
    const show = (keepTime = false) => {
      previewEntry = entry;
      preview.captureRadius = Number(captureRadius.value);
      showPreview(ytt, file.name, dl, keepTime, baseline, fpsInfo);
    };

    const btn = document.createElement('button');
    btn.type = 'button';
    setText(btn, 'viewPreview');
    btn.addEventListener('click', () => show());
    const a = document.createElement('a');
    a.className = 'btn';
    a.href = dl.url;
    a.download = dl.name;
    setText(a, 'downloadFile', { name: dl.name });
    next.append(btn, a);
    await addRecoverButton(entry, next);
    if (stale()) return;
    swap();
    status.className = 'ok';
    setText(status, 'done');
    // Só para saída .ytt/.srv3: é o arquivo que vai para o YouTube com os efeitos.
    if (YTT_EXTENSIONS.includes(download.name.slice(download.name.lastIndexOf('.')).toLowerCase())) showCompat(entry, ytt, stale);
    else entry.compat?.remove();

    if (open) show();
    else if (refresh && previewEntry === entry && !preview.root.hidden) show(true);
  } catch (err) {
    if (stale()) return;
    console.error(err);
    status.className = 'err';
    entry.compat?.remove();
    entry.compat = null;
    // Erros da própria página são traduzidos; os da conversão aparecem como vieram.
    setText(status, 'error', { message: errorParam(err) });
    swap();
    // O preview pode estar mostrando a conversão anterior: os links dela continuam valendo.
    entry.urls.push(...oldUrls.splice(0));
    // A recuperação de tags lê o .ytt/.json3 por conta própria: um erro na conversão não pode esconder o botão.
    await addRecoverButton(entry, next).catch((e) => console.error(e));
  } finally {
    // Os links antigos só são liberados depois que os novos estão na página.
    if (!stale()) for (const url of oldUrls) URL.revokeObjectURL(url);
  }
}

/**
 * Texto de compatibilidade por aparelho (PC, celular, TV) embaixo da linha do arquivo (src/compat.js).
 * @param {Entry} entry
 * @param {string | Uint8Array} ytt
 * @param {() => boolean} stale
 */
async function showCompat(entry, ytt, stale) {
  const box = document.createElement('div');
  box.className = 'compat';
  setText(box, 'compatChecking');
  if (entry.compat) entry.compat.replaceWith(box);
  else entry.li.append(box);
  entry.compat = box;
  try {
    const text = typeof ytt === 'string' ? ytt : new TextDecoder().decode(ytt);
    const result = await checkCompatibility(text);
    if (stale()) return;
    const title = document.createElement('p');
    title.className = 'compat-title';
    setText(title, 'compatTitle', { bps: Math.round(result.bitsPerSecond) });
    const rows = [['pc', 'compatPc'], ['phone', 'compatPhone'], ['tv', 'compatTv']].map(([id, label]) => {
      const device = result.devices[id];
      const row = document.createElement('div');
      row.className = `compat-device ${device.level}`;
      const name = document.createElement('strong');
      setText(name, label);
      const verdict = document.createElement('span');
      verdict.className = 'compat-verdict';
      setText(verdict, { ok: 'compatOk', warn: 'compatWarn', bad: 'compatBad' }[device.level]);
      row.append(name, verdict);
      if (device.notes.length) {
        const ul = document.createElement('ul');
        for (const note of device.notes) {
          const li = document.createElement('li');
          li.className = note.level;
          setText(li, note.key, note.params);
          ul.append(li);
        }
        row.append(ul);
      }
      return row;
    });
    box.removeAttribute('data-i18n');
    box.replaceChildren(title, ...rows);
  } catch (err) {
    console.error(err);
    if (!stale()) box.remove();
  }
}

/**
 * Arquivos soltos ou escolhidos: vídeos e áudios (reconhecidos pelo conteúdo) vão para o fundo do preview; o resto é legenda.
 * @param {File[]} files
 */
async function handleFiles(files) {
  const subtitles = [];
  let video = null;
  for (const file of files) {
    if (await isMediaFile(file).catch(() => false)) video = file;
    else subtitles.push(file);
  }
  if (video) {
    preview.setVideo(video);
    // Sem legenda ainda: o preview abre só com o vídeo, e a próxima legenda aparece por cima dele.
    if (!subtitles.length) preview.openForVideo(video.name);
  }
  for (const file of subtitles) {
    await processEntry(addEntry(file), { open: subtitles.length === 1 });
  }
}

/** Reconverte todos os arquivos carregados, mantendo o preview e o comparador abertos no mesmo ponto. */
async function refreshAll() {
  for (const entry of [...entries]) await processEntry(entry, { refresh: true });
}

const refreshBtn = document.getElementById('refresh');
function updateRefreshState() {
  refreshBtn.hidden = entries.length === 0;
}
refreshBtn.addEventListener('click', () => refreshAll());

// Qualquer opção que muda a saída reconverte os arquivos já carregados (com uma pequena espera, para não
// reconverter a cada tecla no campo de número).
let refreshTimer = null;
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  if (entries.length) refreshTimer = setTimeout(refreshAll, 400);
}
for (const el of [format, fadeShadows, fadeCutoff, tagHierarchy, noWrapPadding, fitEdges, maxLayers, noAlphaWave, noFontSize, noShake, noColorAnim, framePercent, animFps, fpsTarget, noChroma, staticLines, samiTags, captureRadius, fixDuplication, simulateUpload, interpretTags]) {
  el.addEventListener('change', scheduleRefresh);
  if (el.type === 'number') el.addEventListener('input', scheduleRefresh);
}

// No automático de "mais fluidez", a duração digitada na calculadora muda a conta: reconverte.
document.querySelector('.rate-duration-input')?.addEventListener('change', () => {
  if (animFps.value === 'auto') scheduleRefresh();
});

/** O que mostrar no preview: o .ytt gerado, ou como ele fica depois de passar pelo editor do YouTube. */
let lastPreview = null;

function showPreview(ytt, name, download, keepTime, baseline = null, fpsInfo = null) {
  lastPreview = { ytt, name, download, baseline, fpsInfo };
  // O preview lê o .ytt gerado (o mesmo arquivo que vai para o YouTube). Com a simulação do editor ligada, lê o
  // .ytt sem as definições do <head> que o editor perde; o arquivo baixado continua o mesmo.
  const loss = { positions: cleanPositions.checked, windowStyles: cleanWindow.checked, styles: cleanStyles.checked };
  const shown = simulateYouTubeEditor(ytt, loss);
  const doc = YttDocument.parse(shown);
  // Sem as posições, as cópias de cada quadro (uma por camada de sombra, por exemplo) caem todas na janela padrão e o
  // player as empilha. Com "Corrigir duplicação massiva" marcada, o preview junta essas cópias como a correção faz
  // com o .srt que sai do editor: cada fala aparece uma vez, e falas simultâneas continuam juntas.
  if (loss.positions && fixDuplication.checked && looksMassivelyDuplicated(doc)) fixMassiveDuplication(doc, { stacked: true });
  preview.show(doc, name, download, {
    keepTime, raw: () => YttDocument.parse(shown, { raw: true }),
    // A calculadora de taxa mede o arquivo que vai para o YouTube, não o que sobra depois do editor.
    source: ytt,
    baseline,
    fpsInfo,
  });
}

// Simulação do editor de legendas do YouTube: só muda o preview, então refaz o preview no mesmo ponto, sem converter.
function refreshEditorSimulation() {
  if (lastPreview && !preview.root.hidden) showPreview(lastPreview.ytt, lastPreview.name, lastPreview.download, true, lastPreview.baseline, lastPreview.fpsInfo);
}
for (const el of [cleanPositions, cleanWindow, cleanStyles]) el.addEventListener('change', refreshEditorSimulation);
// "Remover todos" = perder o <head> inteiro (estilos, janelas e posições); clicar de novo devolve tudo.
cleanAll.addEventListener('click', () => {
  const all = [cleanPositions, cleanWindow, cleanStyles];
  const value = !all.every((el) => el.checked);
  for (const el of all) el.checked = value;
  refreshEditorSimulation();
});

/**
 * Botão "Tentar recuperar tags originais (heurística)": só para .ytt/.srv3/.json3. Gera o .ass com as tags
 * deduzidas dos quadros (src/recover/recoverTags.js) e, se houver estilos com várias sombras, o StyleOptions.xml.
 * Numa atualização, se a recuperação já tinha sido feita, ela é refeita sozinha (sem baixar de novo).
 * @param {Entry} entry
 * @param {HTMLElement} actions onde ficam os botões
 */
async function addRecoverButton(entry, actions) {
  const { file } = entry;
  const run = entry.run;
  const content = new Uint8Array(await file.arrayBuffer());
  const format = getInputFormat(file.name, content);
  if (!isFrameFormat(format)) return;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'recover';
  setText(btn, 'recoverBtn');
  btn.dataset.i18nTitle = 'recoverTitle';
  btn.title = t('recoverTitle');
  const info = document.createElement('span');
  info.className = 'recover-info';
  const recover = async ({ auto = false } = {}) => {
    btn.disabled = true;
    setText(info, 'recovering');
    try {
      // Deixa o navegador desenhar o "Recuperando…" antes do trabalho pesado
      await new Promise((r) => setTimeout(r, 20));
      const doc = await loadDocument(file.name, content);
      const result = recoverTags({ lines: doc.lines, videoDimensions: doc.videoDimensions }, { captureRadius: Number(captureRadius.value) });
      if (run !== entry.run) return;
      entry.recovered = true;
      const name = `${baseName(file.name)}.${t('fileRecovered')}.ass`;
      const a = document.createElement('a');
      a.className = 'btn';
      a.href = objectUrl(entry, new Blob(['﻿' + result.ass], { type: 'text/plain;charset=utf-8' }));
      a.download = name;
      setText(a, 'downloadFile', { name });
      const tags = Object.entries(result.summary).map(([tag, n]) => `\\${tag} ×${n}`).join(', ');
      setText(info, 'recoverDone', { lines: result.events.length, tags: tags || { key: 'recoverNoTags' } });
      const extra = [a];
      if (result.styles.some((st) => st.shadowTypes.length > 1)) {
        const x = document.createElement('a');
        x.className = 'btn';
        x.href = objectUrl(entry, new Blob([result.styleOptionsXml], { type: 'application/xml' }));
        x.download = 'StyleOptions.xml';
        setText(x, 'recoverStyleOptions');
        extra.push(x);
      }
      const cmp = compareButton(entry, content, result);
      extra.push(cmp.btn);
      btn.replaceWith(...extra);
      if (!auto) a.click();
      // O comparador aberto com este arquivo é refeito com a recuperação nova, no mesmo ponto.
      else if (compareEntry === entry && !compare.root.hidden) await cmp.open(true);
    } catch (err) {
      console.error(err);
      btn.disabled = false;
      setText(info, 'error', { message: errorParam(err) });
    }
  };
  btn.addEventListener('click', () => recover());
  actions.append(btn, info);
  if (entry.recovered) await recover({ auto: true });
}

/**
 * Botão "Comparar original × refeito": converte o .ass recuperado de volta para .ytt (com o próprio port) e
 * mostra os dois lado a lado, com a semelhança medida a cada 100 ms (src/compare/compareYtt.js).
 */
function compareButton(entry, content, recovered) {
  const { file } = entry;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'compare-btn';
  setText(btn, 'compareBtn');
  btn.dataset.i18nTitle = 'compareTitle';
  btn.title = t('compareTitle');
  let ready = null;
  const open = async (keepTime = false) => {
    btn.disabled = true;
    setText(btn, 'comparing');
    try {
      await new Promise((r) => setTimeout(r, 20));
      if (!ready) {
        // Leitura nova do original: a recuperação pode ter mexido nas linhas da primeira.
        const original = await loadDocument(file.name, content);
        const { ytt, doc } = await remakeYtt(recovered);
        const name = `${baseName(file.name)}.${t('fileRemade')}.ytt`;
        const url = objectUrl(entry, new Blob(['﻿' + ytt], { type: 'text/plain;charset=utf-8' }));
        ready = { original: original.lines, remade: doc.lines, download: { name, url } };
      }
      compareEntry = entry;
      compare.show(ready.original, ready.remade, file.name, ready.download, { keepTime });
    } catch (err) {
      console.error(err);
      setText(btn, 'error', { message: errorParam(err) });
      btn.disabled = false;
      return;
    }
    setText(btn, 'compareBtn');
    btn.disabled = false;
  };
  btn.addEventListener('click', () => open());
  return { btn, open };
}

input.addEventListener('change', () => {
  handleFiles([...input.files]);
  input.value = '';
});
drop.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
});
// Soltar arquivos em qualquer lugar da página funciona (na área de upload, no preview ou fora deles): vídeos vão
// para o preview e legendas são convertidas. Também evita que o navegador abra o arquivo no lugar da página.
// A área sob o mouse (upload ou preview) fica destacada.
const dropZones = [drop, preview.root];
function markDropZone(target) {
  for (const zone of dropZones) zone.classList.toggle('over', Boolean(target) && zone.contains(target));
}
const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (hasFiles(e)) markDropZone(e.target);
});
window.addEventListener('dragleave', (e) => {
  // Saiu da janela (relatedTarget nulo): tira o destaque.
  if (!e.relatedTarget) markDropZone(null);
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  markDropZone(null);
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length) handleFiles(files);
  else openYouTubeLink(e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain'));
});

/**
 * Link de um vídeo do YouTube (colado, solto ou do painel do canal): o vídeo vai para o fundo do preview pelo embed.
 * @returns {boolean} se era um link de vídeo
 */
function openYouTubeLink(text, name = '') {
  const parsed = parseYouTubeLink(String(text ?? '').split(/\s+/)[0]);
  if (!parsed?.videoId) return false;
  // Primeiro abre o preview (que começa do zero), depois o vídeo, que pode começar no ?t= do link.
  preview.openForVideo(name || parsed.videoId);
  preview.setYouTube(parsed.videoId, { start: startFromLink(text), name });
  return true;
}

// Colar (Ctrl+V) um link do YouTube fora de um campo de texto também abre o vídeo no preview.
document.addEventListener('paste', (e) => {
  const target = /** @type {HTMLElement} */ (e.target);
  if (target.closest?.('input, textarea, select, [contenteditable]')) return;
  const text = e.clipboardData?.getData('text/plain');
  if (text && openYouTubeLink(text.trim())) e.preventDefault();
});

// Legendas do canal pela API do YouTube: o que é baixado abre na lista como um arquivo solto, e o que é enviado pode ser
// um dos arquivos já convertidos (o mais novo primeiro).
initYouTubePanel(document.getElementById('ytapi'), {
  openFiles: (files) => handleFiles(files),
  // Legenda baixada de um vídeo do canal: o preview usa o próprio vídeo (pelo embed), a não ser que já tenha um
  // arquivo de vídeo/áudio do computador.
  showVideo: (videoId, title) => {
    if (preview.video.src) return;
    preview.setYouTube(videoId, { name: title });
  },
  listOutputs: () => entries.filter((e) => e.download && e.status.className === 'ok').map((e) => e.download).reverse(),
});
