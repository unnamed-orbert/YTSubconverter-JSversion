// Opções experimentais para baixar a "taxa" do .ytt (json3 compactado por segundo de vídeo, ver src/rate.js).
//
// Não existem no YTSubConverter original. O que mais pesa numa legenda com efeitos:
// - Multicamada simultânea: o mesmo texto repetido no mesmo instante, um <p> por camada. O .ytt só tem um tipo de
//   sombra por pen, então cada tipo de sombra vira uma cópia inteira da linha (4 tipos = 4 cópias de cada quadro);
//   o \ytchroma e as linhas duplicadas também empilham cópias quase no mesmo lugar. limitSimultaneousLayers deixa
//   no máximo N cópias (perde as outras camadas, como a correção de duplicação massiva).
// - Onda de \alpha: o texto aparece (ou some) letra a letra / palavra a palavra com opacidade intermediária, um <p>
//   por quadro. removeAlphaWaves troca cada quadro de transição pelo estado estável mais próximo (corte seco no
//   meio do fade) e junta os quadros que ficam iguais.

import { ShadowType } from '../enums.js';
import { changeAlpha } from '../util/color.js';

/** Um estado que dura pelo menos isso (ms) não é transição: é o que a transição atravessa. */
const STABLE_MS = 250;
/** Folga (ms) entre o fim de um quadro e o começo do próximo para serem o mesmo texto continuando. */
const CHAIN_GAP_MS = 2;
/** Cópias simultâneas do mesmo texto até esta distância (em % da tela, no .ytt) são camadas da mesma fala. */
const LAYER_DISTANCE = 5;

/** Ordem de preferência de uma cópia/sombra para ficar quando sobra só parte delas: o contorno ajuda mais a ler. */
const SHADOW_PREFERENCE = [ShadowType.Glow, ShadowType.SoftShadow, ShadowType.HardShadow, ShadowType.Bevel];

/** Os tipos de sombra de uma seção que ficam com no máximo `max` camadas. */
export function preferredShadowTypes(types, max) {
  return SHADOW_PREFERENCE.filter((t) => types.includes(t)).slice(0, max);
}

/**
 * Deixa no máximo `maxLayers` linhas para cada grupo de cópias simultâneas (mesmo início, fim, texto e alinhamento).
 * - Cópias no mesmo lugar (as que o .ytt cria, uma por tipo de sombra) viram uma linha só: cada letra fica com a cor
 *   da cópia mais opaca e com as sombras de todas. Depois expandLineForMultiShadows só recria `maxLayers` cópias
 *   (contorno primeiro, ver preferredShadowTypes).
 * - Cópias perto umas das outras (até LAYER_DISTANCE% da tela: \ytchroma, linhas repetidas): ficam as mais opacas.
 * @param {import('../model.js').Line[]} lines
 * @param {{maxLayers: number, windowPosition: (line) => {anchorPoint: string, x: number, y: number}, alignmentKey: (line) => string}} opts
 * @returns {import('../model.js').Line[]}
 */
export function limitSimultaneousLayers(lines, { maxLayers, windowPosition, alignmentKey }) {
  const groups = new Map();
  lines.forEach((line, index) => {
    const key = `${line.start}|${line.end}|${alignmentKey(line)}|${line.text}`;
    let list = groups.get(key);
    if (!list) groups.set(key, (list = []));
    list.push({ line, index, pos: windowPosition(line) });
  });

  const removed = new Set();
  const replaced = new Map();
  for (const list of groups.values()) {
    if (list.length <= maxLayers) continue;
    // Mesmo lugar: junta
    const samePlace = new Map();
    for (const item of list) {
      const k = `${item.pos.anchorPoint}|${item.pos.x}|${item.pos.y}`;
      const same = samePlace.get(k);
      if (same) same.push(item);
      else samePlace.set(k, [item]);
    }
    const items = [];
    for (const same of samePlace.values()) {
      if (same.length > 1) {
        const merged = mergeCopies(same.map((i) => i.line));
        replaced.set(same[0].line, merged);
        for (const i of same.slice(1)) removed.add(i.line);
        items.push({ ...same[0], line: merged, original: same[0].line });
      } else {
        items.push({ ...same[0], original: same[0].line });
      }
    }
    if (items.length <= maxLayers) continue;
    // Perto: agrupa por proximidade (a primeira cópia de cada grupo é a referência) e fica com as mais opacas
    const clusters = [];
    for (const item of items) {
      const c = clusters.find((cl) => {
        const ref = cl[0].pos;
        return ref.anchorPoint === item.pos.anchorPoint && Math.abs(ref.x - item.pos.x) <= LAYER_DISTANCE && Math.abs(ref.y - item.pos.y) <= LAYER_DISTANCE;
      });
      if (c) c.push(item);
      else clusters.push([item]);
    }
    for (const cluster of clusters) {
      if (cluster.length <= maxLayers) continue;
      const ranked = [...cluster].sort((x, y) => opacity(y.line) - opacity(x.line) || layerRank(x.line) - layerRank(y.line) || x.index - y.index);
      for (const item of ranked.slice(maxLayers)) removed.add(item.original);
    }
  }
  if (!removed.size && !replaced.size) return lines;
  const out = [];
  for (const line of lines) {
    if (removed.has(line)) continue;
    out.push(replaced.get(line) ?? line);
  }
  return out;
}

/** Uma linha com o mesmo texto das cópias: letra a letra, a cor da cópia mais opaca e as sombras de todas. */
function mergeCopies(copies) {
  const perCopy = copies.map((line) => {
    const chars = [];
    for (const s of line.sections) for (const ch of s.text) chars.push({ ch, s });
    return chars;
  });
  const n = perCopy[0].length;
  if (perCopy.some((c) => c.length !== n)) return copies[0];
  const line = copies[0].clone();
  line.sections = [];
  let cur = null;
  for (let c = 0; c < n; c++) {
    let best = perCopy[0][c].s;
    for (const chars of perCopy) if (chars[c].s.foreColor.a > best.foreColor.a) best = chars[c].s;
    const shadows = new Map();
    for (const chars of perCopy) for (const [t, color] of chars[c].s.shadowColors) if (!shadows.has(t)) shadows.set(t, color);
    const key = perCopy.map((chars) => chars[c].s);
    if (cur && cur.best === best && sameSources(cur.key, key)) {
      cur.section.text += perCopy[0][c].ch;
      continue;
    }
    const section = line.createSection(best);
    section.text = perCopy[0][c].ch;
    section.shadowColors = shadows;
    cur = { best, key, section };
    line.sections.push(section);
  }
  return line;
}

function sameSources(a, b) {
  return a.length === b.length && a.every((s, i) => s === b[i]);
}

function layerRank(line) {
  let best = SHADOW_PREFERENCE.length;
  for (const s of line.sections) for (const t of s.shadowColors.keys()) best = Math.min(best, SHADOW_PREFERENCE.indexOf(t));
  return best;
}

function opacity(line) {
  return line.sections.reduce((n, s) => n + s.foreColor.a * [...s.text].length, 0);
}

/**
 * Tira a onda de \alpha: em cada sequência de quadros do mesmo texto no mesmo lugar (um quadro termina quando o
 * próximo começa), cada letra que passa por opacidades intermediárias (estado que dura menos de STABLE_MS, abaixo da
 * opacidade máxima da letra e diferente da opacidade dos estados estáveis em volta) fica com o estado estável de
 * opacidade mais próxima: o fade vira um corte seco no meio dele.
 * Antes do primeiro quadro e depois do último a letra conta como invisível. Os quadros que ficam iguais viram um só.
 * @param {import('../model.js').Line[]} lines em ordem de início
 * @param {{positionKey: (line) => string, alignmentKey: (line) => string, sectionKey: (section) => string}} opts
 * @returns {import('../model.js').Line[]}
 */
export function removeAlphaWaves(lines, opts) {
  return rewriteChains(lines, opts, snapAlphaWave);
}

/**
 * Tira a animação de tamanho (\\fs, \\fscx/\\fscy viram "sz" no .ytt): em cada sequência de quadros do mesmo texto no
 * mesmo lugar, cada letra fica com o tamanho que ela tem por mais tempo (o tamanho "de repouso"; num crescimento
 * contínuo, o do fim). Os quadros que ficam iguais viram um só. Cor, opacidade e posição não mudam.
 * @param {import('../model.js').Line[]} lines em ordem de início
 * @param {{positionKey: (line) => string, alignmentKey: (line) => string, sectionKey: (section) => string, scaleKey?: (scale: number) => string}} opts
 */
export function removeFontSizeAnimation(lines, opts) {
  return rewriteChains(lines, opts, snapFontSize);
}

function rewriteChains(lines, { positionKey, alignmentKey, sectionKey, scaleKey = String }, snap) {
  const chains = buildChains(lines, (l) => `${positionKey(l)}|${alignmentKey(l)}|${l.layer ?? 0}|${l.text}`);
  const replaced = new Map();
  for (const chain of chains) {
    if (chain.length < 2) continue;
    const result = flattenChain(chain, sectionKey, scaleKey, snap);
    if (result) replaced.set(chain[0], result);
  }
  if (!replaced.size) return lines;

  const inChain = new Set();
  for (const chain of chains) if (chain.length >= 2 && replaced.has(chain[0])) for (const l of chain) inChain.add(l);
  const out = [];
  for (const line of lines) {
    if (replaced.has(line)) out.push(...replaced.get(line));
    else if (!inChain.has(line)) out.push(line);
  }
  // Os quadros juntados começam na hora do primeiro: a ordem por início continua valendo (sort estável).
  return out.sort((a, b) => a.start - b.start);
}

/**
 * Liga cada linha à linha anterior de mesma chave que termina quando ela começa. Com várias cópias (uma por tipo
 * de sombra) a preferência é a cópia com os mesmos tipos de sombra.
 */
function buildChains(lines, keyOf) {
  const open = new Map(); // chave -> cadeias abertas
  const chains = [];
  for (const line of lines) {
    const key = keyOf(line);
    let list = open.get(key);
    if (!list) open.set(key, (list = []));
    const shadows = shadowSignature(line);
    let best = null;
    for (const chain of list) {
      const tail = chain[chain.length - 1];
      if (tail.start >= line.start || Math.abs(tail.end - line.start) > CHAIN_GAP_MS) continue;
      if (!best || (shadowSignature(tail) === shadows && shadowSignature(best[best.length - 1]) !== shadows)) best = chain;
    }
    if (best) {
      best.push(line);
    } else {
      const chain = [line];
      chains.push(chain);
      list.push(chain);
    }
    // Cadeias que já ficaram para trás não recebem mais ninguém
    if (list.length > 8) open.set(key, list.filter((c) => c[c.length - 1].end >= line.start - CHAIN_GAP_MS));
  }
  return chains;
}

function shadowSignature(line) {
  return line.sections.map((s) => [...s.shadowColors.keys()].sort().join('+')).join(',');
}

/** Devolve as linhas que substituem a cadeia, ou null se nada muda. */
function flattenChain(chain, sectionKey, scaleKey, snap) {
  // Estado de cada letra em cada quadro: a seção dela
  const frames = chain.map((line) => {
    const chars = [];
    for (const s of line.sections) for (const ch of s.text) chars.push(s);
    return chars;
  });
  const n = frames[0].length;
  if (frames.some((f) => f.length !== n)) return null;
  const result = frames.map((f) => f.slice());
  if (!snap({ chain, frames, result, n, sectionKey, scaleKey })) return null;
  return rebuildChain(chain, result, sectionKey);
}

/** Onda de \\alpha: troca os estados de transição pelo estado estável de opacidade mais próxima. */
function snapAlphaWave({ chain, frames, result, n, sectionKey }) {
  const keys = frames.map((f) => f.map((s) => sectionKey(s)));
  let changed = false;
  const invisible = new Map();
  const hidden = (section) => {
    let h = invisible.get(section);
    if (!h) {
      h = section.clone();
      h.foreColor = changeAlpha(section.foreColor, 0);
      h.backColor = changeAlpha(section.backColor, 0);
      h.shadowColors.clear();
      invisible.set(section, h);
    }
    return h;
  };

  for (let c = 0; c < n; c++) {
    // Sequências do mesmo estado
    const runs = [];
    for (let i = 0; i < chain.length; i++) {
      const last = runs[runs.length - 1];
      if (last && keys[last.from][c] === keys[i][c]) last.to = i;
      else runs.push({ from: i, to: i });
    }
    // Âncoras: estados estáveis e os de opacidade máxima da letra (uma letra que só pisca na opacidade cheia não
    // tem estado estável, mas não está em transição)
    const maxAlpha = Math.max(...runs.map((r) => frames[r.from][c].foreColor.a));
    for (const r of runs) {
      r.alpha = frames[r.from][c].foreColor.a;
      r.anchor = r.alpha === maxAlpha || chain[r.to].end - chain[r.from].start >= STABLE_MS;
    }
    for (let k = 0; k < runs.length; k++) {
      const r = runs[k];
      if (r.anchor) continue;
      let prev = null;
      for (let p = k - 1; p >= 0; p--) if (runs[p].anchor) { prev = runs[p]; break; }
      let next = null;
      for (let q = k + 1; q < runs.length; q++) if (runs[q].anchor) { next = runs[q]; break; }
      // Antes do primeiro quadro e depois do último a letra não existe (opacidade 0)
      const prevAlpha = prev ? prev.alpha : 0;
      const nextAlpha = next ? next.alpha : 0;
      // Mesma opacidade de um dos lados: muda só a cor (karaokê, \t de cor), não é onda de alpha
      if (r.alpha === prevAlpha || r.alpha === nextAlpha) continue;
      const usePrev = Math.abs(r.alpha - prevAlpha) <= Math.abs(r.alpha - nextAlpha);
      const target = usePrev ? prev : next;
      const state = target ? frames[target.from][c] : hidden(frames[r.from][c]);
      for (let i = r.from; i <= r.to; i++) result[i][c] = state;
      changed = true;
    }
  }
  return changed;
}

/** Animação de \\fs: cada letra fica com o tamanho que dura mais na cadeia. */
function snapFontSize({ chain, frames, result, n, scaleKey }) {
  let changed = false;
  const resized = new Map(); // seção -> (tamanho -> cópia)
  const withScale = (section, scale) => {
    let m = resized.get(section);
    if (!m) resized.set(section, (m = new Map()));
    let s = m.get(scale);
    if (!s) {
      s = section.clone();
      s.scale = scale;
      m.set(scale, s);
    }
    return s;
  };
  for (let c = 0; c < n; c++) {
    const time = new Map(); // tamanho (normalizado) -> {ms, scale}
    for (let i = 0; i < chain.length; i++) {
      const scale = frames[i][c].scale;
      const k = scaleKey(scale);
      const t = time.get(k) ?? { ms: 0, scale, last: i };
      t.ms += chain[i].end - chain[i].start;
      t.last = i;
      time.set(k, t);
    }
    if (time.size < 2) continue;
    // Mais tempo; empate: o que aparece por último (num crescimento contínuo, o tamanho final)
    let best = null;
    for (const t of time.values()) if (!best || t.ms > best.ms || (t.ms === best.ms && t.last > best.last)) best = t;
    const target = scaleKey(best.scale);
    for (let i = 0; i < chain.length; i++) {
      const state = result[i][c];
      if (scaleKey(state.scale) === target) continue;
      result[i][c] = withScale(state, best.scale);
      changed = true;
    }
  }
  return changed;
}

/** Junta os quadros iguais e remonta as seções. */
function rebuildChain(chain, result, sectionKey) {
  const out = [];
  let prevKey = null;
  for (let i = 0; i < chain.length; i++) {
    const key = result[i].map((s) => sectionKey(s)).join('\u0000');
    const last = out[out.length - 1];
    if (last && key === prevKey && last.end >= chain[i].start - CHAIN_GAP_MS) {
      last.end = chain[i].end;
      continue;
    }
    prevKey = key;
    const line = chain[i].clone();
    line.sections = [];
    const texts = [];
    for (const s of chain[i].sections) for (const ch of s.text) texts.push(ch);
    let cur = null;
    result[i].forEach((state, c) => {
      if (cur && cur.state === state) {
        cur.section.text += texts[c];
        return;
      }
      const section = line.createSection(state);
      section.text = texts[c];
      cur = { state, section };
      line.sections.push(section);
    });
    out.push(line);
  }
  // Quadros que ficaram totalmente invisíveis não desenham nada
  return out.filter((l) => l.sections.some((s) => s.foreColor.a > 0 || s.backColor.a > 0));
}

/**
 * Tira a animação rápida de cor (cor que troca a cada quadro: arco-íris, cores do \ytchroma, \t de cor curto,
 * varredura do \kf): em cada sequência de quadros do mesmo texto no mesmo lugar, cada estado de letra que dura menos
 * de STABLE_MS vira o estado estável anterior (ou o seguinte, no começo). Uma letra que nunca para de trocar fica com
 * o estado que dura mais. O karaokê continua trocando na mesma hora, só sem os quadros do meio.
 */
export function removeColorAnimation(lines, opts) {
  return rewriteChains(lines, opts, snapColorFlicker);
}

/**
 * Sem \\ytchroma: tira as cópias coloridas do efeito, reconhecidas pelo jeito que o conversor as escreve: sem sombra,
 * semitransparentes (abaixo de 50%) e numa cor primária (vermelho, verde ou azul puros). Se a fala só existe como
 * essas cópias (um "(Hey!)" que é todo chroma), ela some junto.
 */
export function removeChromaCopies(lines) {
  const isChroma = (line) => {
    const visible = line.sections.filter((s) => s.text.replace(/[\s\u200b\u2060]/g, '') !== '');
    return visible.length > 0 && visible.every((s) => {
      const c = s.foreColor;
      if (s.shadowColors.size > 0 || c.a === 0 || c.a >= 128) return false;
      const channels = [c.r, c.g, c.b].sort((a, b) => b - a);
      return channels[0] >= 200 && channels[1] <= 60;
    });
  };
  const out = lines.filter((l) => !isChroma(l));
  return out.length === lines.length ? lines : out;
}

/**
 * Legenda estática: em cada sequência de quadros do mesmo texto no mesmo lugar, cada letra fica com o último estado
 * em que aparece (o fim do karaokê, da revelação palavra por palavra, de qualquer animação de cor/tamanho), e a fala
 * vira um quadro só, do começo ao fim. É o corte mais forte: sobra só a legenda "parada".
 */
export function makeStatic(lines, opts) {
  return rewriteChains(lines, opts, snapToFinalState);
}

function snapToFinalState({ chain, frames, result, n }) {
  let changed = false;
  for (let c = 0; c < n; c++) {
    let target = frames[chain.length - 1][c];
    for (let i = chain.length - 1; i >= 0; i--) {
      if (frames[i][c].foreColor.a > 0) { target = frames[i][c]; break; }
    }
    for (let i = 0; i < chain.length; i++) {
      if (result[i][c] === target) continue;
      result[i][c] = target;
      changed = true;
    }
  }
  return changed;
}

function snapColorFlicker({ chain, frames, result, n, sectionKey }) {
  const keys = frames.map((f) => f.map((s) => sectionKey(s)));
  let changed = false;
  for (let c = 0; c < n; c++) {
    const runs = [];
    for (let i = 0; i < chain.length; i++) {
      const last = runs[runs.length - 1];
      if (last && keys[last.from][c] === keys[i][c]) last.to = i;
      else runs.push({ from: i, to: i });
    }
    if (runs.length < 2) continue;
    for (const r of runs) r.stable = chain[r.to].end - chain[r.from].start >= STABLE_MS;
    let fallback = null;
    if (!runs.some((r) => r.stable)) {
      const total = new Map();
      for (const r of runs) {
        const k = keys[r.from][c];
        total.set(k, (total.get(k) ?? 0) + chain[r.to].end - chain[r.from].start);
      }
      let bestKey = null;
      for (const [k, ms] of total) if (bestKey == null || ms > total.get(bestKey)) bestKey = k;
      fallback = runs.find((r) => keys[r.from][c] === bestKey);
    }
    for (let k = 0; k < runs.length; k++) {
      const r = runs[k];
      if (r.stable) continue;
      let target = fallback;
      if (!target) {
        for (let p = k - 1; p >= 0 && !target; p--) if (runs[p].stable) target = runs[p];
        for (let q = k + 1; q < runs.length && !target; q++) if (runs[q].stable) target = runs[q];
      }
      if (!target || target === r) continue;
      const state = frames[target.from][c];
      for (let i = r.from; i <= r.to; i++) result[i][c] = state;
      changed = true;
    }
  }
  return changed;
}

/**
 * Tira o tremor (\shake e parecidos): o mesmo texto em quadros seguidos, com a posição indo e voltando (pelo menos
 * duas trocas de direção) dentro de LAYER_DISTANCE% da tela, fica parado na posição mediana. Um \move (que vai
 * sempre para o mesmo lado) não muda. Depois os quadros que ficam iguais viram um só.
 * @param {{videoDimensions: {width: number, height: number}}} opts mais as de removeAlphaWaves
 */
export function removeShake(lines, opts) {
  const { width, height } = opts.videoDimensions;
  const maxDx = (width * LAYER_DISTANCE) / 100;
  const maxDy = (height * LAYER_DISTANCE) / 100;
  const chains = buildMotionChains(lines, opts.alignmentKey, maxDx, maxDy);

  let changed = false;
  for (const chain of chains) {
    if (chain.length < 3 || chain.some((l) => !l.position)) continue;
    const xs = chain.map((l) => l.position.x);
    const ys = chain.map((l) => l.position.y);
    if (Math.max(...xs) - Math.min(...xs) > maxDx || Math.max(...ys) - Math.min(...ys) > maxDy) continue;
    if (reversals(xs) + reversals(ys) < 2) continue;
    const position = { x: median(xs), y: median(ys) };
    for (const l of chain) l.position = position;
    changed = true;
  }
  if (!changed) return lines;
  // Junta os quadros que ficaram iguais
  return rewriteChains(lines, opts, () => true);
}

/** Só quadros mais curtos que isso (ms) são juntados: um estado que fica na tela não é quadro de animação. */
const FRAME_MAX_MS = 150;

/**
 * Menos quadros nas animações: o mesmo texto em quadros seguidos curtos (cor, tamanho, \\move, tremor) fica com cerca
 * de `percent`% dos quadros, espalhados por igual; cada quadro que sai é coberto pelo anterior (a animação fica mais
 * "travada", mas no mesmo ritmo). O primeiro quadro de cada sequência e as linhas paradas não mudam.
 * @param {{percent: number, alignmentKey: (line) => string, videoDimensions: {width: number, height: number}}} opts
 */
export function thinAnimationFrames(lines, { percent, alignmentKey, videoDimensions }) {
  const ratio = Math.min(Math.max(Number(percent) || 100, 1), 100) / 100;
  if (ratio >= 1) return lines;
  const chains = buildMotionChains(lines, alignmentKey, (videoDimensions.width * LAYER_DISTANCE) / 100, (videoDimensions.height * LAYER_DISTANCE) / 100);
  const drop = new Set();
  for (const chain of chains) {
    let kept = chain[0];
    let credit = 0.5;
    for (let i = 1; i < chain.length; i++) {
      const frame = chain[i];
      if (frame.end - frame.start >= FRAME_MAX_MS || kept.end - kept.start >= FRAME_MAX_MS) {
        kept = frame;
        credit = 0.5;
        continue;
      }
      credit += ratio;
      if (credit >= 1 - 1e-9) {
        credit -= 1;
        kept = frame;
      } else {
        drop.add(frame);
        kept.end = frame.end;
      }
    }
  }
  return drop.size ? lines.filter((l) => !drop.has(l)) : lines;
}

/** Liga cada linha ao quadro anterior do mesmo texto que termina quando ela começa, o mais perto (pode ter andado). */
function buildMotionChains(lines, alignmentKey, maxDx, maxDy) {
  const open = new Map();
  const chains = [];
  const ORIGIN = { x: 0, y: 0 };
  const pos = (l) => l.position ?? ORIGIN; // sem posição: o lugar padrão da âncora (está na chave)
  for (const line of lines) {
    const key = `${alignmentKey(line)}|${line.anchorPoint}|${line.layer ?? 0}|${line.text}`;
    let list = open.get(key);
    if (!list) open.set(key, (list = []));
    let best = null;
    let bestDist = Infinity;
    for (const chain of list) {
      const tail = chain[chain.length - 1];
      if (tail.start >= line.start || Math.abs(tail.end - line.start) > CHAIN_GAP_MS) continue;
      const dx = Math.abs(pos(tail).x - pos(line).x);
      const dy = Math.abs(pos(tail).y - pos(line).y);
      if (dx > maxDx || dy > maxDy) continue;
      if (dx + dy < bestDist) { bestDist = dx + dy; best = chain; }
    }
    if (best) best.push(line);
    else { const chain = [line]; chains.push(chain); list.push(chain); }
    if (list.length > 8) open.set(key, list.filter((ch) => ch[ch.length - 1].end >= line.start - CHAIN_GAP_MS));
  }
  return chains;
}

function reversals(values) {
  let count = 0;
  let last = 0;
  for (let i = 1; i < values.length; i++) {
    const d = Math.sign(values[i] - values[i - 1]);
    if (d === 0) continue;
    if (last !== 0 && d !== last) count++;
    last = d;
  }
  return count;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}
