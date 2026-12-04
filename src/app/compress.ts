import { fmt, t } from '../i18n/fr';
import { compressOp } from '../pdf/ops-client';
import type { CompressLevel, CompressResult } from '../pdf/compress-ops';
import { modal, showMessage } from './dialogs';
import { h, toast } from './dom';
import type { Editing } from './editing';
import type { Session } from './session';

/** « 12,3 Mo », « 850 Ko » : tailles lisibles, à la française. */
export function formatSize(bytes: number): string {
  const nf = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  return bytes >= 1024 * 1024 ? `${nf(bytes / 1024 / 1024)} Mo` : `${nf(Math.max(1, Math.round(bytes / 1024)))} Ko`;
}

export function openCompressDialog(s: Session, editing: Editing, busy: (text: string, onCancel: () => void) => void, idle: () => void): void {
  const levels: [CompressLevel, string][] = [
    ['strong', t.docTools.compressStrong],
    ['balanced', t.docTools.compressBalanced],
    ['light', t.docTools.compressLight],
  ];
  const radios = levels.map(([value, label]) => {
    const input = h('input', { type: 'radio', name: 'compress-level', value, id: `compress-${value}`, checked: value === 'balanced' });
    return { input, el: h('label', { class: 'check' }, input, label) };
  });
  modal((close) => [
    h('h2', {}, t.docTools.compressTitle),
    h('p', { class: 'hint' }, t.docTools.compressHint),
    h('fieldset', { class: 'form-col' }, h('legend', {}, t.docTools.compressQuality), ...radios.map((r) => r.el)),
    h(
      'div',
      { class: 'dialog-actions' },
      h('button', { type: 'button', id: 'tool-cancel', onclick: close }, t.docTools.cancel),
      h(
        'button',
        {
          type: 'button',
          id: 'tool-apply',
          class: 'primary',
          onclick: () => {
            const level = (radios.find((r) => r.input.checked)?.input.value ?? 'balanced') as CompressLevel;
            close();
            void compress(s, editing, level, busy, idle);
          },
        },
        t.docTools.compressGo,
      ),
    ),
  ]).id = 'dialog-compress';
}

async function compress(s: Session, editing: Editing, level: CompressLevel, busy: (text: string, onCancel: () => void) => void, idle: () => void): Promise<void> {
  // 1. le document à jour (saisie de formulaire, encre) puis un essai : si rien n'est gagné, aucune étape d'annulation inutile
  if (!(await editing.settleView(s))) return;
  const source = s.history.current;
  const handle = compressOp(source, level, s.password, s.view.pageCount);
  let cancelled = false;
  busy(t.docTools.compressWorking, () => {
    cancelled = true;
    handle.cancel();
  });
  let result: CompressResult;
  try {
    result = await handle.promise;
  } catch (err) {
    idle();
    if (cancelled) return toast(t.busy.cancelled);
    return showMessage(t.editErrors.title, String(err instanceof Error ? err.message : err));
  }
  idle();
  if (cancelled) return toast(t.busy.cancelled); // annulé pendant le calcul : on n'applique pas le résultat
  if (!result.changed) return toast(fmt(t.docTools.compressNoGain, { size: formatSize(result.before) }));
  // 2. on adopte le résultat (recalculé seulement si le document a changé entre-temps)
  const final = await editing.compress(s, level, source, result);
  if (final) toast(fmt(t.docTools.compressDone, { before: formatSize(final.before), after: formatSize(final.after) }));
}
