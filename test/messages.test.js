import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MESSAGES_PT, formatMessage, MessageError } from '../src/messages.js';
import { MESSAGES } from '../web/messages.i18n.js';
import { loadDocument } from '../src/convert.js';

const params = (text) => (text.match(/\{\w+\}/g) ?? []).sort();

test('mensagens de src/: todo idioma da página tem as mesmas chaves e os mesmos parâmetros', () => {
  for (const lang of ['en', 'es', 'fr']) {
    assert.deepEqual(Object.keys(MESSAGES[lang]).sort(), Object.keys(MESSAGES_PT).sort(), lang);
    for (const key of Object.keys(MESSAGES_PT)) assert.deepEqual(params(MESSAGES[lang][key]), params(MESSAGES_PT[key]), `${lang}.${key}`);
  }
});

test('MessageError: texto em português (linha de comando) e chave para a página traduzir, também aninhada', () => {
  const inner = new MessageError('xmlMismatchedClose', { name: 'p', closing: 'div' });
  const err = new MessageError('errTtmlInvalid', { detail: { key: inner.i18nKey, params: inner.i18nParams } });
  assert.equal(err.message, 'TTML inválido: esperado </p>, encontrado </div>');
  assert.equal(err.i18nKey, 'errTtmlInvalid');
  assert.equal(formatMessage({ key: err.i18nKey, params: err.i18nParams }, (k) => MESSAGES.en[k]), 'Invalid TTML: expected </p>, found </div>');
});

test('erro de leitura de verdade: TTML com XML quebrado traz a mensagem traduzível', async () => {
  const bad = '<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p begin="0s" end="1s">a</div></body></tt>';
  await assert.rejects(loadDocument('x.ttml', bad), (err) => {
    assert.equal(err.i18nKey, 'errTtmlInvalid');
    assert.match(err.message, /^TTML inválido: XML inválido \(linha 1, coluna \d+\): esperado <\/p>, encontrado <\/div>$/);
    assert.match(formatMessage({ key: err.i18nKey, params: err.i18nParams }, (k) => MESSAGES.en[k]), /^Invalid TTML: Invalid XML \(line 1, column \d+\): expected <\/p>, found <\/div>$/);
    return true;
  });
});
