// Mensagens que saem de src/ e aparecem para o usuário (erros de leitura, motivos das tags recuperadas).
// Cada mensagem é uma chave + parâmetros: a linha de comando usa o texto em português daqui, e a página
// (web/i18n.js) traduz pela chave, com os textos em português vindos deste mesmo arquivo.
// Um parâmetro pode ser outra mensagem ({key, params}), traduzida também.

export const MESSAGES_PT = {
  // Erros de leitura e conversão
  errUnknownSubtitleFormat: 'Formato de legenda não reconhecido. Use .srt, .sbv, .ass, .ytt/.srv3, json3, .ttml ou .vtt.',
  errUnsupportedTarget: 'Formato de destino não suportado: {ext}',
  errVttNoHeader: 'VTT inválido: o arquivo não começa com "WEBVTT".',
  errJson3Invalid: 'json3 inválido: {detail}',
  errJson3NoEvents: 'json3 inválido: falta a lista "events".',
  errTtmlInvalid: 'TTML inválido: {detail}',
  errTtmlRoot: 'TTML inválido: a raiz não é <tt>.',
  errTtmlTime: 'TTML inválido: tempo "{value}" não reconhecido.',
  // Leitor de XML (src/util/xml.js)
  xmlError: 'XML inválido (linha {line}, coluna {col}): {detail}',
  xmlExpected: 'esperado "{str}"',
  xmlNameExpected: 'nome esperado',
  xmlUnterminated: '{what} não terminado',
  xmlWhatDeclaration: 'declaração XML',
  xmlWhatLiteral: 'literal',
  xmlWhatComment: 'comentário',
  xmlWhatPi: 'instrução de processamento',
  xmlWhatCdata: 'CDATA',
  xmlDoctypeAfterRoot: 'DOCTYPE depois do elemento raiz',
  xmlMultipleRoots: 'mais de um elemento raiz',
  xmlTextOutsideRoot: 'texto fora do elemento raiz',
  xmlNoRoot: 'elemento raiz ausente',
  xmlDoctypeUnterminated: 'DOCTYPE não terminado',
  xmlDoubleDashInComment: '"--" dentro de comentário',
  xmlDeclarationNotAtStart: 'declaração XML fora do início',
  xmlRefUnterminated: 'referência não terminada',
  xmlBadCharRef: 'referência de caractere inválida &{ref};',
  xmlInvalidCharRef: 'caractere inválido &{ref};',
  xmlUndeclaredEntity: 'entidade não declarada &{ref};',
  xmlAttrValueExpected: 'valor de atributo esperado',
  xmlAttrValueUnterminated: 'valor de atributo não terminado',
  xmlLtInAttr: '"<" em valor de atributo',
  xmlInvalidChar: 'caractere inválido',
  xmlSpaceBetweenAttrs: 'espaço esperado entre atributos',
  xmlDuplicateAttr: 'atributo duplicado "{name}"',
  xmlUndeclaredPrefix: 'prefixo de namespace não declarado "{prefix}"',
  xmlElementNotClosed: 'elemento "{name}" não fechado',
  xmlMismatchedClose: 'esperado </{name}>, encontrado </{closing}>',
  xmlCdataEndInText: '"]]>" em texto',

  // Motivo de cada tag recuperada de um .ytt (src/recover/recoverTags.js), na tabela de debug
  rsnNativeKaraoke: 'karaokê nativo do YouTube: {n} sílabas com início marcado (atributo t); letras não cantadas ficam invisíveis',
  rsnKaraoke: '{n} sílabas mudam de cor em sequência (primeira em {lead} ms)',
  rsnKaraokeGradual: '{n} sílabas mudam de cor em sequência (primeira em {lead} ms), cada uma com transição gradual',
  rsnChroma: 'rastro de {copies} cópias sem sombra em {count} cores ({colors}), deslocadas até {dist} px{timing}',
  rsnChromaIn: ', {in} ms antes do texto aparecer',
  rsnChromaOut: ', {out} ms depois de ele sumir',
  rsnChromaInOut: ', {in} ms antes do texto aparecer, {out} ms depois de ele sumir',
  rsnCursorAfter: 'cursor "{cursor}" logo depois do que já foi cantado em {frames} quadros',
  rsnCursorBefore: 'cursor "{cursor}" antes da sílaba que está sendo cantada em {frames} quadros',
  rsnCursorAfterCycle: 'cursor logo depois do que já foi cantado em {frames} quadros, trocando entre {cursors} a cada ~{interval} ms',
  rsnCursorBeforeCycle: 'cursor antes da sílaba que está sendo cantada em {frames} quadros, trocando entre {cursors} a cada ~{interval} ms',
  rsnGlitch: '{n} sílabas aparecem como um caractere aleatório no primeiro quadro em que são cantadas',
  rsnMove: 'posição anda em linha reta em {frames} quadros',
  rsnFade: 'todas as letras mudam de opacidade juntas: {parts}',
  rsnFadeIn: 'entra em {frames} quadros (opacidade {from} → 100%)',
  rsnFadeOut: 'sai em {frames} quadros (100% → {to})',
  rsnFadeInOut: 'entra em {inFrames} quadros (opacidade {from} → 100%); sai em {outFrames} quadros (100% → {to})',
  rsnShake: 'posição pula sem direção em {frames} quadros (até {rx} px na horizontal e {ry} px na vertical)',
  rsnKaraokeFadeType: 'cada sílaba troca de cor aos poucos, não de uma vez',
  rsnTransformLine: 'todas as letras mudam juntas de {t1} ms a {t2} ms',
  rsnTransformAfterKaraoke: 'depois do karaokê, todas as letras mudam juntas de {t1} ms a {t2} ms',
  rsnTransformChars: 'as letras mudam (cor/opacidade/tamanho) em momentos diferentes: um \\t por trecho',
};

/** Mensagem traduzível: {key, params}. */
export function msg(key, params = {}) {
  return { key, params };
}

/**
 * Texto da mensagem com os textos dados (por padrão, os em português daqui).
 * @param {{key: string, params?: object}} message
 * @param {(key: string) => string | undefined} [lookup]
 */
export function formatMessage(message, lookup = (key) => MESSAGES_PT[key]) {
  const text = lookup(message.key) ?? MESSAGES_PT[message.key] ?? message.key;
  const params = message.params ?? {};
  return text.replace(/\{(\w+)\}/g, (m, name) => {
    if (!(name in params)) return m;
    const v = params[name];
    return v && typeof v === 'object' && 'key' in v ? formatMessage(v, lookup) : String(v);
  });
}

/** Erro com mensagem traduzível: message em português (linha de comando), i18nKey/i18nParams para a página. */
export class MessageError extends Error {
  constructor(key, params = {}) {
    super(formatMessage({ key, params }));
    this.i18nKey = key;
    this.i18nParams = params;
  }
}

/** O erro como parâmetro de outra mensagem: a mensagem traduzível dele, ou o texto como veio. */
export function errorDetail(err) {
  return err?.i18nKey ? msg(err.i18nKey, err.i18nParams) : String(err?.message ?? err);
}
