import { h } from './dom';
import type { MenuItem } from './menu';
import { t } from '../i18n/fr';

/** Palette de commandes (⌘K / Ctrl+K) : recherche dans les commandes et les exécute. */

let opened: HTMLElement | null = null;

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');

/** Filtre : chaque mot tapé doit figurer dans le libellé ; ceux qui commencent par la requête passent en premier. */
function filterItems(items: MenuItem[], query: string): MenuItem[] {
  const q = norm(query).trim();
  if (!q) return items;
  const words = q.split(/\s+/);
  const hits = items.filter((it) => {
    const label = norm(it.label);
    return words.every((w) => label.includes(w));
  });
  const starts = (it: MenuItem) => norm(it.label).startsWith(q);
  return [...hits.filter(starts), ...hits.filter((it) => !starts(it))];
}

export function openPalette(items: MenuItem[]): void {
  if (opened) return;
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const available = items.filter((it) => !it.disabled);

  const input = h('input', {
    id: 'palette-input',
    type: 'text',
    role: 'combobox',
    'aria-expanded': 'true',
    'aria-controls': 'palette-list',
    'aria-autocomplete': 'list',
    'aria-activedescendant': '',
    autocomplete: 'off',
    placeholder: t.docTools.palettePlaceholder,
  });
  const list = h('ul', { id: 'palette-list', role: 'listbox', class: 'palette-list' });
  const dialog = h(
    'div',
    { id: 'command-palette', class: 'palette', role: 'dialog', 'aria-modal': 'true', 'aria-label': t.docTools.palette },
    input,
    list,
  );
  const overlay = h('div', { class: 'palette-backdrop' }, dialog);

  let shown: MenuItem[] = [];
  let active = 0;

  const paint = () => {
    list.replaceChildren();
    if (shown.length === 0) {
      input.removeAttribute('aria-activedescendant');
      list.append(h('li', { role: 'presentation', class: 'palette-empty', 'aria-disabled': 'true' }, t.docTools.paletteEmpty));
      return;
    }
    shown.forEach((it, i) => {
      const isActive = i === active;
      list.append(
        h(
          'li',
          {
            id: `palette-opt-${it.id}`,
            role: 'option',
            class: isActive ? 'palette-opt active' : 'palette-opt',
            'aria-selected': String(isActive),
            onmousemove: () => setActive(i),
            onclick: () => choose(it),
          },
          h('span', {}, it.label),
          it.shortcut ? h('kbd', {}, it.shortcut) : null,
        ),
      );
    });
    const cur = shown[active];
    input.setAttribute('aria-activedescendant', cur ? `palette-opt-${cur.id}` : '');
    list.querySelector<HTMLElement>('.active')?.scrollIntoView?.({ block: 'nearest' });
  };

  const setActive = (i: number) => {
    active = i;
    paint();
  };

  const close = () => {
    dialog.removeEventListener('keydown', onKey);
    overlay.remove();
    opened = null;
    if (previous && previous.isConnected) previous.focus();
  };

  const choose = (it: MenuItem) => {
    close();
    it.run();
  };

  const onKey = (e: KeyboardEvent) => {
    const n = shown.length;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'ArrowDown' && n > 0) {
      e.preventDefault();
      setActive((active + 1) % n);
    } else if (e.key === 'ArrowUp' && n > 0) {
      e.preventDefault();
      setActive((active - 1 + n) % n);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const cur = shown[active];
      if (cur) choose(cur);
    }
  };

  input.addEventListener('input', () => {
    shown = filterItems(available, input.value);
    active = 0;
    paint();
  });
  dialog.addEventListener('keydown', onKey);
  overlay.addEventListener('pointerdown', (e) => {
    if (e.target === overlay) close();
  });

  opened = overlay;
  shown = available;
  document.body.append(overlay);
  paint();
  input.focus();
}
