/** Export des commentaires en Word ou en Markdown : logique pure (les libellés français sont fournis par l'appelant). */
import type { Annot } from './annotations';
import { type DocxParagraph, buildDocx } from './docx';

export interface CommentsLabels {
  /** Titre du fichier (« Commentaires — nom.pdf »). */
  title: string;
  /** « Page {n} » */
  page: (n: number) => string;
  /** Type en français d'une annotation (surlignage, note…). */
  kind: (a: Annot) => string;
  /** Libellé d'une réponse (« Réponse »). */
  reply: string;
}

/** Une ligne de commentaire reste du texte : titre, citation, liste, bloc de code, séparateur. */
const neutral = (line: string) =>
  line
    .replace(/^(\s*)(#{1,6}(?=\s)|>|```|~~~|[*+-](?=\s)|[-=*_](?=[-=*_\s]*$))/, '$1\\$2')
    .replace(/^(\s*\d+)([.)])(\s)/, '$1\\$2$3');

/** Un contenu libre sur une ou plusieurs lignes : retrait des lignes suivantes, marques de liste/titre en début de ligne neutralisées. */
const body = (s: string, indent: string) =>
  s
    .replace(/\r\n?/g, '\n')
    .trim()
    .split('\n')
    .map(neutral)
    .join(`\n${indent}`);

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

const entry = (a: Annot, label: CommentsLabels, indent: string, reply: boolean) => {
  const head = [reply ? `*${label.reply}*` : `**${label.kind(a)}**`, a.author.trim() ? `— ${oneLine(a.author)}` : ''].filter(Boolean).join(' ');
  const text = a.contents.trim();
  return `${indent}- ${head}${text ? ` : ${body(text, `${indent}  `)}` : ''}`;
};

interface Item {
  annot: Annot;
  reply: boolean;
}

/** Les commentaires dans l'ordre de lecture : par page, du haut vers le bas, réponses à la suite de leur commentaire. */
function readingOrder(annots: Annot[]): { page: number; items: Item[] }[] {
  const ids = new Set(annots.map((a) => a.id));
  // une réponse dont le parent a disparu reste visible, comme un commentaire à part entière
  const top = annots.filter((a) => !a.replyTo || !ids.has(a.replyTo));
  // PDF abîmé : des réponses qui se désignent en boucle n'ont pas de racine ; la première en sert, aucune n'est perdue
  const reached = new Set<string>();
  const reach = (a: Annot) => {
    if (reached.has(a.id)) return;
    reached.add(a.id);
    annots.filter((x) => x.replyTo === a.id).forEach(reach);
  };
  top.forEach(reach);
  for (const a of annots)
    if (!reached.has(a.id)) {
      top.push(a);
      reach(a);
    }
  const repliesOf = (id: string) => annots.filter((a) => a.replyTo === id);
  const pages: { page: number; items: Item[] }[] = [];
  for (const a of [...top].sort((x, y) => x.page - y.page || y.rect[3] - x.rect[3])) {
    if (pages[pages.length - 1]?.page !== a.page) pages.push({ page: a.page, items: [] });
    const items = pages[pages.length - 1]!.items;
    items.push({ annot: a, reply: false });
    // les réponses à une réponse suivent, au même niveau (aucune n'est perdue)
    const queue = repliesOf(a.id).filter((r) => r !== a);
    for (let i = 0; i < queue.length; i++) {
      items.push({ annot: queue[i]!, reply: true });
      queue.splice(i + 1, 0, ...repliesOf(queue[i]!.id).filter((r) => r !== a && !queue.includes(r)));
    }
  }
  return pages;
}

/** Le texte Markdown des commentaires, groupés par page. Chaîne vide s'il n'y en a aucun. */
export function commentsMarkdown(annots: Annot[], label: CommentsLabels): string {
  if (annots.length === 0) return '';
  const out = [`# ${oneLine(label.title)}`];
  for (const { page, items } of readingOrder(annots)) {
    out.push('', `## ${label.page(page + 1)}`, '');
    for (const { annot, reply } of items) out.push(entry(annot, label, reply ? '  ' : '', reply));
  }
  return `${out.join('\n')}\n`;
}

/** Le même contenu en document Word. */
export function commentsDocx(annots: Annot[], label: CommentsLabels): Uint8Array {
  const title = oneLine(label.title);
  const paras: DocxParagraph[] = [{ runs: [{ text: title, bold: true, size: 16 }] }];
  for (const { page, items } of readingOrder(annots)) {
    paras.push({ runs: [{ text: label.page(page + 1), bold: true, size: 13 }] });
    for (const { annot, reply } of items) {
      const author = annot.author.trim() ? ` — ${oneLine(annot.author)}` : '';
      const text = annot.contents.replace(/\r\n?/g, '\n').trim();
      paras.push({ indent: reply ? 1 : 0, runs: [{ text: reply ? label.reply : label.kind(annot), bold: !reply, italic: reply }, { text: `${author}${text ? ` : ${text}` : ''}` }] });
    }
  }
  return buildDocx([paras], title);
}
