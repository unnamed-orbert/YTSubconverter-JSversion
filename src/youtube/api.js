// Acesso às legendas do próprio canal pela YouTube Data API v3 (sem servidor: roda no navegador com o token OAuth
// do usuário). A API só entrega e altera legendas de vídeos que a conta logada pode editar.
// Referência: https://developers.google.com/youtube/v3/docs/captions

export const API_BASE = 'https://www.googleapis.com/youtube/v3';
export const UPLOAD_BASE = 'https://www.googleapis.com/upload/youtube/v3';
/** Permissão pedida no login: ler e alterar legendas (a API não tem uma permissão só de legendas). */
export const SCOPE = 'https://www.googleapis.com/auth/youtube.force-ssl';
/** Cota diária padrão de um projeto do Google Cloud. */
export const DAILY_QUOTA = 10000;

/** Custo de cada chamada na cota diária (unidades). */
export const QUOTA_COST = {
  channels: 1,
  playlistItems: 1,
  videos: 1,
  captionsList: 50,
  captionsDownload: 200,
  captionsInsert: 400,
  captionsUpdate: 450,
  captionsDelete: 50,
};

/**
 * Maior arquivo de legenda que a API aceita (captions.insert/update: "Maximum file size: 100MB").
 * O limite de taxa do player (10240 bits/s, ver rate.js) não impede o envio: acima dele a legenda talvez não funcione,
 * mas a API aceita e o envio é liberado com um aviso (teste do Carlos, 04/12/2026).
 */
export const MAX_CAPTION_BYTES = 100 * 1024 * 1024;

/** Formatos que a API converte no download (tfmt). Sem tfmt vem o arquivo como foi enviado (ex.: o .ytt original). */
export const DOWNLOAD_FORMATS = ['sbv', 'scc', 'srt', 'ttml', 'vtt'];

const ID = /^[A-Za-z0-9_-]{11}$/;
const LIST = /^[A-Za-z0-9_-]{2,}$/;

/**
 * Lê um link (ou ID) do YouTube: vídeo, playlist ou os dois (watch?v=…&list=…).
 * Aceita youtube.com/watch, youtu.be, /shorts/, /live/, /embed/, studio.youtube.com/video/…, playlist?list=… e IDs soltos.
 * @param {string} text
 * @returns {{videoId: string | null, playlistId: string | null} | null}
 */
export function parseYouTubeLink(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  if (ID.test(raw)) return { videoId: raw, playlistId: null };
  // ID de playlist solto: PL…, UU…, FL…, OLAK5uy_…, RD…
  if (/^(PL|UU|FL|LL|OL|RD|UL)[A-Za-z0-9_-]+$/.test(raw)) return { videoId: null, playlistId: raw };
  let url;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let videoId = null;
  const list = url.searchParams.get('list');
  const playlistId = list && LIST.test(list) ? list : null;
  if (host === 'youtu.be') {
    videoId = url.pathname.split('/')[1] ?? null;
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'studio.youtube.com') {
    const v = url.searchParams.get('v');
    if (v) videoId = v;
    else {
      const m = url.pathname.match(/^\/(?:shorts|live|embed|v|video)\/([^/?#]+)/);
      if (m) videoId = m[1];
    }
  } else {
    return null;
  }
  if (videoId && !ID.test(videoId)) videoId = null;
  if (!videoId && !playlistId) return null;
  return { videoId, playlistId };
}

/** Erro da API, com o motivo do Google (ex.: forbidden, quotaExceeded) para a página traduzir. */
export class YouTubeApiError extends Error {
  constructor(status, reason, message) {
    super(message || `HTTP ${status}`);
    this.status = status;
    this.reason = reason ?? null;
  }
}

/**
 * Monta o corpo multipart/related usado para enviar a legenda junto com os metadados.
 * @param {object} metadata
 * @param {Uint8Array} content
 * @param {string} boundary
 * @returns {Blob | Uint8Array}
 */
export function multipartBody(metadata, content, boundary) {
  const head =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`;
  const tail = `\r\n--${boundary}--\r\n`;
  const enc = new TextEncoder();
  const a = enc.encode(head);
  const b = enc.encode(tail);
  const out = new Uint8Array(a.length + content.length + b.length);
  out.set(a, 0);
  out.set(content, a.length);
  out.set(b, a.length + content.length);
  return out;
}

/**
 * Cliente mínimo da YouTube Data API. `getToken` devolve o token de acesso atual; `onQuota(unidades)` é chamado a cada
 * chamada feita, para a página somar a cota usada no dia.
 */
export class YouTubeApi {
  /**
   * @param {{getToken: () => string | Promise<string>, fetch?: typeof fetch, onQuota?: (units: number, call: string) => void}} opts
   */
  constructor({ getToken, fetch: fetchFn, onQuota } = {}) {
    this.getToken = getToken;
    this.fetch = fetchFn ?? ((...args) => globalThis.fetch(...args));
    this.onQuota = onQuota ?? (() => {});
  }

  async request(call, url, init = {}) {
    const token = await this.getToken();
    const headers = { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) };
    const res = await this.fetch(url, { ...init, headers });
    // A cota é descontada mesmo quando a chamada falha (menos em erro de login).
    if (res.status !== 401) this.onQuota(QUOTA_COST[call] ?? 0, call);
    if (!res.ok) {
      let reason = null;
      let message = '';
      try {
        const body = await res.json();
        reason = body?.error?.errors?.[0]?.reason ?? body?.error?.status ?? null;
        message = body?.error?.message ?? '';
      } catch {
        // corpo sem JSON
      }
      throw new YouTubeApiError(res.status, reason, message);
    }
    return res;
  }

  async json(call, url, init) {
    const res = await this.request(call, url, init);
    return res.status === 204 ? null : res.json();
  }

  /** Playlist de envios do canal da conta logada (para listar "meus vídeos"). */
  async myUploadsPlaylist() {
    const data = await this.json('channels', `${API_BASE}/channels?part=contentDetails,snippet&mine=true`);
    const ch = data?.items?.[0];
    if (!ch) return null;
    return { playlistId: ch.contentDetails?.relatedPlaylists?.uploads ?? null, channelTitle: ch.snippet?.title ?? '' };
  }

  /**
   * Uma página de vídeos da playlist (até 50).
   * @returns {Promise<{videos: {videoId: string, title: string, thumbnail: string | null, position: number}[], nextPageToken: string | null, total: number}>}
   */
  async playlistPage(playlistId, pageToken = null) {
    const q = new URLSearchParams({ part: 'snippet,contentDetails', maxResults: '50', playlistId });
    if (pageToken) q.set('pageToken', pageToken);
    const data = await this.json('playlistItems', `${API_BASE}/playlistItems?${q}`);
    const videos = (data?.items ?? []).map((it) => ({
      videoId: it.contentDetails?.videoId ?? it.snippet?.resourceId?.videoId,
      title: it.snippet?.title ?? '',
      thumbnail: it.snippet?.thumbnails?.default?.url ?? null,
      position: it.snippet?.position ?? 0,
    })).filter((v) => v.videoId);
    return { videos, nextPageToken: data?.nextPageToken ?? null, total: data?.pageInfo?.totalResults ?? videos.length };
  }

  /** Título e miniatura de até 50 vídeos. */
  async videos(ids) {
    if (!ids.length) return [];
    const q = new URLSearchParams({ part: 'snippet', id: ids.slice(0, 50).join(',') });
    const data = await this.json('videos', `${API_BASE}/videos?${q}`);
    return (data?.items ?? []).map((it) => ({
      videoId: it.id,
      title: it.snippet?.title ?? '',
      thumbnail: it.snippet?.thumbnails?.default?.url ?? null,
      channelTitle: it.snippet?.channelTitle ?? '',
    }));
  }

  /** Duração do vídeo em ms (contentDetails.duration), ou null. */
  async videoDurationMs(videoId) {
    const q = new URLSearchParams({ part: 'contentDetails', id: videoId });
    const data = await this.json('videos', `${API_BASE}/videos?${q}`);
    return parseIsoDuration(data?.items?.[0]?.contentDetails?.duration);
  }

  /**
   * Faixas de legenda do vídeo (só para quem pode editar o vídeo; senão a API responde 403).
   * @returns {Promise<{id: string, language: string, name: string, trackKind: string, isDraft: boolean, lastUpdated: string, status: string}[]>}
   */
  async listCaptions(videoId) {
    const q = new URLSearchParams({ part: 'snippet', videoId });
    const data = await this.json('captionsList', `${API_BASE}/captions?${q}`);
    return (data?.items ?? []).map((it) => ({
      id: it.id,
      language: it.snippet?.language ?? '',
      name: it.snippet?.name ?? '',
      trackKind: it.snippet?.trackKind ?? '',
      isDraft: Boolean(it.snippet?.isDraft),
      lastUpdated: it.snippet?.lastUpdated ?? '',
      status: it.snippet?.status ?? '',
    }));
  }

  /**
   * Baixa uma faixa. Sem `format`, vem o arquivo como foi enviado (um .ytt continua .ytt).
   * @returns {Promise<Uint8Array>}
   */
  async downloadCaption(captionId, format = null) {
    const q = format ? `?tfmt=${encodeURIComponent(format)}` : '';
    const res = await this.request('captionsDownload', `${API_BASE}/captions/${encodeURIComponent(captionId)}${q}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  /** Troca o arquivo de uma faixa existente (o nome e o idioma ficam; a API não deixa mudar o nome aqui). */
  async updateCaption(captionId, content, { isDraft = false } = {}) {
    const boundary = `ytsub${Math.random().toString(36).slice(2)}`;
    const body = multipartBody({ id: captionId, snippet: { isDraft } }, content, boundary);
    return this.json('captionsUpdate', `${UPLOAD_BASE}/captions?part=snippet&uploadType=multipart`, {
      method: 'PUT',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
  }

  /** Cria uma faixa nova no vídeo, com idioma e nome. */
  async insertCaption(videoId, { language, name = '', isDraft = false }, content) {
    const boundary = `ytsub${Math.random().toString(36).slice(2)}`;
    const body = multipartBody({ snippet: { videoId, language, name, isDraft } }, content, boundary);
    return this.json('captionsInsert', `${UPLOAD_BASE}/captions?part=snippet&uploadType=multipart`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
  }

  async deleteCaption(captionId) {
    await this.request('captionsDelete', `${API_BASE}/captions?id=${encodeURIComponent(captionId)}`, { method: 'DELETE' });
  }
}

/**
 * Dia da cota: a cota da API zera à meia-noite do horário do Pacífico.
 * @param {Date} [now]
 */
export function quotaDay(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Duração ISO 8601 da API (ex.: "PT1H2M3S", "P1DT2H") em ms, ou null. */
export function parseIsoDuration(text) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(String(text ?? ''));
  if (!m || text === 'P' || text === 'PT') return null;
  const [, d = 0, h = 0, min = 0, sec = 0] = m;
  const ms = (((Number(d) * 24 + Number(h)) * 60 + Number(min)) * 60 + Number(sec)) * 1000;
  return ms > 0 ? ms : null;
}

/** Nome de arquivo seguro a partir do título do vídeo e do idioma da faixa. */
export function captionFileName(title, language, name, ext) {
  const clean = (s) => String(s ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
  const parts = [clean(title).slice(0, 80) || 'video', clean(language), clean(name).slice(0, 40)].filter(Boolean);
  return `${parts.join(' - ')}${ext}`;
}

/** Extensão provável de um arquivo de legenda baixado sem tfmt, pelo conteúdo. */
export function guessCaptionExt(content) {
  const head = new TextDecoder().decode(content.slice(0, 600)).replace(/^\uFEFF/, '').trimStart();
  if (/^WEBVTT/.test(head)) return '.vtt';
  if (/^<\?xml[^>]*>\s*<timedtext|^<timedtext/.test(head)) return '.ytt';
  if (/<tt[\s>]/.test(head)) return '.ttml';
  if (/^\[Script Info\]/i.test(head)) return '.ass';
  if (/^\{/.test(head)) return '.json3';
  if (/^\d+\s*\r?\n\d\d:\d\d:\d\d[,.]\d{3}\s*-->/.test(head)) return '.srt';
  if (/^\d+:\d\d:\d\d\.\d{3},\d+:\d\d:\d\d\.\d{3}/.test(head)) return '.sbv';
  if (/^Scenarist_SCC/.test(head)) return '.scc';
  return '.txt';
}
