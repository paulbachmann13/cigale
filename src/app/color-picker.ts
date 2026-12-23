/**
 * Nuancier : choisir exactement une couleur (carré saturation / luminosité, teinte, code « #RRGGBB », dernières couleurs).
 * Fait maison plutôt que `<input type="color">` : même apparence sur Mac, Windows et iPad.
 * La couleur s'applique en validant ou en cliquant ailleurs ; Échap annule.
 */
import { COLORS, type Rgb, rgbToCss } from '../data/annotations';
import { type Hsv, hexToRgb, hsvToRgb, rgbToHex, rgbToHsv, sameColor } from '../data/color';
import { t } from '../i18n/fr';
import { h } from './dom';
import { loadSettings, saveSettings } from './settings';

const MAX_RECENT = 8;
let current: { anchor: HTMLElement; close: (apply: boolean) => void } | null = null;

export const isPreset = (c: Rgb): boolean => COLORS.some((p) => sameColor(p.rgb, c));

/** Bouton « Autre couleur… » (arc-en-ciel) ; son centre montre la couleur en cours quand elle n'est pas dans les pastilles. */
export function syncCustomButton(b: HTMLButtonElement, color: Rgb): void {
  const custom = !isPreset(color);
  b.classList.toggle('on', custom);
  if (custom) b.style.setProperty('--c', rgbToCss(color));
  else b.style.removeProperty('--c');
}

export function openColorPicker(anchor: HTMLElement, initial: Rgb, onPick: (c: Rgb) => void): void {
  if (current) {
    const same = current.anchor === anchor;
    current.close(true);
    if (same) return; // deuxième clic sur le bouton : on referme
  }
  let hsv: Hsv = rgbToHsv(initial);
  let rgb: Rgb = initial;
  let touched = false;

  const knob = h('span', { class: 'cp-knob' });
  const area = h('div', { class: 'cp-area', id: 'cp-area', tabindex: '0', role: 'group', 'aria-label': t.color.area }, knob);
  const hue = h('input', { type: 'range', class: 'cp-hue', id: 'cp-hue', min: '0', max: '359', step: '1', 'aria-label': t.color.hue });
  const sample = h('span', { class: 'cp-sample' });
  const hex = h('input', { type: 'text', class: 'cp-hex', id: 'cp-hex', maxlength: '7', spellcheck: 'false', autocomplete: 'off', 'aria-label': t.color.hex, title: t.color.hex });
  const ok = h('button', { type: 'button', class: 'primary', id: 'cp-ok', onclick: () => ((touched = true), close(true)) }, t.color.use);

  const paint = (keepHex = false) => {
    area.style.setProperty('--hue', rgbToCss(hsvToRgb([hsv[0], 1, 1])));
    knob.style.left = `${hsv[1] * 100}%`;
    knob.style.top = `${(1 - hsv[2]) * 100}%`;
    knob.style.background = sample.style.background = rgbToCss(rgb);
    hue.value = String(Math.round(hsv[0]) % 360);
    if (!keepHex) {
      hex.value = rgbToHex(rgb);
      hex.classList.remove('bad');
    }
  };
  const setHsv = (next: Hsv) => {
    touched = true;
    hsv = next;
    rgb = hsvToRgb(hsv);
    paint();
  };
  const unit = (v: number) => Math.min(1, Math.max(0, v));

  area.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    area.focus({ preventScroll: true });
    try {
      area.setPointerCapture(e.pointerId);
    } catch {
      /* pointeur déjà terminé */
    }
    const pick = (ev: PointerEvent) => {
      const r = area.getBoundingClientRect();
      setHsv([hsv[0], unit((ev.clientX - r.left) / r.width), 1 - unit((ev.clientY - r.top) / r.height)]);
    };
    const end = () => {
      area.removeEventListener('pointermove', pick);
      area.removeEventListener('pointerup', end);
      area.removeEventListener('pointercancel', end);
    };
    pick(e);
    area.addEventListener('pointermove', pick);
    area.addEventListener('pointerup', end);
    area.addEventListener('pointercancel', end);
  });
  area.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, 0.02], ArrowDown: [0, -0.02] }[e.key];
    if (!d) return;
    e.preventDefault();
    setHsv([hsv[0], unit(hsv[1] + d[0]), unit(hsv[2] + d[1])]);
  });
  hue.addEventListener('input', () => {
    // sur un gris ou un noir, changer la teinte ne se verrait pas : on part d'une couleur vive
    const dull = hsv[1] < 0.05 || hsv[2] < 0.05;
    setHsv([Number(hue.value), dull ? 0.85 : hsv[1], dull ? 0.85 : hsv[2]]);
  });
  hex.addEventListener('input', () => {
    const c = hexToRgb(hex.value);
    hex.classList.toggle('bad', !c);
    if (!c) return;
    touched = true;
    rgb = c;
    hsv = rgbToHsv(c);
    paint(true);
  });

  const recents = loadSettings().recentColors;
  const el = h(
    'div',
    { class: 'color-picker', id: 'color-picker', role: 'dialog', 'aria-label': t.color.title },
    area,
    hue,
    h('div', { class: 'cp-row' }, sample, hex, ok),
    recents.length
      ? h(
          'div',
          { class: 'cp-recents' },
          h('span', { class: 'cp-label' }, t.color.recent),
          ...recents.map((c) => {
            const b = h('button', { type: 'button', class: 'swatch', title: rgbToHex(c), 'aria-label': rgbToHex(c), onclick: () => ((rgb = c), (touched = true), close(true)) });
            b.style.background = rgbToCss(c);
            return b;
          }),
        )
      : null,
  );
  document.body.append(el);
  paint();
  const a = anchor.getBoundingClientRect();
  const { width, height } = el.getBoundingClientRect();
  const below = a.bottom + 8 + height <= window.innerHeight - 4;
  el.style.left = `${Math.max(4, Math.min(a.left + a.width / 2 - width / 2, window.innerWidth - width - 4))}px`;
  el.style.top = `${Math.max(4, below ? a.bottom + 8 : a.top - 8 - height)}px`;

  const away = (e: Event) => {
    const n = e.target as Node;
    if (!el.contains(n) && !anchor.contains(n)) close(true); // avant que le trait suivant ne commence : il a déjà la bonne couleur
  };
  el.addEventListener('keydown', (e) => {
    if (!e.metaKey && !e.ctrlKey) e.stopPropagation(); // ⌘S, ⌘Z… restent actifs ; les lettres tapées ici ne déclenchent rien
    if (e.key === 'Escape') close(false);
    else if (e.key === 'Enter' && e.target !== ok && !(e.target instanceof HTMLButtonElement)) close(true);
  });
  function close(apply: boolean) {
    if (current?.close !== close) return;
    current = null;
    document.removeEventListener('pointerdown', away, true);
    el.remove();
    if (!apply || !touched) return;
    if (!isPreset(rgb)) {
      const s = loadSettings();
      saveSettings({ ...s, recentColors: [rgb, ...s.recentColors.filter((c) => !sameColor(c, rgb))].slice(0, MAX_RECENT) });
    }
    onPick(rgb);
  }
  current = { anchor, close };
  document.addEventListener('pointerdown', away, true);
  area.focus({ preventScroll: true });
}
