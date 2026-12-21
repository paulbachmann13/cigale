import { describe, expect, it } from 'vitest';
import type { Annot } from '../../src/data/annotations';
import { strFromU8, unzipSync } from 'fflate';
import { commentsDocx, commentsMarkdown } from '../../src/data/comments-export';
import { t } from '../../src/i18n/fr';

const labels = {
  title: 'Commentaires — essai.pdf',
  page: (n: number) => `Page ${n}`,
  kind: (a: Annot) => t.annot.kinds[a.kind],
  reply: 'Réponse',
};

let n = 0;
const annot = (p: Partial<Annot>): Annot => ({
  id: `${++n} 0`,
  page: 0,
  kind: 'note',
  rect: [10, 10, 30, 30],
  color: [1, 0.9, 0.1],
  fill: null,
  opacity: 1,
  width: 1,
  contents: '',
  author: '',
  date: '',
  foreign: false,
  ...p,
});

describe('export des commentaires en Markdown', () => {
  it('aucun commentaire : chaîne vide (donc aucun fichier)', () => {
    expect(commentsMarkdown([], labels)).toBe('');
  });

  it('groupe par page (numérotée à partir de 1), pages dans l’ordre, du haut vers le bas', () => {
    const md = commentsMarkdown(
      [
        annot({ page: 2, kind: 'rect' }),
        annot({ page: 0, kind: 'note', contents: 'bas', rect: [0, 100, 10, 110] }),
        annot({ page: 0, kind: 'highlight', contents: 'haut', rect: [0, 700, 10, 710] }),
      ],
      labels,
    );
    expect(md).toBe(['# Commentaires — essai.pdf', '', '## Page 1', '', '- **Surlignage** : haut', '- **Note** : bas', '', '## Page 3', '', '- **Rectangle**', ''].join('\n'));
  });

  it('type en français, auteur s’il existe, contenu s’il y en a', () => {
    const md = commentsMarkdown(
      [
        annot({ kind: 'freetext', author: 'Alice', contents: 'À revoir', rect: [0, 500, 1, 600] }),
        annot({ kind: 'ink', rect: [0, 400, 1, 450] }),
        annot({ kind: 'underline', author: '  Bob ', rect: [0, 300, 1, 350] }),
      ],
      labels,
    );
    expect(md).toContain('- **Zone de texte** — Alice : À revoir');
    expect(md).toContain('- **Dessin**\n');
    expect(md).toContain('- **Soulignement** — Bob\n');
    expect(md).not.toContain('Utilisateur');
  });

  it('les réponses sont sous leur commentaire ; une réponse orpheline reste visible', () => {
    const parent = annot({ contents: 'Question' });
    const md = commentsMarkdown(
      [parent, annot({ replyTo: parent.id, author: 'Zoé', contents: 'Oui', rect: [0, 0, 1, 1] }), annot({ replyTo: '999 0', contents: 'Perdue', rect: [0, 0, 1, 1] })],
      labels,
    );
    expect(md).toContain('- **Note** : Question\n  - *Réponse* — Zoé : Oui');
    expect(md).toContain('- **Note** : Perdue');
  });

  it('texte sur plusieurs lignes : retrait conservé, marques de liste ou de titre neutralisées', () => {
    const md = commentsMarkdown([annot({ contents: 'ligne 1\r\n# pas un titre\n- pas une puce' })], labels);
    expect(md).toContain('- **Note** : ligne 1\n  \\# pas un titre\n  \\- pas une puce');
  });

  it('une liste numérotée ou un titre dans un commentaire restent du texte', () => {
    const md = commentsMarkdown([annot({ contents: '1. premier\n2) second\n## titre\n- puce' })], labels);
    expect(md).toContain('1\\. premier');
    expect(md).toContain('2\\) second');
    expect(md).toContain('\\## titre');
    expect(md).toContain('\\- puce');
  });

  it('une réponse à une réponse est exportée aussi', () => {
    const racine = annot({ contents: 'question' });
    const r1 = annot({ contents: 'réponse un', replyTo: racine.id });
    const r2 = annot({ contents: 'réponse deux', replyTo: r1.id });
    const md = commentsMarkdown([racine, r2, r1], labels);
    expect(md.indexOf('réponse un')).toBeGreaterThan(0);
    expect(md.indexOf('réponse deux')).toBeGreaterThan(md.indexOf('réponse un'));
  });

  it('blocs de code, séparateurs, citations et auteur sur deux lignes ne cassent pas le fichier', () => {
    const md = commentsMarkdown([annot({ author: 'Marie\nDupont', contents: 'a\n```\n---\n===\n>cité\n**gras**' })], labels);
    expect(md).toContain('— Marie Dupont');
    for (const attendu of ['\\```', '\\---', '\\===', '\\>cité', '**gras**']) expect(md).toContain(attendu);
  });

  it('réponses qui se désignent en boucle : chacune est exportée une fois', () => {
    const a = annot({ contents: 'alpha' });
    const b = annot({ contents: 'beta', replyTo: a.id });
    a.replyTo = b.id;
    const seul = annot({ contents: 'gamma' });
    seul.replyTo = seul.id;
    const md = commentsMarkdown([a, b, seul], labels);
    for (const mot of ['alpha', 'beta', 'gamma']) expect(md.split(mot)).toHaveLength(2);
  });
});

describe('export des commentaires en Word', () => {
  const xml = (annots: Annot[]) => strFromU8(unzipSync(commentsDocx(annots, labels))['word/document.xml']);
  it('titre, pages, types en gras, réponses en retrait ; texte échappé et retours à la ligne gardés', () => {
    const parent = annot({ kind: 'highlight', author: 'Marie', contents: 'a < b\n& c' });
    const doc = xml([parent, annot({ replyTo: parent.id, contents: 'Oui' })]);
    expect(doc).toContain('Commentaires — essai.pdf');
    expect(doc).toContain('Page 1');
    expect(doc).toContain('<w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Surlignage</w:t>');
    expect(doc).toContain('— Marie : a &lt; b</w:t><w:br/><w:t xml:space="preserve">&amp; c');
    expect(doc).toContain('<w:ind w:left="567"/>');
    expect(doc.indexOf('Oui')).toBeGreaterThan(doc.indexOf('Surlignage'));
  });
});
