/** « Pivoter des pages » : on dit lesquelles et dans quel sens (comme « Rotation des pages » d'Acrobat). */
import { alternatePages } from '../data/page-order';
import { parseRanges, rangesToIndices } from '../data/page-ranges';
import { fmt, plural, t } from '../i18n/fr';
import { modal } from './dialogs';
import { h, toast } from './dom';
import type { Editing } from './editing';
import type { Session } from './session';

/** Pivote exactement ces pages, et dit ce qui a été fait (avec « Annuler »). */
export async function rotateAndTell(s: Session, editing: Editing, pages: number[], delta: 90 | -90 | 180): Promise<void> {
  if (!(await editing.rotatePages(s, pages, delta))) return;
  const done = pages.length === 1 ? fmt(t.rotate.doneOne, { n: pages[0] + 1 }) : plural(pages.length, t.rotate.done);
  toast(done, { label: t.pages.undo, run: () => void editing.undo(s) });
}

export function openRotateDialog(s: Session, editing: Editing): void {
  const count = s.view.pageCount;
  const current = Math.min(Math.max(s.view.page - 1, 0), count - 1);
  const all = Array.from({ length: count }, (_, i) => i);
  const choices: [string, string, () => number[] | null][] = [['current', fmt(t.rotate.current, { n: current + 1 }), () => [current]]];
  const selection = [...s.selection];
  if (selection.length > 1) choices.push(['selection', fmt(t.rotate.selection, { n: selection.length }), () => selection]);
  choices.push(['all', fmt(t.rotate.all, { n: count }), () => all]);
  if (count > 1) {
    choices.push(['odd', t.rotate.odd, () => alternatePages(count, 'odd')]);
    choices.push(['even', t.rotate.even, () => alternatePages(count, 'even')]);
    choices.push(['range', t.rotate.range, () => {
      const r = parseRanges(range.value, count);
      return r.ok ? [...new Set(rangesToIndices(r.ranges))].sort((a, b) => a - b) : null;
    }]);
  }
  const which = h('select', { id: 'rotate-which' }, ...choices.map(([value, label]) => h('option', { value }, label))) as HTMLSelectElement;
  const range = h('input', { type: 'text', id: 'rotate-range', placeholder: t.rotate.rangeHint, 'aria-label': t.rotate.range, autocomplete: 'off' }) as HTMLInputElement;
  const way = h('select', { id: 'rotate-way' }, h('option', { value: '90' }, t.rotate.right), h('option', { value: '-90' }, t.rotate.left), h('option', { value: '180' }, t.rotate.half)) as HTMLSelectElement;
  const pages = () => choices.find(([value]) => value === which.value)![2]();
  const summary = h('p', { class: 'hint', id: 'rotate-summary' });
  const go = h('button', { type: 'button', id: 'rotate-go', class: 'primary' }, t.rotate.go) as HTMLButtonElement;
  const describe = () => {
    range.hidden = which.value !== 'range';
    const chosen = pages();
    go.disabled = !chosen?.length;
    summary.textContent = chosen ? plural(chosen.length, t.rotate.summary) : fmt(t.rotate.badRange, { n: count });
  };
  which.onchange = () => (describe(), !range.hidden && range.focus());
  range.oninput = describe;
  describe();
  modal((close) => {
    go.onclick = () => {
      const chosen = pages();
      if (!chosen?.length) return;
      close();
      void rotateAndTell(s, editing, chosen, Number(way.value) as 90 | -90 | 180);
    };
    range.onkeydown = (e) => e.key === 'Enter' && (e.preventDefault(), go.click());
    return [
      h('h2', {}, t.rotate.title),
      h('label', { class: 'form-row' }, t.rotate.which, which),
      range,
      h('label', { class: 'form-row' }, t.rotate.way, way),
      summary,
      h('div', { class: 'dialog-actions' }, h('button', { type: 'button', id: 'rotate-cancel', onclick: close }, t.docTools.cancel), go),
    ];
  }).id = 'dialog-rotate';
}
