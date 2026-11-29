// "Corrigir duplicação massiva": junta as cópias quadro a quadro de uma legenda .ytt/.json3.
//
// Não existe no YTSubConverter original. É o port da lógica da ferramenta "YTT → SRT" do Carlos
// (coisasquegosto.vercel.app/YTT_Files/Ferramenta_para_converter_json3-ytt_para_srt, arquivo Logica.js).
// Um .ytt gerado a partir de um .ass com animação (\fade, \move, \t, karaokê, várias sombras) tem a mesma frase
// repetida em centenas de <p> de ~67 ms, um por quadro e um por camada de sombra. Isso fica ilegível num .srt.
// A lógica abaixo agrupa os quadros pela posição na tela (grade de 20%), junta os que continuam a mesma frase,
// resolve frases que se sobrepõem (fica a mais de baixo) e acerta os tempos entre uma frase e a próxima.
//
// Aqui ela roda sobre as linhas já lidas (Line), e não sobre o JSON cru: assim vale igual para .ytt e .json3.
// Com {plainText: true} (o caminho para .srt) cada linha sai com o texto exatamente como a ferramenta gera:
// numa linha só, sem espaços sobrando. Sem isso as linhas mantêm a formatação (cor, fonte, posição) de um dos
// quadros, para quem pede a correção também na saída .ytt/.ass.

import { YttDocument } from './formats/ytt.js';
import { SbvDocument, SrtDocument } from './formats/srt.js';

/** Gap máximo (ms) entre quadros para continuar a mesma frase. */
const MAX_MERGE_GAP = 200;
/** Duração mínima (ms) de uma frase para ela ficar. */
const MIN_DURATION = 300;
/** Tamanho da grade de posição (% da tela), na vertical e na horizontal. */
const GRID_V = 20;
const GRID_H = 20;
/** Se a próxima frase começa até este tanto (ms) depois do fim da atual, a atual é esticada até ela. */
const STRETCH_THRESHOLD = 500;

/** Diz se a opção se aplica a este documento (entradas .ytt/.srv3/.json3, e .srt/.sbv com duplicação massiva). */
export function canFixMassiveDuplication(doc) {
  if (doc instanceof YttDocument) return true;
  return isPlainDocument(doc) && looksMassivelyDuplicated(doc);
}

/** .srt/.sbv: sem posição, e várias falas podem aparecer ao mesmo tempo como entradas separadas. */
function isPlainDocument(doc) {
  return doc instanceof SrtDocument || doc instanceof SbvDocument;
}

/**
 * Um .srt normal não deve ser mexido. Um .srt com duplicação massiva (por exemplo o que o editor de legendas do
 * YouTube gera a partir de um .ytt animado) tem a maioria das entradas repetindo o texto de uma entrada que
 * acabou de aparecer (ou que está na tela ao mesmo tempo).
 */
export function looksMassivelyDuplicated(doc) {
  const lines = doc.lines.filter((l) => normalizeText(l.text, true));
  if (lines.length < 10) return false;
  const sorted = [...lines].sort((a, b) => a.start - b.start);
  let repeats = 0;
  for (let i = 1; i < sorted.length; i++) {
    const text = normalizeText(sorted[i].text, true);
    for (let j = i - 1; j >= 0 && sorted[i].start - sorted[j].end < MAX_MERGE_GAP && i - j <= 8; j--) {
      if (normalizeText(sorted[j].text, true) === text) {
        repeats++;
        break;
      }
    }
  }
  return repeats / sorted.length >= 0.3;
}

/**
 * Junta as cópias quadro a quadro das linhas do documento (altera e devolve o próprio documento).
 * @param {import('./formats/subtitleDocument.js').SubtitleDocument} doc
 * @param {{plainText?: boolean, stacked?: boolean}} [options] plainText: cada linha vira só o texto, numa linha
 *   (para .srt). stacked: o documento perdeu as posições (um .ytt depois do editor do YouTube, ver
 *   src/youtubeEditor.js) e o player empilha as falas simultâneas; aí ele é tratado como um .srt (cada fala na sua
 *   trilha, falas simultâneas continuam juntas na tela), mas cada linha guarda a formatação de um dos quadros.
 */
export function fixMassiveDuplication(doc, { plainText = false, stacked = false } = {}) {
  if (isPlainDocument(doc)) return fixPlainDuplication(doc);
  // TTML: as falas simultâneas ficam empilhadas na região, como no .ytt depois do editor do YouTube.
  if (stacked || doc.stackedLines) return fixPlainDuplication(doc, { keepFormatting: !plainText });
  const { width, height } = doc.videoDimensions ?? { width: 1280, height: 720 };

  // PASSO 1: extrai as frases, com a posição encaixada na grade
  const subs = [];
  for (const line of doc.lines) {
    const text = normalizeText(line.text);
    if (!text) continue;

    // Igual à ferramenta: sem posição conta como topo (0) e centro (50), e ah="0" também conta como centro
    // (o "ahHorPos || 50" dela). Mantido de propósito para o .srt sair idêntico ao da ferramenta.
    const vPos = line.position ? toYouTubeCoord(line.position.y, height) : 0;
    const hPos = (line.position ? toYouTubeCoord(line.position.x, width) : 0) || 50;
    const duration = line.end - line.start;
    subs.push({
      start: line.start,
      end: line.start + (duration || 1000),
      text,
      vPos,
      vGrid: Math.round(vPos / GRID_V) * GRID_V,
      hGrid: Math.round(hPos / GRID_H) * GRID_H,
      line,
    });
  }
  sortByStart(subs);

  // PASSO 2: agrupa por célula da grade
  const byCell = new Map();
  for (const sub of subs) {
    const key = `${sub.vGrid}-${sub.hGrid}`;
    if (!byCell.has(key)) byCell.set(key, []);
    byCell.get(key).push(sub);
  }

  // PASSO 3: dentro de cada célula, junta quadros seguidos com o mesmo texto ou texto que cresce/encolhe
  let merged = [];
  for (const frames of byCell.values()) {
    sortByStart(frames);
    let current = null;
    for (const frame of frames) {
      if (!current) {
        current = { ...frame };
        continue;
      }
      const gap = frame.start - current.end;
      const progression = frame.text.startsWith(current.text) || current.text.startsWith(frame.text);
      if (gap < MAX_MERGE_GAP && progression) {
        current.end = frame.end;
        if (frame.text.length > current.text.length) {
          current.text = frame.text;
          current.line = frame.line;
        } else if (frame.text === current.text && opacity(frame.line) > opacity(current.line)) {
          // Num fade o primeiro quadro é quase transparente: guarda a formatação do quadro mais visível.
          current.line = frame.line;
        }
      } else {
        if (current.end - current.start >= MIN_DURATION) merged.push(current);
        current = { ...frame };
      }
    }
    if (current && current.end - current.start >= MIN_DURATION) merged.push(current);
  }
  sortByStart(merged);

  // PASSO 3.5: colapsa frases iguais encadeadas (de células vizinhas)
  const collapsed = [];
  let cur = null;
  for (const sub of merged) {
    if (!cur) {
      cur = { ...sub };
      continue;
    }
    if (sub.start - cur.end <= 0 && sub.text === cur.text) {
      cur.end = sub.end;
    } else {
      collapsed.push(cur);
      cur = { ...sub };
    }
  }
  if (cur) collapsed.push(cur);
  merged = collapsed;

  // PASSO 4: resolve colisões no tempo (fica a de vPos maior, ou seja, a mais de baixo)
  let result = [];
  for (const sub of merged) {
    const collisions = result.filter((r) => r.start < sub.end && sub.start < r.end);
    if (collisions.length === 0) {
      result.push(sub);
      continue;
    }
    result = result.filter((r) => !(collisions.includes(r) && r.vPos < sub.vPos));
    if (collisions.every((c) => sub.vPos >= c.vPos)) result.push(sub);
  }
  sortByStart(result);

  // Descarta as de duração zero
  result = result.filter((r) => r.end - r.start !== 0);

  // PASSO 4.5: estica A até B se o buraco é pequeno, ou corta A no começo de B se elas se sobrepõem
  for (let i = 0; i < result.length - 1; i++) {
    const a = result[i];
    const b = result[i + 1];
    const diff = b.start - a.end;
    if (diff <= STRETCH_THRESHOLD) a.end = b.start;
  }

  doc.lines = result.map((r) => {
    const line = r.line.clone();
    line.start = r.start;
    line.end = r.end;
    // Os tempos de karaokê eram relativos ao quadro; a linha agora começa em outro ponto.
    for (const s of line.sections) s.startOffset = 0;
    if (plainText) {
      line.sections = [line.sections[0]];
      line.sections[0].text = r.text;
    } else {
      trimLine(line);
    }
    return line;
  });
  return doc;
}

/**
 * Versão para .srt/.sbv. Não há posição para separar as falas, e duas falas na tela ao mesmo tempo (por exemplo
 * kanji em cima e romaji embaixo) vêm como entradas intercaladas com os mesmos tempos. Por isso cada fala tem a
 * sua "trilha": um quadro continua a frase aberta com o mesmo texto (ou um texto que cresce/encolhe) que acabou
 * há menos de 200 ms. As quebras de linha dentro de uma entrada são mantidas, e falas simultâneas continuam
 * como entradas separadas que se sobrepõem (os players mostram as duas).
 */
function fixPlainDuplication(doc, { keepFormatting = false } = {}) {
  const frames = [];
  for (const line of doc.lines) {
    const text = normalizeText(line.text, true);
    if (!text) continue;
    frames.push({ start: line.start, end: line.end > line.start ? line.end : line.start + 1000, text, line, count: 1 });
  }
  sortByStart(frames);

  const phrases = [];
  let open = [];
  for (const frame of frames) {
    open = open.filter((p) => frame.start - p.end < MAX_MERGE_GAP);
    const target =
      open.find((p) => p.text === frame.text) ??
      open.find((p) => frame.text.startsWith(p.text) || p.text.startsWith(frame.text));
    if (!target) {
      const phrase = { ...frame };
      phrases.push(phrase);
      open.push(phrase);
      continue;
    }
    target.end = Math.max(target.end, frame.end);
    target.count++;
    if (frame.text.length > target.text.length) {
      target.text = frame.text;
      target.line = frame.line;
    } else if (keepFormatting && frame.text === target.text && opacity(frame.line) > opacity(target.line)) {
      // Num fade o primeiro quadro é quase transparente: guarda a formatação do quadro mais visível.
      target.line = frame.line;
    }
  }

  // Uma entrada solta e curta no meio das repetições é resto de animação; uma frase de várias entradas fica.
  let result = phrases.filter((p) => p.end - p.start >= MIN_DURATION || p.count === 1);
  sortByStart(result);

  // Frases iguais encadeadas viram uma só
  const collapsed = [];
  for (const p of result) {
    const prev = collapsed.findLast((c) => c.text === p.text && p.start - c.end <= 0);
    if (prev) prev.end = Math.max(prev.end, p.end);
    else collapsed.push(p);
  }
  result = collapsed;

  // Fecha buracos pequenos até a próxima frase (só quando a próxima começa depois do fim, sem cortar sobreposições)
  for (let i = 0; i < result.length - 1; i++) {
    const a = result[i];
    const next = result.slice(i + 1).find((b) => b.start > a.start);
    const diff = next ? next.start - a.end : 0;
    if (diff > 0 && diff <= STRETCH_THRESHOLD) a.end = next.start;
  }

  doc.lines = result.map((r) => {
    const line = r.line.clone();
    line.start = r.start;
    line.end = r.end;
    if (keepFormatting) {
      for (const s of line.sections) s.startOffset = 0;
      trimLine(line);
      return line;
    }
    line.sections = [line.sections[0]];
    line.sections[0].text = r.text.replace(/\n/g, '\r\n');
    return line;
  });
  return doc;
}

/**
 * Texto para comparar: sem espaços de largura zero, com espaços (e quebras) colapsados.
 * keepBreaks: mantém as quebras de linha (cada linha com os espaços colapsados), para .srt/.sbv.
 */
function normalizeText(text, keepBreaks = false) {
  text = text.replace(/​/g, '');
  if (!keepBreaks) return text.replace(/\s+/g, ' ').trim();
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** Inverso de getPixelCoord do leitor de .ytt: pixel -> % do YouTube (0 a 100, inteiro). */
function toYouTubeCoord(pixel, max) {
  const percentage = ((pixel / max) * 100 - 2) / 0.96;
  return Math.round(Math.min(Math.max(percentage, 0), 100));
}

/** Tira os espaços do começo e do fim do texto (os quadros costumam ter espaços de preenchimento). */
function trimLine(line) {
  const sections = line.sections.filter((s) => s.text.length > 0);
  if (sections.length === 0) return;
  sections[0].text = sections[0].text.trimStart();
  const last = sections[sections.length - 1];
  last.text = last.text.trimEnd();
}

function opacity(line) {
  return Math.max(0, ...line.sections.map((s) => s.foreColor?.a ?? 0));
}

/** Ordena pelo início mantendo a ordem original nos empates (como o sort estável do navegador). */
function sortByStart(list) {
  list.sort((a, b) => a.start - b.start);
}
