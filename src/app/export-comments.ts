/** Exporter les commentaires : un document Word (par défaut) ou un fichier Markdown, groupés par page. */
import { type CommentsLabels, commentsDocx, commentsMarkdown } from '../data/comments-export';
import { sanitizeFileName } from '../data/page-ranges';
import { fmt, t } from '../i18n/fr';
import { modal } from './dialogs';
import { h, toast } from './dom';
import { downloadBytes } from './save';
import type { Session } from './session';

type Format = 'docx' | 'md';

export function openExportCommentsDialog(s: Session): void {
  if (s.annots.length === 0) return toast(t.annot.exportCommentsNone);
  const format = h('select', { id: 'comments-format' }, h('option', { value: 'docx' }, t.docTools.textWord), h('option', { value: 'md' }, t.annot.exportCommentsMarkdown)) as HTMLSelectElement;
  modal((close) => [
    h('h2', {}, t.annot.exportComments),
    h('p', { class: 'hint' }, t.annot.exportCommentsHint),
    h('label', { class: 'form-row' }, t.docTools.exportFormat, format),
    h(
      'div',
      { class: 'dialog-actions' },
      h('button', { type: 'button', id: 'comments-cancel', onclick: close }, t.docTools.cancel),
      h('button', { type: 'button', id: 'comments-go', class: 'primary', onclick: () => (close(), void run(s, format.value as Format)) }, t.annot.exportCommentsGo),
    ),
  ]).id = 'dialog-export-comments';
}

async function run(s: Session, format: Format): Promise<void> {
  const labels: CommentsLabels = {
    title: fmt(t.annot.exportCommentsTitle, { name: s.name }),
    page: (n) => fmt(t.annot.page, { n }),
    kind: (a) => t.annot.kinds[a.kind],
    reply: t.annot.exportCommentsReply,
  };
  const name = `${sanitizeFileName(s.name.replace(/\.pdf$/i, ''))} - commentaires.${format}`;
  try {
    const [bytes, mime] =
      format === 'md'
        ? [new TextEncoder().encode(commentsMarkdown(s.annots, labels)), 'text/markdown;charset=utf-8']
        : [commentsDocx(s.annots, labels), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
    if (await downloadBytes(name, bytes, mime)) toast(fmt(t.annot.exportCommentsDone, { name }));
  } catch (e) {
    toast(fmt(t.annot.exportCommentsFailed, { detail: e instanceof Error ? e.message : String(e) }));
  }
}
