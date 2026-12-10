import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SmoothClock, embedErrorKey, startFromLink } from '../web/youtubeEmbed.js';

test('startFromLink lê ?t= e &start= dos links do YouTube', () => {
  assert.equal(startFromLink('https://youtu.be/dQw4w9WgXcQ?t=90'), 90);
  assert.equal(startFromLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s'), 90);
  assert.equal(startFromLink('youtube.com/watch?v=dQw4w9WgXcQ&t=1h2m3s'), 3723);
  assert.equal(startFromLink('https://www.youtube.com/embed/dQw4w9WgXcQ?start=42'), 42);
  assert.equal(startFromLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ#t=15s'), 15);
  assert.equal(startFromLink('https://youtu.be/dQw4w9WgXcQ'), null);
  assert.equal(startFromLink('dQw4w9WgXcQ'), null);
});

test('embedErrorKey separa vídeo bloqueado para embed, removido e outros erros', () => {
  assert.equal(embedErrorKey(150), 'ytEmbedBlocked');
  assert.equal(embedErrorKey(101), 'ytEmbedBlocked');
  assert.equal(embedErrorKey(100), 'ytEmbedNotFound');
  assert.equal(embedErrorKey(5), 'ytEmbedError');
});

test('SmoothClock conta o tempo entre as atualizações do player', () => {
  const c = new SmoothClock();
  c.reset(10, 0);
  // O player ainda diz 10 s, mas passaram 100 ms: estimativa anda.
  assert.equal(c.read(10, 1, 100), 10.1);
  assert.equal(c.read(10, 1, 200), 10.2);
  // Valor novo um pouco atrás da estimativa: não volta para trás.
  assert.ok(Math.abs(c.read(10.15, 1, 250) - 10.25) < 1e-9);
  // Pulo grande (seek): confia no player.
  assert.equal(c.read(60, 1, 300), 60);
  assert.ok(Math.abs(c.read(60, 1, 400) - 60.1) < 1e-9);
  // Velocidade 2x.
  c.reset(0, 0);
  assert.equal(c.read(0, 2, 500), 1);
});
