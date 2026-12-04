// Plano B para vídeos de outros canais: a API oficial só entrega legendas de vídeos que a conta pode editar, e o
// site não consegue buscar a legenda pública do YouTube sozinho (CORS e token anti-robô). Este código roda NA página
// do vídeo, no youtube.com (como favorito ou colado no console): ele reaproveita o endereço que o próprio player usou
// para carregar a legenda (com o token dele), pede a mesma faixa em json3 e salva o arquivo. O json3 traz as cores,
// posições e estilos que o player usa, e o conversor lê esse formato.

/**
 * Código-fonte do script (sem o prefixo javascript:).
 * @param {{notYouTube: string, noCaptions: string, empty: string}} messages textos dos avisos, no idioma da página
 */
export function captionGrabberSource(messages) {
  const M = JSON.stringify(messages);
  return `(async()=>{const M=${M};
if(!/(^|\\.)youtube\\.com$/.test(location.hostname)){alert(M.notYouTube);return}
const urls=performance.getEntriesByType('resource').map(r=>r.name).filter(u=>u.includes('/api/timedtext'));
if(!urls.length){alert(M.noCaptions);return}
const u=new URL(urls[urls.length-1]);u.searchParams.set('fmt','json3');
let t='';try{const r=await fetch(u,{credentials:'include'});if(r.ok)t=await r.text()}catch(e){}
if(!t.trim()){alert(M.empty);return}
const v=u.searchParams.get('v')||new URLSearchParams(location.search).get('v')||'video';
const l=u.searchParams.get('tlang')||u.searchParams.get('lang')||'';
const n=(document.title||'').replace(/^\\(\\d+\\)\\s*/,'').replace(/\\s*-\\s*YouTube$/,'').replace(/[\\\\/:*?"<>|]+/g,' ').trim().slice(0,80)||v;
const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([t],{type:'application/json'}));
a.download=n+(l?' - '+l:'')+'.json3';document.body.append(a);a.click();a.remove();
setTimeout(()=>URL.revokeObjectURL(a.href),60000)})()`;
}

/** O mesmo script como favorito (bookmarklet). */
export function captionGrabberBookmarklet(messages) {
  return `javascript:${encodeURIComponent(captionGrabberSource(messages).replace(/\n/g, ''))}`;
}
