// Calculadora de taxa da área de debug: tamanho do .ytt e do json3, json3 compactado por segundo de vídeo comparado
// com o limite do navegador (README do YTSubConverter, "Limitations"), e os trechos que mais pesam (src/rate.js).

import { t, getLanguage } from './i18n.js';
import { BROWSER_LIMIT_BITS_PER_SECOND, TV_ESTIMATE_BITS_PER_SECOND, TV_TESTED_OK_BITS_PER_SECOND, gzipSize, measureSubtitleRate, rateVerdict } from '../src/rate.js';

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
}

function formatTime(ms, withMs = true) {
  ms = Math.max(0, Math.round(ms));
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const base = `${m}:${String(s).padStart(2, '0')}`;
  return withMs ? `${base}.${String(ms % 1000).padStart(3, '0')}` : base;
}

/** "3:25", "1:02:03", "205", "205.5" ou "3:25,5" -> ms; null se não der para ler. */
export function parseDuration(text) {
  const s = String(text ?? '').trim().replace(',', '.');
  if (!s) return null;
  if (!/^\d+(\.\d+)?$|^\d+(:\d{1,2}){1,2}(\.\d+)?$/.test(s)) return null;
  const seconds = s.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
  return seconds > 0 ? Math.round(seconds * 1000) : null;
}

export class RatePanel {
  /**
   * @param {HTMLElement} root elemento .debug-rate (com .rate-body e .rate-duration-input)
   * @param {import('./preview.js').YttPreview} preview
   */
  constructor(root, preview) {
    this.root = root;
    this.preview = preview;
    this.body = root.querySelector('.rate-body');
    this.input = root.querySelector('.rate-duration-input');
    /** Fonte já medida e o resultado (o .ytt só é medido de novo quando muda). */
    this.measured = null;
    this.pending = null;
    this.input.addEventListener('input', () => this.render());
  }

  /** Mede o arquivo do preview (se mudou) e redesenha. */
  update() {
    const source = this.preview.source;
    if (!source) {
      this.measured = null;
      this.body.replaceChildren(el('p', 'hint', t('rateNoSource')));
      return;
    }
    if (this.measured?.source === source) {
      this.render();
      this.measureBaseline();
      return;
    }
    if (this.pending === source) return;
    this.pending = source;
    this.body.replaceChildren(el('p', 'hint', t('rateComputing')));
    // Arquivos grandes levam meio segundo: deixa a página desenhar o "Calculando…" antes.
    setTimeout(async () => {
      if (this.preview.source !== source) return;
      try {
        const stats = measureSubtitleRate(source);
        const compressed = await gzipSize(stats.json3Text);
        stats.json3Text = null;
        if (this.preview.source !== source) return;
        this.measured = { source, stats, compressed, error: null, baseline: null, baselineFor: null };
      } catch (err) {
        console.error(err);
        this.measured = { source, stats: null, compressed: 0, error: err };
      } finally {
        if (this.pending === source) this.pending = null;
      }
      this.render();
      this.measureBaseline();
    }, 30);
  }

  /**
   * Opções experimentais de taxa ligadas: mede também o .ytt sem elas (preview.baseline gera), para o antes/depois.
   * Feito depois da medição principal, porque converter de novo um arquivo grande leva um tempo.
   */
  async measureBaseline() {
    const m = this.measured;
    const make = this.preview.baseline;
    if (!m || m.error || !make || m.baselineFor === make) return;
    m.baselineFor = make;
    m.baseline = { pending: true };
    this.render();
    try {
      await new Promise((r) => setTimeout(r, 30));
      const text = await make();
      const stats = measureSubtitleRate(text);
      const compressed = await gzipSize(stats.json3Text);
      m.baseline = { compressed, lastEnd: stats.lastEnd };
    } catch (err) {
      console.error(err);
      m.baseline = null;
    }
    if (this.measured === m) this.render();
  }

  /** Duração usada na conta e de onde ela veio. */
  duration() {
    const typed = parseDuration(this.input.value);
    this.input.classList.toggle('invalid', this.input.value.trim() !== '' && typed == null);
    if (typed) return { ms: typed, from: 'rateSrcTyped' };
    const video = this.preview.hasVideo ? this.preview.video.duration : NaN;
    if (Number.isFinite(video) && video > 0) return { ms: video * 1000, from: 'rateSrcVideo' };
    return { ms: this.measured.stats.lastEnd, from: 'rateSrcSubs' };
  }

  render() {
    if (!this.measured) return;
    const { stats, compressed, error } = this.measured;
    if (error) {
      this.body.replaceChildren(el('p', 'err', t('rateError', { message: error.message })));
      return;
    }
    const lang = getLanguage();
    const num = (n, digits = 0) => n.toLocaleString(lang, { maximumFractionDigits: digits, minimumFractionDigits: digits });
    const size = (bytes) => (bytes >= 1024 * 1024 ? `${num(bytes / 1024 / 1024, 2)} MB` : bytes >= 1024 ? `${num(bytes / 1024, 1)} KB` : `${num(bytes)} B`);
    const ratio = stats.json3Bytes ? compressed / stats.json3Bytes : 0;
    const { ms, from } = this.duration();
    const v = rateVerdict(compressed, ms);
    const c = stats.counts;

    const out = [];
    out.push(el('p', null, t('rateSizes', { ytt: size(stats.sourceBytes), json3: size(stats.json3Bytes), gz: size(compressed) })));
    out.push(el('p', null, t('rateCounts', { p: num(c.events), s: num(c.segments), pen: num(c.pens), ws: num(c.windowStyles), wp: num(c.windowPositions) })));
    out.push(el('p', null, t('rateDurationUsed', { time: formatTime(ms), source: { key: from } })));

    const verdict = el('p', `rate-verdict rate-${v.status}`);
    verdict.append(el('strong', null, t('rateBrowser', {
      bps: num(v.bitsPerSecond), limit: num(BROWSER_LIMIT_BITS_PER_SECOND), pct: num(v.ratio * 100),
    })), ' ', t(v.status === 'over' ? 'rateOver' : v.status === 'near' ? 'rateNear' : 'rateOk'));
    out.push(verdict);
    // TV: estimativa, não documentada
    const tv = rateVerdict(compressed, ms, TV_ESTIMATE_BITS_PER_SECOND);
    // Até o valor que já funcionou: ok; dali até o limite estimado: não testado
    const tvStatus = tv.status === 'over' ? 'over' : tv.bitsPerSecond <= TV_TESTED_OK_BITS_PER_SECOND ? 'ok' : 'near';
    const tvLine = el('p', `rate-verdict rate-${tvStatus}`);
    tvLine.append(el('strong', null, t('rateTv', {
      bps: num(tv.bitsPerSecond), limit: num(TV_ESTIMATE_BITS_PER_SECOND), pct: num(tv.ratio * 100),
    })), ' ', t(tvStatus === 'over' ? 'rateTvOver' : tvStatus === 'near' ? 'rateTvUntested' : 'rateTvOk', { ok: num(TV_TESTED_OK_BITS_PER_SECOND) }));
    out.push(tvLine);
    out.push(el('p', null, t('rateFits', { min: formatTime(v.minDurationMs), max: size(v.maxCompressedBytes) })));
    const base = this.preview.baseline && this.measured.baselineFor === this.preview.baseline ? this.measured.baseline : null;
    if (base?.pending) out.push(el('p', 'hint', t('rateBaselineComputing')));
    else if (base) {
      // Mesma duração para os dois: o antes/depois compara só o tamanho
      const before = rateVerdict(base.compressed, ms);
      const line = el('p', 'rate-baseline');
      const fps = this.preview.fpsInfo?.fps;
      line.append(el('strong', null, t(fps ? 'rateBaselineFps' : 'rateBaseline', {
        gz: size(base.compressed), bps: num(before.bitsPerSecond), pct: num(before.ratio * 100),
        gzNow: size(compressed), bpsNow: num(v.bitsPerSecond), pctNow: num(v.ratio * 100),
        saved: num(base.compressed > 0 ? (1 - compressed / base.compressed) * 100 : 0),
        more: num(base.compressed > 0 ? (compressed / base.compressed - 1) * 100 : 0),
        fps: num(fps ?? 0),
      })));
      out.push(line);
    }
    const fpsLine = this.fpsLine(num, v.bitsPerSecond);
    if (fpsLine) out.push(fpsLine);

    const seconds = ms / 1000;
    const activity = el('p');
    activity.append(t('rateActivity', {
      avg: num(seconds > 0 ? c.events / seconds : 0, 1), peak: num(stats.peak.events), peakBytes: size(stats.peak.bytes),
      sim: num(stats.simultaneous.count),
    }), ' ');
    activity.append(this.seekButton(stats.peak.start, t('rateAt', { time: formatTime(stats.peak.start, false) })), ' · ',
      t('rateSimultaneous', { sim: num(stats.simultaneous.count) }), ' ',
      this.seekButton(stats.simultaneous.time, t('rateAt', { time: formatTime(stats.simultaneous.time) })));
    out.push(activity);

    if (stats.heaviest.length) {
      out.push(el('p', 'rate-heavy-title', t('rateHeavy', { s: num(stats.windowMs / 1000) })));
      const list = el('ol', 'rate-heavy');
      const top = stats.heaviest[0].bytes;
      for (const w of stats.heaviest) {
        const li = el('li');
        const bar = el('span', 'rate-bar');
        bar.style.setProperty('--w', `${Math.max(4, (w.bytes / top) * 100)}%`);
        // Estimativa: os bytes do trecho no json3 vezes a compressão média do arquivo.
        const bps = (w.bytes * ratio * 8) / (stats.windowMs / 1000);
        li.append(this.seekButton(w.start, `${formatTime(w.start, false)}–${formatTime(w.end, false)}`), ' ',
          t('rateHeavyItem', { events: num(w.events), bytes: size(w.bytes), bps: num(bps) }), bar);
        list.append(li);
      }
      out.push(list);
    }
    this.body.replaceChildren(...out);
  }

  /** Mais fluidez: o fps usado (e, no automático, os testados), a recuperação das tags e o aviso da TV. */
  fpsLine(num, bitsPerSecond) {
    const info = this.preview.fpsInfo;
    if (!info) return null;
    const parts = [];
    if (info.auto) {
      const tries = info.tries.map((x) => t(x.fits ? 'rateFpsTry' : 'rateFpsTryOver', { fps: num(x.fps ?? 15), bps: num(x.bitsPerSecond) })).join(', ');
      parts.push(t(info.fps ? 'rateFpsAuto' : 'rateFpsAutoNone', {
        fps: num(info.fps ?? 15), target: num(info.target * 100), targetBps: num(info.targetBitsPerSecond), tries,
      }));
    } else parts.push(t('rateFpsFixed', { fps: num(info.fps) }));
    if (info.recovered && info.fps) parts.push(t('rateFpsRecovered'));
    if (info.fps && bitsPerSecond > TV_ESTIMATE_BITS_PER_SECOND) parts.push(t('rateFpsTv'));
    return el('p', 'rate-fps', parts.join(' '));
  }

  seekButton(ms, label) {
    const b = el('button', 'rate-seek', label);
    b.type = 'button';
    b.addEventListener('click', () => this.preview.setTime(ms));
    return b;
  }

  /** Texto para o "Copiar tabela". */
  get text() {
    return [...this.body.children].map((e) => e.innerText.replace(/\s*\n\s*/g, ' | ').trim()).filter(Boolean).join('\n');
  }
}
