// Página de documentação: o conteúdo de cada idioma é um <article data-lang>; o seletor é o mesmo da página
// principal (web/i18n.js), então o idioma escolhido vale para todas as páginas. O título vem de data-title-key no <body>.
// A documentação tem uma URL indexável por idioma (data-page-lang no <body>): trocar o seletor nela
// navega para a URL do idioma escolhido, em vez de só trocar o artigo escondido na mesma página.
import { initI18n, onLanguageChange, t } from '../web/i18n.js';
import { initTheme } from '../web/theme.js';

const DOCS_URLS = {
  pt: '/documentacao/',
  en: '/en/documentation/',
  es: '/es/documentacion/',
  fr: '/fr/documentation/',
};
const pageLang = document.body.dataset.pageLang;

onLanguageChange((lang) => {
  const articles = [...document.querySelectorAll('article[data-lang]')];
  // Página de um idioma só: se o idioma atual não tem artigo aqui, mantém o dela visível.
  const shown = articles.some((article) => article.dataset.lang === lang) ? lang : pageLang;
  for (const article of articles) article.hidden = article.dataset.lang !== shown;
  document.title = t(document.body.dataset.titleKey ?? 'docsTitle');
});
const select = document.getElementById('lang');
initI18n(select);
if (pageLang) {
  select.addEventListener('change', () => {
    if (select.value !== pageLang) location.assign(DOCS_URLS[select.value]);
  });
}
initTheme(document.getElementById('theme'));
