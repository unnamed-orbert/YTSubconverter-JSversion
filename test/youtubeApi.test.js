import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseYouTubeLink, YouTubeApi, YouTubeApiError, multipartBody, guessCaptionExt, captionFileName, quotaDay } from '../src/youtube/api.js';

test('links do YouTube: vídeo, playlist e os dois', () => {
  assert.deepEqual(parseYouTubeLink('https://www.youtube.com/playlist?list=PLQQ1Z_lijdNc'), { videoId: null, playlistId: 'PLQQ1Z_lijdNc' });
  assert.deepEqual(parseYouTubeLink('https://www.youtube.com/watch?v=xbWxTTuNeuc&list=PLabc123'), { videoId: 'xbWxTTuNeuc', playlistId: 'PLabc123' });
  assert.deepEqual(parseYouTubeLink('youtu.be/xbWxTTuNeuc?t=10'), { videoId: 'xbWxTTuNeuc', playlistId: null });
  assert.deepEqual(parseYouTubeLink('https://youtube.com/shorts/xbWxTTuNeuc'), { videoId: 'xbWxTTuNeuc', playlistId: null });
  assert.deepEqual(parseYouTubeLink('https://studio.youtube.com/video/xbWxTTuNeuc/translations'), { videoId: 'xbWxTTuNeuc', playlistId: null });
  assert.deepEqual(parseYouTubeLink('m.youtube.com/watch?v=xbWxTTuNeuc'), { videoId: 'xbWxTTuNeuc', playlistId: null });
  assert.deepEqual(parseYouTubeLink('xbWxTTuNeuc'), { videoId: 'xbWxTTuNeuc', playlistId: null });
  assert.deepEqual(parseYouTubeLink('PLQQ1Z_lijdNc'), { videoId: null, playlistId: 'PLQQ1Z_lijdNc' });
  assert.equal(parseYouTubeLink('https://example.com/watch?v=xbWxTTuNeuc'), null);
  assert.equal(parseYouTubeLink('qualquer coisa'), null);
  assert.equal(parseYouTubeLink(''), null);
});

function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, init });
    for (const [pattern, reply] of routes) {
      if (url.includes(pattern)) {
        const r = typeof reply === 'function' ? reply(url, init) : reply;
        const status = r.status ?? 200;
        return {
          ok: status < 300, status,
          json: async () => r.body,
          arrayBuffer: async () => new TextEncoder().encode(r.text ?? '').buffer,
        };
      }
    }
    throw new Error(`rota não simulada: ${url}`);
  };
  fn.calls = calls;
  return fn;
}

test('API: playlist, faixas, download, cota e token', async () => {
  const fetch = fakeFetch([
    ['/playlistItems', { body: { items: [{ snippet: { title: 'Vídeo 1', position: 0, thumbnails: { default: { url: 'x.jpg' } } }, contentDetails: { videoId: 'aaaaaaaaaaa' } }], nextPageToken: 'P2', pageInfo: { totalResults: 51 } } }],
    ['/captions?part=snippet', { body: { items: [{ id: 'C1', snippet: { language: 'pt-BR', name: 'Karaokê', trackKind: 'standard', isDraft: false } }] } }],
    ['/captions/C1', { text: '<?xml version="1.0" encoding="utf-8"?><timedtext format="3"></timedtext>' }],
  ]);
  let units = 0;
  const api = new YouTubeApi({ getToken: () => 'TOKEN', fetch, onQuota: (u) => { units += u; } });
  const page = await api.playlistPage('PLx');
  assert.deepEqual(page.videos, [{ videoId: 'aaaaaaaaaaa', title: 'Vídeo 1', thumbnail: 'x.jpg', position: 0 }]);
  assert.equal(page.nextPageToken, 'P2');
  const tracks = await api.listCaptions('aaaaaaaaaaa');
  assert.equal(tracks[0].id, 'C1');
  assert.equal(tracks[0].name, 'Karaokê');
  const bytes = await api.downloadCaption('C1');
  assert.equal(guessCaptionExt(bytes), '.ytt');
  assert.equal(units, 1 + 50 + 200);
  assert.equal(fetch.calls[0].init.headers.Authorization, 'Bearer TOKEN');
  assert.ok(!fetch.calls[2].url.includes('tfmt'));
  await api.downloadCaption('C1', 'srt');
  assert.ok(fetch.calls[3].url.endsWith('/captions/C1?tfmt=srt'));
});

test('API: substituir e enviar mandam multipart com metadados e arquivo', async () => {
  const fetch = fakeFetch([['/upload/youtube/v3/captions', (url, init) => ({ body: { id: init.method === 'POST' ? 'NEW' : 'C1' } })]]);
  const api = new YouTubeApi({ getToken: () => 'T', fetch });
  const content = new TextEncoder().encode('<timedtext/>');
  await api.updateCaption('C1', content);
  const put = fetch.calls[0];
  assert.equal(put.init.method, 'PUT');
  const boundary = put.init.headers['Content-Type'].match(/boundary=(\S+)/)[1];
  const text = new TextDecoder().decode(put.init.body);
  assert.ok(text.includes('{"id":"C1","snippet":{"isDraft":false}}'));
  assert.ok(text.includes('<timedtext/>'));
  assert.ok(text.trimEnd().endsWith(`--${boundary}--`));
  const res = await api.insertCaption('aaaaaaaaaaa', { language: 'pt-BR', name: 'Teste' }, content);
  assert.equal(res.id, 'NEW');
  assert.ok(new TextDecoder().decode(fetch.calls[1].init.body).includes('"language":"pt-BR","name":"Teste"'));
});

test('API: erro traz o motivo do Google', async () => {
  const fetch = fakeFetch([['/captions', { status: 403, body: { error: { message: 'The permissions associated with the request are not sufficient', errors: [{ reason: 'forbidden' }] } } }]]);
  const api = new YouTubeApi({ getToken: () => 'T', fetch });
  await assert.rejects(api.listCaptions('aaaaaaaaaaa'), (err) => err instanceof YouTubeApiError && err.status === 403 && err.reason === 'forbidden');
});

test('multipart preserva os bytes do arquivo', () => {
  const content = new Uint8Array([0xef, 0xbb, 0xbf, 0x41, 0x00, 0xff]);
  const body = multipartBody({ a: 1 }, content, 'B');
  const idx = body.indexOf(0xef);
  assert.deepEqual([...body.slice(idx, idx + 6)], [...content]);
});

test('nomes e extensões', () => {
  assert.equal(captionFileName('Amor/Doce: "MV"', 'pt-BR', 'Karaokê', '.ytt'), 'Amor Doce MV - pt-BR - Karaokê.ytt');
  assert.equal(guessCaptionExt(new TextEncoder().encode('WEBVTT\n\n')), '.vtt');
  assert.equal(guessCaptionExt(new TextEncoder().encode('1\n00:00:01,000 --> 00:00:02,000\nOi')), '.srt');
  assert.equal(guessCaptionExt(new TextEncoder().encode('0:00:01.000,0:00:02.000\nOi')), '.sbv');
  assert.match(quotaDay(new Date('2026-12-04T07:30:00Z')), /^2026-12-03$/);
});

test('plano B: o código do favorito é JavaScript válido e pede json3', async () => {
  const { captionGrabberSource, captionGrabberBookmarklet } = await import('../src/youtube/bookmarklet.js');
  const msgs = { notYouTube: 'a "x"', noCaptions: "b 'y'", empty: 'c' };
  const src = captionGrabberSource(msgs);
  assert.doesNotThrow(() => new Function(src));
  const bm = captionGrabberBookmarklet(msgs);
  assert.ok(bm.startsWith('javascript:'));
  assert.doesNotThrow(() => new Function(decodeURIComponent(bm.slice(11))));
  assert.ok(src.includes("'fmt','json3'"));
});

test('duração ISO 8601 do vídeo e limite de 100 MB do envio', async () => {
  const { parseIsoDuration, MAX_CAPTION_BYTES } = await import('../src/youtube/api.js');
  assert.equal(parseIsoDuration('PT1H2M3S'), 3723000);
  assert.equal(parseIsoDuration('PT45S'), 45000);
  assert.equal(parseIsoDuration('PT10M'), 600000);
  assert.equal(parseIsoDuration('P1DT1S'), 86401000);
  assert.equal(parseIsoDuration('P0D'), null);
  assert.equal(parseIsoDuration(''), null);
  assert.equal(parseIsoDuration(undefined), null);
  assert.equal(MAX_CAPTION_BYTES, 100 * 1024 * 1024);
});
