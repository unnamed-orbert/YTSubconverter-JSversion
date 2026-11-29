// Grupos recolhíveis das opções da conversão (<details class="opt-group">).
// Cada grupo lembra se estava aberto e mostra no título quantas opções estão fora do padrão,
// para nada ficar ligado escondido num grupo fechado.
import { onLanguageChange, setText } from './i18n.js';

const STORAGE_KEY = 'ytsubconverter.optionGroups';

function loadState() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // armazenamento bloqueado: segue sem lembrar
  }
}

/** A opção está diferente do valor que vem no HTML? */
function isChanged(el) {
  if (el.type === 'checkbox') return el.checked !== el.defaultChecked;
  if (el.tagName === 'SELECT') return [...el.options].some((o) => o.selected !== o.defaultSelected);
  return el.value !== el.defaultValue;
}

/** Liga os grupos dentro de root. */
export function initOptionGroups(root = document) {
  const groups = [...root.querySelectorAll('details.opt-group')];
  const state = loadState();
  const update = (group) => {
    const n = [...group.querySelectorAll('input, select')].filter(isChanged).length;
    const badge = group.querySelector('.group-count');
    if (n) setText(badge, 'groupActive', { n });
    else {
      delete badge.dataset.i18n;
      badge.textContent = '';
    }
    badge.hidden = n === 0;
  };
  for (const group of groups) {
    const name = group.dataset.group;
    if (name in state) group.open = !!state[name];
    group.addEventListener('toggle', () => {
      state[name] = group.open;
      saveState(state);
    });
    group.addEventListener('change', () => update(group));
    group.addEventListener('input', () => update(group));
    update(group);
  }
  // O navegador pode restaurar valores do formulário depois do carregamento.
  window.addEventListener('pageshow', () => groups.forEach(update));
  onLanguageChange(() => groups.forEach(update));
}
