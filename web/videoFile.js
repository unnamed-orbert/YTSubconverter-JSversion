// Reconhece arquivos de vídeo soltos/escolhidos junto com as legendas, para irem para o fundo do preview.
// Como as legendas, o vídeo é reconhecido pelo conteúdo (assinatura dos primeiros bytes); o tipo informado pelo
// navegador só vale quando os bytes não dizem nada (formato que não está na lista abaixo).

/**
 * O começo do arquivo é de um contêiner de vídeo conhecido?
 * @param {Uint8Array} b primeiros bytes do arquivo (64 bastam; 400 para reconhecer MPEG-TS)
 */
export function looksLikeVideo(b) {
  const ascii = (at, s) => [...s].every((c, i) => b[at + i] === c.charCodeAt(0));
  if (b.length >= 12 && ascii(4, 'ftyp')) return true; // MP4, MOV, M4V, 3GP
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return true; // MKV, WebM
  if (b.length >= 12 && ascii(0, 'RIFF') && ascii(8, 'AVI ')) return true; // AVI
  if (b.length >= 3 && ascii(0, 'FLV')) return true;
  if (b.length >= 16 && b[0] === 0x30 && b[1] === 0x26 && b[2] === 0xb2 && b[3] === 0x75) return true; // WMV/ASF
  if (b.length >= 4 && ascii(0, 'OggS')) return true; // OGV
  if (b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && (b[3] === 0xba || b[3] === 0xb3)) return true; // MPEG-PS
  if (b.length >= 377 && b[0] === 0x47 && b[188] === 0x47 && b[376] === 0x47) return true; // MPEG-TS
  return false;
}

/** Bytes que parecem texto (legenda): sem byte nulo nem controle estranho. */
function looksLikeText(b) {
  for (const x of b) if (x === 0 || (x < 9) || (x > 13 && x < 32 && x !== 27)) return false;
  return true;
}

/**
 * O arquivo é um vídeo? Pelo conteúdo primeiro; o tipo "video/*" do navegador só conta se o arquivo não for texto
 * (um .ts de texto não vira vídeo, nem um vídeo renomeado para .srt vira legenda).
 * @param {Blob & {type?: string}} file
 */
export async function isVideoFile(file) {
  const head = new Uint8Array(await file.slice(0, 400).arrayBuffer());
  if (looksLikeVideo(head)) return true;
  return /^video\//i.test(file.type || '') && !looksLikeText(head);
}
