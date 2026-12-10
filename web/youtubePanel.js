// Painel "Legendas do seu canal no YouTube": login do Google direto no navegador (Google Identity Services, com o
// ID do cliente OAuth do projeto do próprio usuário), playlist ou link -> vídeo -> faixas de legenda, e daí baixar
// (abre no conversor) ou substituir/enviar. Antes de substituir ou apagar, a faixa atual vai para o histórico
// (captionHistory.js), porque o YouTube não guarda a versão anterior.
import { YouTubeApi, YouTubeApiError, parseYouTubeLink, SCOPE, DAILY_QUOTA, QUOTA_COST, quotaDay, captionFileName, guessCaptionExt, MAX_CAPTION_BYTES } from '../src/youtube/api.js';
import { BROWSER_LIMIT_BITS_PER_SECOND, gzipSize, measureSubtitleRate, rateVerdict } from '../src/rate.js';
import { addRecord, listRecords, deleteRecord, storageEstimate } from './captionHistory.js';
import { onLanguageChange, setText, t, getLanguage } from './i18n.js';
import { captionGrabberBookmarklet, captionGrabberSource } from '../src/youtube/bookmarklet.js';

const GIS_SRC = 'https://accounts.google.com/gsi/client';
const CLIENT_KEY = 'ytsubconverter.ytClientId';
const QUOTA_KEY = 'ytsubconverter.ytQuota';
const LIMIT_KEY = 'ytsubconverter.ytQuotaLimit';

/** Linhas da calculadora: operação, custo e quantas unidades cada clique gasta. */
const CALC_ROWS = [
  ['ytCalcRowVideos', QUOTA_COST.playlistItems],
  ['ytCalcRowList', QUOTA_COST.captionsList],
  ['ytCalcRowDownload', QUOTA_COST.captionsDownload],
  ['ytCalcRowInsert', QUOTA_COST.captionsInsert],
  ['ytCalcRowUpdate', QUOTA_COST.captionsUpdate],
  ['ytCalcRowUpdateBackup', QUOTA_COST.captionsUpdate + QUOTA_COST.captionsDownload],
  ['ytCalcRowDelete', QUOTA_COST.captionsDelete],
];

/** Idiomas mais comuns nas sugestões do campo de idioma (qualquer código BCP-47 vale). */
const LANGUAGE_SUGGESTIONS = ['pt-BR', 'pt-PT', 'pt', 'en', 'en-US', 'en-GB', 'es', 'es-419', 'fr', 'de', 'it', 'ja', 'ko', 'zh-Hans', 'zh-Hant', 'ru', 'ar', 'hi', 'id', 'tr', 'pl', 'nl', 'vi', 'th'];

function store(key, value) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // armazenamento bloqueado
  }
}
function load(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Cota usada hoje, somada por este navegador (a real fica no Google Cloud Console). */
function quotaUsed() {
  try {
    const q = JSON.parse(load(QUOTA_KEY) ?? 'null');
    return q?.day === quotaDay() ? q.used : 0;
  } catch {
    return 0;
  }
}
function addQuota(units) {
  store(QUOTA_KEY, JSON.stringify({ day: quotaDay(), used: quotaUsed() + units }));
}

let gisPromise = null;
function loadGis() {
  if (globalThis.google?.accounts?.oauth2) return Promise.resolve();
  gisPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = GIS_SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      gisPromise = null;
      reject(new Error('gis'));
    };
    document.head.append(s);
  });
  return gisPromise;
}

function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'i18n') setText(e, v[0], v[1]);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v != null && v !== false) e[k] = v;
  }
  e.append(...children.filter((c) => c != null));
  return e;
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}
function formatDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString(document.documentElement.lang || undefined, { dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return iso;
  }
}

/** Mensagem traduzida para um erro da API. */
function apiErrorText(err) {
  if (err instanceof YouTubeApiError) {
    if (err.reason === 'quotaExceeded' || err.reason === 'dailyLimitExceeded') return t('ytErrQuota');
    if (err.status === 401) return t('ytErrAuth');
    if (err.status === 403) return t('ytErrForbidden', { detail: err.message });
    if (err.status === 404) return t('ytErrNotFound');
    return t('ytErrApi', { status: err.status, detail: err.message });
  }
  if (err?.message === 'gis') return t('ytErrGis');
  if (err?.message === 'popup') return t('ytErrPopup');
  return String(err?.message ?? err);
}

/**
 * @param {HTMLElement} root
 * @param {{openFiles: (files: File[]) => Promise<void>, showVideo?: (videoId: string, title: string) => void, listOutputs: () => {name: string, url: string}[]}} app
 */
export function initYouTubePanel(root, app) {
  const $ = (sel) => root.querySelector(sel);
  const clientInput = $('.yt-client');
  const originEl = $('.yt-origin');
  const loginBtn = $('.yt-login');
  const logoutBtn = $('.yt-logout');
  const authStatus = $('.yt-auth-status');
  const linkInput = $('.yt-link');
  const loadBtn = $('.yt-load');
  const mineBtn = $('.yt-mine');
  const status = $('.yt-status');
  const videosList = $('.yt-videos');
  const moreBtn = $('.yt-more');
  const videoBox = $('.yt-video');
  const fallback = $('.yt-fallback');
  const fbStatus = $('.yt-fb-status');
  const fbVideo = $('.yt-fb-video');
  const fbFile = $('.yt-fb-file');
  const bookmarklet = $('.yt-bookmarklet');
  const calcLimit = $('.yt-calc-limit');
  const calcFill = $('.yt-calc-fill');
  const calcSummary = $('.yt-calc-summary');
  const calcBody = $('.yt-calc-table tbody');
  const quotaBadge = $('.yt-quota-badge');
  const historyList = $('.yt-history-list');
  const historyAll = $('.yt-history-all');
  const storageEl = $('.yt-storage');

  originEl.textContent = location.origin;
  clientInput.value = load(CLIENT_KEY) ?? '';
  clientInput.addEventListener('change', () => {
    const v = clientInput.value.trim();
    store(CLIENT_KEY, v || null);
    token = null;
    tokenClient = null;
    updateAuth();
  });

  /** @type {{access_token: string, expiresAt: number} | null} */
  let token = null;
  let tokenClient = null;
  let pendingToken = null;

  const api = new YouTubeApi({
    getToken: () => ensureToken(),
    onQuota: (units) => {
      addQuota(units);
      showQuota();
    },
  });

  calcLimit.value = Number(load(LIMIT_KEY)) > 0 ? load(LIMIT_KEY) : String(DAILY_QUOTA);
  calcLimit.addEventListener('change', () => {
    const v = Math.round(Number(calcLimit.value));
    if (!(v > 0)) calcLimit.value = String(DAILY_QUOTA);
    store(LIMIT_KEY, v > 0 && v !== DAILY_QUOTA ? String(v) : null);
    showQuota();
  });
  $('.yt-calc-reset').addEventListener('click', () => {
    store(QUOTA_KEY, null);
    showQuota();
  });

  /** Calculadora da cota: usado, restante e quantas vezes cada operação ainda cabe hoje. */
  function showQuota() {
    const lang = document.documentElement.lang || undefined;
    const fmt = (n) => n.toLocaleString(lang);
    const total = Math.max(1, Math.round(Number(calcLimit.value)) || DAILY_QUOTA);
    const used = quotaUsed();
    const left = Math.max(0, total - used);
    const pct = Math.min(100, (used / total) * 100);
    calcFill.style.width = `${pct}%`;
    calcFill.className = `yt-calc-fill ${pct >= 90 ? 'bad' : pct >= 60 ? 'warn' : 'ok'}`;
    setText(calcSummary, 'ytCalcSummary', { used: fmt(used), left: fmt(left), total: fmt(total), pct: pct.toFixed(0) });
    setText(quotaBadge, 'ytQuotaBadge', { left: fmt(left), total: fmt(total) });
    calcBody.replaceChildren(...CALC_ROWS.map(([key, cost]) => {
      const times = Math.floor(left / cost);
      const row = el('tr', { class: times === 0 ? 'none' : '' }, el('td', { i18n: [key] }), el('td', { textContent: fmt(cost) }),
        el('td', { textContent: key === 'ytCalcRowVideos' ? t('ytCalcVideos', { n: fmt(times * 50) }) : t('ytCalcTimes', { n: fmt(times) }) }));
      return row;
    }));
  }

  function setStatus(key, params, kind = '') {
    status.className = `yt-status ${kind}`;
    if (key) setText(status, key, params);
    else status.textContent = '';
  }
  function setError(err) {
    console.error(err);
    status.className = 'yt-status err';
    delete status.dataset.i18n;
    status.textContent = apiErrorText(err);
  }

  async function getTokenClient() {
    const clientId = clientInput.value.trim();
    if (!clientId) throw new Error(t('ytNeedClient'));
    await loadGis();
    tokenClient ??= google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (resp) => {
        const p = pendingToken;
        pendingToken = null;
        if (resp.error) p?.reject(new Error(resp.error_description || resp.error));
        else {
          token = { access_token: resp.access_token, expiresAt: Date.now() + (Number(resp.expires_in) || 3600) * 1000 - 60000 };
          p?.resolve(token.access_token);
          updateAuth();
        }
      },
      error_callback: (e) => {
        const p = pendingToken;
        pendingToken = null;
        p?.reject(new Error(e?.type === 'popup_failed_to_open' || e?.type === 'popup_closed' ? 'popup' : e?.message || e?.type || 'oauth'));
      },
    });
    return tokenClient;
  }

  /** Token válido; se venceu (1 hora), pede outro (sem perguntar de novo se a pessoa já autorizou). */
  async function ensureToken(interactive = false) {
    if (token && token.expiresAt > Date.now()) return token.access_token;
    const client = await getTokenClient();
    return new Promise((resolve, reject) => {
      pendingToken = { resolve, reject };
      client.requestAccessToken({ prompt: interactive || !token ? '' : 'none' });
    });
  }

  function updateAuth() {
    const signedIn = Boolean(token && token.expiresAt > Date.now());
    loginBtn.hidden = signedIn;
    logoutBtn.hidden = !signedIn;
    loginBtn.disabled = !clientInput.value.trim();
    setText(authStatus, signedIn ? 'ytSignedIn' : clientInput.value.trim() ? 'ytSignedOut' : 'ytNoClient');
    for (const b of [loadBtn, mineBtn]) b.disabled = !clientInput.value.trim();
  }

  loginBtn.addEventListener('click', async () => {
    try {
      setStatus('ytSigningIn');
      await ensureToken(true);
      setStatus('');
    } catch (err) {
      setError(err);
    }
  });
  logoutBtn.addEventListener('click', () => {
    if (token && globalThis.google?.accounts?.oauth2?.revoke) google.accounts.oauth2.revoke(token.access_token, () => {});
    token = null;
    updateAuth();
  });

  // ---- vídeos ----
  /** @type {{playlistId: string | null, nextPageToken: string | null}} */
  let listing = { playlistId: null, nextPageToken: null };

  function videoItem(v) {
    const img = v.thumbnail ? el('img', { src: v.thumbnail, alt: '', loading: 'lazy', width: 80, height: 60 }) : el('span', { class: 'yt-thumb-empty' });
    const btn = el('button', { type: 'button', i18n: ['ytOpenVideo'], onclick: () => openVideo(v) });
    return el('li', { class: 'yt-video-item' }, img, el('span', { class: 'yt-video-title', textContent: v.title || v.videoId }), btn);
  }

  async function loadPlaylist(playlistId, append = false) {
    setStatus('ytLoading');
    const page = await api.playlistPage(playlistId, append ? listing.nextPageToken : null);
    listing = { playlistId, nextPageToken: page.nextPageToken };
    if (!append) videosList.replaceChildren();
    videosList.append(...page.videos.map(videoItem));
    moreBtn.hidden = !page.nextPageToken;
    setStatus('ytVideosLoaded', { n: videosList.children.length, total: page.total });
  }

  async function runLink() {
    const parsed = parseYouTubeLink(linkInput.value);
    if (!parsed) {
      setStatus('ytBadLink', null, 'err');
      return;
    }
    try {
      videoBox.hidden = true;
      if (parsed.playlistId) await loadPlaylist(parsed.playlistId);
      else {
        videosList.replaceChildren();
        moreBtn.hidden = true;
      }
      if (parsed.videoId) {
        const [v] = await api.videos([parsed.videoId]);
        await openVideo(v ?? { videoId: parsed.videoId, title: parsed.videoId });
      }
    } catch (err) {
      setError(err);
    }
  }
  loadBtn.addEventListener('click', runLink);
  linkInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runLink();
    }
  });
  mineBtn.addEventListener('click', async () => {
    try {
      setStatus('ytLoading');
      const mine = await api.myUploadsPlaylist();
      if (!mine?.playlistId) {
        setStatus('ytNoChannel', null, 'err');
        return;
      }
      videoBox.hidden = true;
      await loadPlaylist(mine.playlistId);
    } catch (err) {
      setError(err);
    }
  });
  moreBtn.addEventListener('click', async () => {
    try {
      await loadPlaylist(listing.playlistId, true);
    } catch (err) {
      setError(err);
    }
  });

  // ---- vídeo escolhido: faixas, baixar, substituir, enviar ----
  let current = null; // { video, tracks }

  const fileSelect = $('.yt-send-file');
  const fileInput = $('.yt-send-pick');
  const fileName = $('.yt-send-name');
  const langInput = $('.yt-send-lang');
  const nameInput = $('.yt-send-track-name');
  const draftCheck = $('.yt-send-draft');
  const backupCheck = $('.yt-backup');
  const formatSelect = $('.yt-dl-format');
  const tracksList = $('.yt-tracks');
  const insertBtn = $('.yt-insert');
  let pickedFile = null;

  const langList = $('#yt-langs');
  langList.replaceChildren(...LANGUAGE_SUGGESTIONS.map((code) => el('option', { value: code })));

  /** Opções do arquivo a enviar: os arquivos já convertidos na página e um do computador. */
  function refreshFileOptions() {
    const prev = fileSelect.value;
    const outputs = app.listOutputs();
    const opts = outputs.map((o, i) => el('option', { value: `out:${i}`, textContent: o.name }));
    const pick = el('option', { value: 'pick', i18n: ['ytSendFromDisk'] });
    if (pickedFile) opts.unshift(el('option', { value: 'picked', textContent: pickedFile.name }));
    fileSelect.replaceChildren(...opts, pick);
    // "Escolher do computador…" não é uma escolha: assim que houver um arquivo, ele fica selecionado.
    if (prev !== 'pick' && [...fileSelect.options].some((o) => o.value === prev)) fileSelect.value = prev;
    else fileSelect.value = opts[0]?.value ?? 'pick';
  }
  fileSelect.addEventListener('pointerdown', refreshFileOptions);
  fileSelect.addEventListener('focus', refreshFileOptions);
  fileSelect.addEventListener('change', () => {
    if (fileSelect.value === 'pick') fileInput.click();
  });
  fileInput.addEventListener('change', () => {
    if (fileInput.files[0]) {
      pickedFile = fileInput.files[0];
      refreshFileOptions();
      fileSelect.value = 'picked';
    }
    fileInput.value = '';
  });

  /** O arquivo escolhido para enviar, em bytes. */
  async function chosenFile() {
    refreshFileOptions();
    const v = fileSelect.value;
    if (v === 'picked' && pickedFile) return { name: pickedFile.name, blob: pickedFile };
    if (v.startsWith('out:')) {
      const out = app.listOutputs()[Number(v.slice(4))];
      if (out) return { name: out.name, blob: await (await fetch(out.url)).blob() };
    }
    throw new Error(t('ytNeedFile'));
  }

  /**
   * Antes de enviar: acima de 100 MB a API recusa. Um .ytt/.json3 acima da taxa recomendada (10240 bits/s) ainda é
   * enviado, mas só depois de confirmar o aviso de que talvez não funcione (pode demorar ou travar a página do vídeo).
   * @returns {Promise<boolean>} false se a pessoa desistiu
   */
  async function checkBeforeSend(bytes) {
    if (bytes.length > MAX_CAPTION_BYTES) throw new Error(t('ytTooBig', { size: formatBytes(bytes.length), max: formatBytes(MAX_CAPTION_BYTES) }));
    const ext = guessCaptionExt(bytes);
    if (ext !== '.ytt' && ext !== '.json3') return true;
    setStatus('ytCheckingRate');
    let durationMs = null;
    try {
      durationMs = await api.videoDurationMs(current.video.videoId);
    } catch (err) {
      console.warn(err);
    }
    let verdict;
    try {
      const stats = measureSubtitleRate(new TextDecoder().decode(bytes));
      verdict = rateVerdict(await gzipSize(stats.json3Text), durationMs ?? stats.lastEnd);
    } catch (err) {
      console.warn(err);
      return true;
    }
    if (verdict.status !== 'over') return true;
    const params = { bps: Math.round(verdict.bitsPerSecond), limit: BROWSER_LIMIT_BITS_PER_SECOND, pct: Math.round(verdict.ratio * 100) };
    if (confirm(t('ytConfirmHeavy', params))) return true;
    setStatus('ytHeavyCancelled');
    return false;
  }

  function trackLabel(tr) {
    return [tr.language, tr.name].filter(Boolean).join(' · ') || tr.id;
  }

  async function backup(tr) {
    if (!backupCheck.checked) return;
    setStatus('ytBackingUp', { track: trackLabel(tr) });
    const bytes = await api.downloadCaption(tr.id);
    const ext = guessCaptionExt(bytes);
    await addRecord({
      kind: 'backup', videoId: current.video.videoId, videoTitle: current.video.title, captionId: tr.id,
      language: tr.language, name: tr.name, fileName: captionFileName(current.video.title, tr.language, tr.name, `.backup${ext}`),
      blob: new Blob([bytes]),
    });
  }

  async function download(tr) {
    try {
      setStatus('ytDownloading', { track: trackLabel(tr) });
      const fmt = formatSelect.value || null;
      const bytes = await api.downloadCaption(tr.id, fmt);
      const ext = fmt ? `.${fmt}` : guessCaptionExt(bytes);
      const name = captionFileName(current.video.title, tr.language, tr.name, ext);
      const blob = new Blob([bytes]);
      await addRecord({ kind: 'download', videoId: current.video.videoId, videoTitle: current.video.title, captionId: tr.id, language: tr.language, name: tr.name, fileName: name, blob }).catch((e) => console.error(e));
      await refreshHistory();
      setStatus('ytDownloaded', { name }, 'ok');
      app.showVideo?.(current.video.videoId, current.video.title);
      await app.openFiles([new File([bytes], name)]);
    } catch (err) {
      setError(err);
      // Vídeo de outro canal: a API não deixa baixar. Abre o plano B (baixar pelo player, na página do vídeo).
      if (err instanceof YouTubeApiError && err.status === 403 && err.reason !== 'quotaExceeded') {
        fallback.open = true;
        setText(fbStatus, 'ytFbAfter403');
        fallback.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
      }
    }
  }

  async function replace(tr) {
    try {
      const file = await chosenFile();
      if (!confirm(t('ytConfirmReplace', { track: trackLabel(tr), file: file.name, video: current.video.title }))) return;
      const bytes = new Uint8Array(await file.blob.arrayBuffer());
      if (!(await checkBeforeSend(bytes))) return;
      await backup(tr);
      setStatus('ytSending');
      await api.updateCaption(tr.id, bytes, { isDraft: draftCheck.checked });
      await addRecord({ kind: 'sent', videoId: current.video.videoId, videoTitle: current.video.title, captionId: tr.id, language: tr.language, name: tr.name, fileName: file.name, blob: new Blob([bytes]) }).catch((e) => console.error(e));
      await refreshHistory();
      setStatus('ytReplaced', { track: trackLabel(tr) }, 'ok');
    } catch (err) {
      setError(err);
    }
  }

  async function remove(tr) {
    try {
      if (!confirm(t('ytConfirmDelete', { track: trackLabel(tr), video: current.video.title }))) return;
      await backup(tr);
      await api.deleteCaption(tr.id);
      await refreshHistory();
      setStatus('ytDeleted', { track: trackLabel(tr) }, 'ok');
      await showTracks();
    } catch (err) {
      setError(err);
    }
  }

  insertBtn.addEventListener('click', async () => {
    if (!current) return;
    try {
      const language = langInput.value.trim();
      if (!language) throw new Error(t('ytNeedLang'));
      const file = await chosenFile();
      const bytes = new Uint8Array(await file.blob.arrayBuffer());
      if (!(await checkBeforeSend(bytes))) return;
      setStatus('ytSending');
      const res = await api.insertCaption(current.video.videoId, { language, name: nameInput.value.trim(), isDraft: draftCheck.checked }, bytes);
      await addRecord({ kind: 'sent', videoId: current.video.videoId, videoTitle: current.video.title, captionId: res?.id ?? null, language, name: nameInput.value.trim(), fileName: file.name, blob: new Blob([bytes]) }).catch((e) => console.error(e));
      await refreshHistory();
      setStatus('ytInserted', { lang: language }, 'ok');
      await showTracks();
    } catch (err) {
      setError(err);
    }
  });

  function trackItem(tr) {
    const auto = tr.trackKind?.toLowerCase() === 'asr';
    const info = el('span', { class: 'yt-track-info' },
      el('b', { textContent: tr.language || '?' }),
      tr.name ? el('span', { textContent: ` ${tr.name}` }) : null,
      el('span', { class: 'yt-badge', i18n: [auto ? 'ytTrackAuto' : 'ytTrackManual'] }),
      tr.isDraft ? el('span', { class: 'yt-badge', i18n: ['ytTrackDraft'] }) : null,
      tr.lastUpdated ? el('small', { textContent: ` ${formatDate(tr.lastUpdated)}` }) : null);
    const actions = el('span', { class: 'yt-track-actions' },
      el('button', { type: 'button', i18n: ['ytDownload'], onclick: () => download(tr) }),
      auto ? null : el('button', { type: 'button', i18n: ['ytReplace'], onclick: () => replace(tr) }),
      el('button', { type: 'button', class: 'danger', i18n: ['ytDelete'], onclick: () => remove(tr) }));
    return el('li', { class: 'yt-track' }, info, actions);
  }

  async function showTracks() {
    setStatus('ytLoadingTracks');
    tracksList.replaceChildren();
    const tracks = await api.listCaptions(current.video.videoId);
    current.tracks = tracks;
    tracksList.append(...tracks.map(trackItem));
    if (!tracks.length) tracksList.append(el('li', { class: 'yt-empty', i18n: ['ytNoTracks'] }));
    setStatus('ytTracksLoaded', { n: tracks.length });
  }

  async function openVideo(v) {
    current = { video: v, tracks: [] };
    videoBox.hidden = false;
    $('.yt-video-heading').textContent = v.title || v.videoId;
    const a = $('.yt-video-link');
    a.href = `https://www.youtube.com/watch?v=${encodeURIComponent(v.videoId)}`;
    a.textContent = v.videoId;
    fbVideo.href = a.href;
    fbVideo.textContent = v.title || v.videoId;
    fbStatus.textContent = '';
    delete fbStatus.dataset.i18n;
    refreshFileOptions();
    if (!langInput.value) langInput.value = getLanguage() === 'pt' ? 'pt-BR' : getLanguage();
    historyAll.checked = false;
    try {
      await showTracks();
    } catch (err) {
      tracksList.replaceChildren();
      setError(err);
    }
    refreshHistory();
    videoBox.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }

  // ---- histórico ----
  const KIND_KEY = { download: 'ytKindDownload', backup: 'ytKindBackup', sent: 'ytKindSent' };
  const historyUrls = [];
  async function refreshHistory() {
    try {
      const records = await listRecords(historyAll.checked || !current ? null : current.video.videoId);
      for (const u of historyUrls.splice(0)) URL.revokeObjectURL(u);
      historyList.replaceChildren(...records.map((r) => {
        const url = URL.createObjectURL(r.blob);
        historyUrls.push(url);
        return el('li', { class: 'yt-history-item' },
          el('span', { class: 'yt-history-info' },
            el('span', { class: `yt-badge kind-${r.kind}`, i18n: [KIND_KEY[r.kind] ?? 'ytKindDownload'] }),
            el('span', { textContent: ` ${r.fileName}` }),
            el('small', { textContent: ` ${formatDate(r.date)} · ${formatBytes(r.size)}` })),
          el('span', { class: 'yt-track-actions' },
            el('button', { type: 'button', i18n: ['ytHistOpen'], onclick: () => app.openFiles([new File([r.blob], r.fileName)]) }),
            el('a', { class: 'btn', href: url, download: r.fileName, i18n: ['ytHistSave'] }),
            el('button', { type: 'button', class: 'danger', i18n: ['ytHistDelete'], onclick: async () => {
              if (!confirm(t('ytConfirmHistDelete', { name: r.fileName }))) return;
              await deleteRecord(r.id);
              refreshHistory();
            } })));
      }));
      if (!records.length) historyList.append(el('li', { class: 'yt-empty', i18n: ['ytHistEmpty'] }));
      const { usage, quota } = await storageEstimate();
      if (quota) setText(storageEl, 'ytStorage', { used: formatBytes(usage), total: formatBytes(quota) });
    } catch (err) {
      console.error(err);
      setText(historyList, 'ytHistUnavailable');
    }
  }
  historyAll.addEventListener('change', refreshHistory);
  root.addEventListener('toggle', () => {
    if (root.open) refreshHistory();
  });

  // ---- plano B: baixar a legenda pelo player, na página do vídeo no youtube.com ----
  function grabberMessages() {
    return { notYouTube: t('ytFbNotYouTube'), noCaptions: t('ytFbNoCaptions'), empty: t('ytFbEmpty') };
  }
  function updateBookmarklet() {
    bookmarklet.href = captionGrabberBookmarklet(grabberMessages());
  }
  // Clicar aqui rodaria o código nesta página; o certo é arrastar para a barra de favoritos.
  bookmarklet.addEventListener('click', (e) => {
    e.preventDefault();
    setText(fbStatus, 'ytFbDragHint');
  });
  $('.yt-fb-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(captionGrabberSource(grabberMessages()));
      setText(fbStatus, 'ytFbCopied');
    } catch {
      setText(fbStatus, 'ytFbCopyFailed');
    }
  });
  fbFile.addEventListener('change', async () => {
    const files = [...fbFile.files];
    fbFile.value = '';
    if (files.length) await app.openFiles(files);
  });
  updateBookmarklet();

  onLanguageChange(() => {
    updateBookmarklet();
    showQuota();
    if (current) refreshFileOptions();
  });
  showQuota();
  updateAuth();
  if (root.open) refreshHistory();
}
