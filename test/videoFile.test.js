import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeVideo, looksLikeAudio, isMediaFile } from '../web/videoFile.js';

const bytes = (...parts) => {
  const out = [];
  for (const p of parts) out.push(...(typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p));
  return new Uint8Array(out);
};

test('reconhece contêineres de vídeo pelos bytes', () => {
  assert.ok(looksLikeVideo(bytes([0, 0, 0, 0x20], 'ftypisom', [0, 0, 2, 0])));
  assert.ok(looksLikeVideo(bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f])));
  assert.ok(looksLikeVideo(bytes('RIFF', [1, 2, 3, 4], 'AVI LIST')));
  assert.ok(looksLikeVideo(bytes('OggS', [0])));
  const ts = new Uint8Array(400); ts[0] = ts[188] = ts[376] = 0x47;
  assert.ok(looksLikeVideo(ts));
});

test('legendas não são vídeo', () => {
  for (const s of ['1\n00:00:01,000 --> 00:00:02,000\nOi\n', '[Script Info]\nScriptType: v4.00+\n', '<?xml version="1.0"?><timedtext format="3">', '{"events":[]}', 'WEBVTT\n']) {
    assert.equal(looksLikeVideo(bytes(s)), false, s);
  }
});

test('isMediaFile: conteúdo vale mais que o tipo', async () => {
  const mp4 = new Blob([bytes([0, 0, 0, 0x18], 'ftypmp42')]);
  assert.equal(await isMediaFile(mp4), true); // sem tipo (sem extensão)
  const srtAsVideo = new Blob(['1\n00:00:01,000 --> 00:00:02,000\nOi\n'], { type: 'video/mp2t' });
  assert.equal(await isMediaFile(srtAsVideo), false); // texto com tipo de vídeo (ex.: .ts)
  const unknownVideo = new Blob([new Uint8Array([0, 1, 2, 3, 0, 0, 9])], { type: 'video/x-desconhecido' });
  assert.equal(await isMediaFile(unknownVideo), true);
  const srt = new Blob(['1\n00:00:01,000 --> 00:00:02,000\nOi\n'], { type: 'application/x-subrip' });
  assert.equal(await isMediaFile(srt), false);
});

test('reconhece áudios pelos bytes', () => {
  assert.ok(looksLikeAudio(bytes('ID3', [4, 0, 0])));
  assert.ok(looksLikeAudio(bytes([0xff, 0xfb, 0x90, 0x64]))); // MP3 sem etiqueta
  assert.ok(looksLikeAudio(bytes([0xff, 0xf1, 0x50, 0x80]))); // AAC (ADTS)
  assert.ok(looksLikeAudio(bytes('fLaC', [0])));
  assert.ok(looksLikeAudio(bytes('RIFF', [1, 2, 3, 4], 'WAVEfmt ')));
  assert.ok(looksLikeAudio(bytes('FORM', [1, 2, 3, 4], 'AIFFCOMM')));
  assert.ok(looksLikeAudio(bytes('#!AMR\n')));
  // UTF-16 com BOM (FF FE / FE FF) é legenda, não MP3
  assert.equal(looksLikeAudio(bytes([0xff, 0xfe, 0x31, 0x00])), false);
  assert.equal(looksLikeAudio(bytes([0xfe, 0xff, 0x00, 0x31])), false);
  for (const s of ['1\n00:00:01,000 --> 00:00:02,000\nOi\n', '[Script Info]\n', 'WEBVTT\n', '{"events":[]}']) {
    assert.equal(looksLikeAudio(bytes(s)), false, s);
  }
});

test('isMediaFile: áudio entra no preview, texto com tipo de áudio não', async () => {
  assert.equal(await isMediaFile(new Blob([bytes('ID3', [4, 0, 0, 0, 0, 0, 0])])), true);
  assert.equal(await isMediaFile(new Blob([bytes([0, 0, 0, 0x20], 'ftypM4A ')])), true);
  assert.equal(await isMediaFile(new Blob([new Uint8Array([0, 7, 0, 9])], { type: 'audio/x-desconhecido' })), true);
  assert.equal(await isMediaFile(new Blob(['1\n00:00:01,000 --> 00:00:02,000\nOi\n'], { type: 'audio/mpeg' })), false);
});
