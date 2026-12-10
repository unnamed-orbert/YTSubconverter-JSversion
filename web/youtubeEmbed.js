// Vídeo do YouTube no fundo do preview, pelo embed (IFrame Player API). A página só desenha a legenda por cima: o
// player do YouTube fica sem controles e sem receber cliques (os botões do preview mandam nele), e as legendas do
// próprio YouTube são desligadas para não aparecerem junto com as nossas.
// https://developers.google.com/youtube/iframe_api_reference

let apiPromise = null;

/** Carrega a IFrame API uma vez só. */
export function loadIframeApi() {
  if (globalThis.YT?.Player) return Promise.resolve(globalThis.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const previous = globalThis.onYouTubeIframeAPIReady;
    globalThis.onYouTubeIframeAPIReady = () => {
      if (typeof previous === 'function') previous();
      resolve(globalThis.YT);
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      apiPromise = null;
      script.remove();
      reject(new Error('iframe_api'));
    };
    document.head.append(script);
  });
  return apiPromise;
}

/**
 * Segundo inicial de um link do YouTube (?t=90, ?t=1m30s, &start=90, #t=…), ou null.
 * @param {string} text
 */
export function startFromLink(text) {
  let url;
  try {
    const raw = String(text ?? '').trim();
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const hash = new URLSearchParams(url.hash.slice(1));
  const value = url.searchParams.get('t') ?? url.searchParams.get('start') ?? hash.get('t');
  if (!value) return null;
  if (/^\d+(\.\d+)?s?$/.test(value)) return parseFloat(value);
  const m = value.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!m || !m[0]) return null;
  return (Number(m[1] ?? 0) * 3600) + (Number(m[2] ?? 0) * 60) + Number(m[3] ?? 0);
}

/**
 * Código de erro do player → chave de texto (i18n).
 * 2: ID inválido; 5: erro do player HTML5; 100: removido ou privado; 101/150/153: o dono não deixa incorporar
 * (ou o navegador não mandou de onde vem a página).
 */
export function embedErrorKey(code) {
  if (code === 101 || code === 150 || code === 153) return 'ytEmbedBlocked';
  if (code === 100) return 'ytEmbedNotFound';
  return 'ytEmbedError';
}

/**
 * Tempo do vídeo entre as atualizações do player. A IFrame API só manda o tempo de tempos em tempos (cerca de 4 vezes
 * por segundo), o que deixaria o karaokê e os fades andando aos pulos. Entre uma atualização e outra o tempo é contado
 * pelo relógio da página, e cada valor novo do player reacerta a conta (sem voltar para trás por pouco).
 */
export class SmoothClock {
  constructor() {
    this.reset(0);
  }

  reset(seconds, now = performance.now()) {
    this.reported = seconds;
    this.base = seconds;
    this.at = now;
  }

  /**
   * @param {number} reported último tempo dado pelo player (s)
   * @param {number} rate velocidade de reprodução
   * @param {number} now relógio da página (ms)
   * @returns {number} tempo estimado (s)
   */
  read(reported, rate = 1, now = performance.now()) {
    const estimate = this.base + ((now - this.at) / 1000) * rate;
    if (reported !== this.reported) {
      this.reported = reported;
      // Valor novo: se a estimativa está perto (até 0,3 s à frente), segue com ela para não pular para trás;
      // longe disso (seek, travada para carregar), confia no player.
      const ahead = estimate - reported;
      if (ahead >= 0 && ahead < 0.3) return estimate;
      this.base = reported;
      this.at = now;
      return reported;
    }
    return estimate;
  }
}

/** Embrulha o YT.Player com o jeito de um <video>: currentTime, paused, duration, play(), pause(). */
export class YouTubeMedia {
  /**
   * @param {HTMLElement} host elemento que vira o <iframe>
   * @param {string} videoId
   * @param {{start?: number, onReady?: () => void, onPlay?: () => void, onPause?: () => void,
   *   onError?: (code: number) => void, onDuration?: () => void}} handlers
   */
  constructor(host, videoId, handlers = {}) {
    this.videoId = videoId;
    this.handlers = handlers;
    this.ready = false;
    this.state = -1;
    this.title = '';
    this.clock = new SmoothClock();
    this.pendingSeek = handlers.start ?? 0;
    this.destroyed = false;
    this.load = loadIframeApi().then((YT) => {
      if (this.destroyed) return;
      this.YT = YT;
      this.player = new YT.Player(host, {
        videoId,
        playerVars: {
          controls: 0,
          disablekb: 1,
          fs: 0,
          rel: 0,
          playsinline: 1,
          iv_load_policy: 3,
          cc_load_policy: 0,
          enablejsapi: 1,
          origin: location.origin,
        },
        events: {
          onReady: () => this.onReady(),
          onStateChange: (e) => this.onState(e.data),
          onError: (e) => handlers.onError?.(e.data),
        },
      });
    });
  }

  onReady() {
    if (this.destroyed) return;
    this.ready = true;
    this.hideOwnCaptions();
    this.title = this.player.getVideoData?.().title ?? '';
    if (this.pendingSeek) this.player.seekTo(this.pendingSeek, true);
    this.clock.reset(this.pendingSeek ?? 0);
    this.handlers.onReady?.();
    this.handlers.onDuration?.();
  }

  /** As legendas do próprio YouTube (se o usuário as deixa sempre ligadas) apareceriam junto com as do preview. */
  hideOwnCaptions() {
    try {
      this.player.unloadModule?.('captions');
      this.player.unloadModule?.('cc');
    } catch { /* módulo não carregado */ }
  }

  onState(state) {
    const S = this.YT.PlayerState;
    this.state = state;
    if (state === S.PLAYING) {
      this.clock.reset(this.player.getCurrentTime());
      this.hideOwnCaptions();
      this.handlers.onPlay?.();
    } else if (state === S.PAUSED || state === S.ENDED) {
      this.handlers.onPause?.();
    }
    if (!this.title) this.title = this.player.getVideoData?.().title ?? '';
    this.handlers.onDuration?.();
  }

  get paused() {
    if (!this.ready) return true;
    const S = this.YT.PlayerState;
    return this.state !== S.PLAYING && this.state !== S.BUFFERING;
  }

  /** Segundos. Tocando, contado entre as atualizações do player (SmoothClock). */
  get currentTime() {
    if (!this.ready) return this.pendingSeek ?? 0;
    const reported = this.player.getCurrentTime() ?? 0;
    if (this.state !== this.YT.PlayerState.PLAYING) {
      this.clock.reset(reported);
      return reported;
    }
    return this.clock.read(reported, this.player.getPlaybackRate?.() ?? 1);
  }

  set currentTime(seconds) {
    if (!this.ready) {
      this.pendingSeek = seconds;
      return;
    }
    this.player.seekTo(seconds, true);
    this.clock.reset(seconds);
  }

  /** Segundos, ou NaN enquanto o player não sabe. */
  get duration() {
    const d = this.ready ? this.player.getDuration() : 0;
    return d > 0 ? d : NaN;
  }

  play() {
    if (this.ready) this.player.playVideo();
  }

  pause() {
    if (this.ready) this.player.pauseVideo();
  }

  destroy() {
    this.destroyed = true;
    try { this.player?.destroy(); } catch { /* já saiu */ }
  }
}
