/** « Supprimer une page sur deux » : pour un scan recto/verso aux dos blancs, un export de diapositives en double… */
import { alternatePages } from '../data/page-order';
import { fmt, plural, t } from '../i18n/fr';
import { modal } from './dialogs';
import { h, toast } from './dom';
import type { Editing } from './editing';
import type { Session } from './session';

export function openAlternatePagesDialog(s: Session, editing: Editing): void {
  const count = s.view.pageCount;
  if (count < 2) return toast(t.docTools.alternateOne);
  const which = h('select', { id: 'alternate-which' }, h('option', { value: 'even' }, t.docTools.alternateEven), h('option', { value: 'odd' }, t.docTools.alternateOdd)) as HTMLSelectElement;
  const summary = h('p', { class: 'hint', id: 'alternate-summary' });
  const pages = () => alternatePages(count, which.value as 'even' | 'odd');
  const describe = () => (summary.textContent = fmt(t.docTools.alternateSummary, { removed: pages().length, total: count, left: count - pages().length }));
  which.onchange = describe;
  describe();
  modal((close) => [
    h('h2', {}, t.docTools.alternateTitle),
    h('label', { class: 'form-row' }, t.docTools.alternateWhich, which),
    summary,
    h(
      'div',
      { class: 'dialog-actions' },
      h('button', { type: 'button', id: 'alternate-cancel', onclick: close }, t.docTools.cancel),
      h('button', { type: 'button', id: 'alternate-go', class: 'primary', onclick: () => {
        const chosen = pages();
        close();
        void editing.removePages(s, chosen).then((ok) => ok && toast(plural(chosen.length, t.pages.deleted), { label: t.pages.undo, run: () => void editing.undo(s) }));
      } }, t.docTools.alternateGo),
    ),
  ]).id = 'dialog-alternate';
}
