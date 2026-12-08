/** Export des commentaires en Markdown : logique pure (les libellés français sont fournis par l'appelant). */
import type { Annot } from './annotations';

export interface CommentsMarkdownLabels {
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

const entry = (a: Annot, label: CommentsMarkdownLabels, indent: string, reply: boolean) => {
  const head = [reply ? `*${label.reply}*` : `**${label.kind(a)}**`, a.author.trim() ? `— ${oneLine(a.author)}` : ''].filter(Boolean).join(' ');
  const text = a.contents.trim();
  return `${indent}- ${head}${text ? ` : ${body(text, `${indent}  `)}` : ''}`;
};

/** Le texte Markdown des commentaires, groupés par page (du haut vers le bas), réponses sous leur commentaire. Chaîne vide s'il n'y en a aucun. */
export function commentsMarkdown(annots: Annot[], label: CommentsMarkdownLabels): string {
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
  if (top.length === 0) return '';
  const repliesOf = (id: string) => annots.filter((a) => a.replyTo === id);
  const out = [`# ${oneLine(label.title)}`];
  let page = -1;
  for (const a of [...top].sort((x, y) => x.page - y.page || y.rect[3] - x.rect[3])) {
    if (a.page !== page) {
      page = a.page;
      out.push('', `## ${label.page(page + 1)}`, '');
    }
    out.push(entry(a, label, '', false));
    // les réponses à une réponse suivent, au même niveau (aucune n'est perdue)
    const queue = repliesOf(a.id).filter((r) => r !== a);
    for (let i = 0; i < queue.length; i++) {
      out.push(entry(queue[i]!, label, '  ', true));
      queue.splice(i + 1, 0, ...repliesOf(queue[i]!.id).filter((r) => r !== a && !queue.includes(r)));
    }
  }
  return `${out.join('\n')}\n`;
}
