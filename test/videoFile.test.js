import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeVideo, isVideoFile } from '../web/videoFile.js';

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

test('isVideoFile: conteúdo vale mais que o tipo', async () => {
  const mp4 = new Blob([bytes([0, 0, 0, 0x18], 'ftypmp42')]);
  assert.equal(await isVideoFile(mp4), true); // sem tipo (sem extensão)
  const srtAsVideo = new Blob(['1\n00:00:01,000 --> 00:00:02,000\nOi\n'], { type: 'video/mp2t' });
  assert.equal(await isVideoFile(srtAsVideo), false); // texto com tipo de vídeo (ex.: .ts)
  const unknownVideo = new Blob([new Uint8Array([0, 1, 2, 3, 0, 0, 9])], { type: 'video/x-desconhecido' });
  assert.equal(await isVideoFile(unknownVideo), true);
  const srt = new Blob(['1\n00:00:01,000 --> 00:00:02,000\nOi\n'], { type: 'application/x-subrip' });
  assert.equal(await isVideoFile(srt), false);
});
