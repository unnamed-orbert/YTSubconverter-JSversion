// Gera as páginas indexáveis da documentação em inglês, espanhol e francês a partir dos
// <article data-lang> de documentacao/index.html, para cada idioma ter URL própria na busca
// (/en/documentation/, /es/documentacion/, /fr/documentation/) em vez de só ?lang=.
// Uso: node documentacao/gerar-paginas-idioma.mjs  (rodar depois de editar a documentação)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'documentacao/index.html'), 'utf8');

const URLS = {
  pt: 'https://petekamusic.com.br/documentacao/',
  en: 'https://petekamusic.com.br/en/documentation/',
  es: 'https://petekamusic.com.br/es/documentacion/',
  fr: 'https://petekamusic.com.br/fr/documentation/',
};
const HREFLANG = { pt: 'pt-BR', en: 'en', es: 'es', fr: 'fr' };

const PAGES = {
  en: {
    dir: 'en/documentation',
    title: 'Documentation · Subtitle converter',
    description: 'How to use the .ass to .ytt YouTube subtitle converter: accepted formats, Aegisub tags (\\c, \\k, \\fad, \\pos, \\move…), options, rate limit and command line.',
    ogTitle: 'Documentation · YouTube subtitle converter',
    backHref: '../../en/',
    back: '← Back to the converter',
    diff: 'Differences from the original',
    theme: 'Theme', themeAuto: 'Automatic', themeLight: 'Light', themeDark: 'Dark', language: 'Language',
    footer: 'JavaScript port of <a href="https://github.com/arcusmaximus/YTSubConverter">YTSubConverter</a>.<br>YTSubConverter JS 1.18.0, based on YTSubConverter 1.6.6.',
  },
  es: {
    dir: 'es/documentacion',
    title: 'Documentación · Conversor de subtítulos',
    description: 'Cómo usar el conversor de subtítulos .ass a .ytt de YouTube: formatos aceptados, etiquetas de Aegisub (\\c, \\k, \\fad, \\pos, \\move…), opciones, límite de tasa y línea de comandos.',
    ogTitle: 'Documentación · Conversor de subtítulos para YouTube',
    backHref: '../../?lang=es',
    back: '← Volver al conversor',
    diff: 'Diferencias con el original',
    theme: 'Tema', themeAuto: 'Automático', themeLight: 'Claro', themeDark: 'Oscuro', language: 'Idioma',
    footer: 'Puerto en JavaScript del <a href="https://github.com/arcusmaximus/YTSubConverter">YTSubConverter</a>.<br>YTSubConverter JS 1.18.0, basado en YTSubConverter 1.6.6.',
  },
  fr: {
    dir: 'fr/documentation',
    title: 'Documentation · Convertisseur de sous-titres',
    description: 'Comment utiliser le convertisseur de sous-titres .ass vers .ytt pour YouTube : formats acceptés, balises Aegisub (\\c, \\k, \\fad, \\pos, \\move…), options, limite de débit et ligne de commande.',
    ogTitle: 'Documentation · Convertisseur de sous-titres pour YouTube',
    backHref: '../../?lang=fr',
    back: '← Retour au convertisseur',
    diff: "Différences avec l'original",
    theme: 'Thème', themeAuto: 'Automatique', themeLight: 'Clair', themeDark: 'Sombre', language: 'Langue',
    footer: 'Portage en JavaScript du <a href="https://github.com/arcusmaximus/YTSubConverter">YTSubConverter</a>.<br>YTSubConverter JS 1.18.0, basé sur YTSubConverter 1.6.6.',
  },
};

const hreflangLinks = [
  ...Object.entries(URLS).map(([lang, url]) => `<link rel="alternate" hreflang="${HREFLANG[lang]}" href="${url}">`),
  `<link rel="alternate" hreflang="x-default" href="${URLS.pt}">`,
].join('\n');

for (const [lang, page] of Object.entries(PAGES)) {
  const match = source.match(new RegExp(`<article data-lang="${lang}"[^>]*>[\\s\\S]*?</article>`));
  if (!match) throw new Error(`article data-lang="${lang}" não encontrado em documentacao/index.html`);
  // A página gerada fica um nível mais fundo: ../ vira ../../, e as diferenças abrem no idioma dela.
  const article = match[0]
    .replace(' hidden>', '>')
    .replaceAll('href="../', 'href="../../')
    .replaceAll('src="../', 'src="../../')
    .replaceAll('../../documentacao/diferencas/"', `../../documentacao/diferencas/?lang=${lang}"`);

  const html = `<!doctype html>
<!-- Página gerada por documentacao/gerar-paginas-idioma.mjs a partir de documentacao/index.html.
     Não editar na mão: editar a documentação e rodar o gerador de novo. -->
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${page.title}</title>
<meta name="description" content="${page.description}">
<link rel="canonical" href="${URLS[lang]}">
${hreflangLinks}
<link rel="icon" href="../../web/favicon.svg" type="image/svg+xml">
<meta property="og:type" content="article">
<meta property="og:site_name" content="YTSubConverter online">
<meta property="og:url" content="${URLS[lang]}">
<meta property="og:title" content="${page.ogTitle}">
<meta property="og:description" content="${page.description}">
<meta property="og:image" content="https://petekamusic.com.br/web/og-image.png">
<meta name="twitter:card" content="summary_large_image">
<script>try{const t=localStorage.getItem('ytsubconverter.theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}</script>
<link rel="stylesheet" href="../../web/style.css">
<link rel="stylesheet" href="../../documentacao/docs.css">
</head>
<body data-page-lang="${lang}">
<main class="docs">
  <div class="topbar">
    <a class="docs-link" href="${page.backHref}" data-i18n="docsBack">${page.back}</a>
    <a class="docs-link" href="../../documentacao/diferencas/?lang=${lang}" data-i18n="diffLink">${page.diff}</a>
    <label class="theme"><span data-i18n="theme">${page.theme}</span>
      <select id="theme">
        <option value="auto" data-i18n="themeAuto">${page.themeAuto}</option>
        <option value="light" data-i18n="themeLight">${page.themeLight}</option>
        <option value="dark" data-i18n="themeDark">${page.themeDark}</option>
      </select>
    </label>
    <label class="lang"><span data-i18n="language">${page.language}</span>
      <select id="lang"></select>
    </label>
  </div>

  ${article}

  <footer data-i18n-html="footer">${page.footer}</footer>
</main>
<script type="module" src="../../documentacao/docs.js"></script>
</body>
</html>
`;

  const out = join(root, page.dir, 'index.html');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html);
  console.log(`${page.dir}/index.html (${html.length} bytes)`);
}
