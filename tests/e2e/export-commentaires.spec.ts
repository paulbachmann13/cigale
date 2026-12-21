import { type Page, expect, test } from '@playwright/test';
import { PDFDocument, PDFHexString, PDFName } from '@cantoo/pdf-lib';
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { gotoHome, openPdf, waitFirstPage, withoutFilePickers } from './helpers';

test.beforeEach(async ({ page }) => {
  await withoutFilePickers(page);
  await gotoHome(page);
});

/** PDF de 2 pages : un surlignage (Marie) et une note (sans auteur) sur la page 1, un rectangle sans texte sur la page 2. */
async function commentedPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const p1 = doc.addPage([595, 842]);
  const p2 = doc.addPage([595, 842]);
  const ctx = doc.context;
  const hl = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Highlight', Rect: [50, 700, 200, 720], QuadPoints: [50, 720, 200, 720, 50, 700, 200, 700], C: [1, 1, 0], T: PDFHexString.fromText('Marie'), Contents: PDFHexString.fromText('À relire') }));
  const note = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [300, 400, 320, 420], C: [1, 0.85, 0.2], Contents: PDFHexString.fromText('Vérifier le chiffre') }));
  const sq = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Square', Rect: [100, 100, 200, 160], C: [1, 0, 0] }));
  p1.node.set(PDFName.of('Annots'), ctx.obj([hl, note]));
  p2.node.set(PDFName.of('Annots'), ctx.obj([sq]));
  return Buffer.from(await doc.save());
}

const openCommented = async (page: Page, name = 'rapport.pdf') => {
  await page.locator('#file-input').setInputFiles({ name, mimeType: 'application/pdf', buffer: await commentedPdf() });
  await page.waitForSelector(`.tab.doc-tab.active .tab-label:has-text("${name}")`);
  await waitFirstPage(page);
  await page.click('#panel-tab-comments');
  await expect(page.locator('.comment')).toHaveCount(3);
};

/** La boîte propose Word d'abord ; ici on choisit le Markdown. */
const chooseMarkdown = async (page: Page) => {
  await page.selectOption('#comments-format', 'md');
  await page.click('#comments-go');
};

const expectMarkdown = async (download: import('@playwright/test').Download) => {
  // WebKit sous Linux remplace les espaces du nom proposé par des « _ »
  expect(download.suggestedFilename()).toMatch(/^rapport[ _]-[ _]commentaires\.md$/);
  const md = readFileSync((await download.path())!, 'utf8');
  expect(md).toBe(
    ['# Commentaires — rapport.pdf', '', '## Page 1', '', '- **Surlignage** — Marie : À relire', '- **Note** : Vérifier le chiffre', '', '## Page 2', '', '- **Rectangle**', ''].join('\n'),
  );
};

test('bouton du panneau Commentaires : fichier Markdown groupé par page', async ({ page }) => {
  await openCommented(page);
  const download = page.waitForEvent('download');
  await page.click('#comments-export');
  await chooseMarkdown(page);
  await expectMarkdown(await download);
});

test('menu Fichier et palette ⌘K proposent la même commande', async ({ page }) => {
  await openCommented(page);
  let download = page.waitForEvent('download');
  await page.click('#file-menu');
  await page.locator('#file-menu-list [data-id="export-comments"]').click();
  await chooseMarkdown(page);
  await expectMarkdown(await download);

  download = page.waitForEvent('download');
  await page.keyboard.press('ControlOrMeta+k');
  await page.locator('#palette-input').fill('exporter les comm');
  await expect(page.locator('#palette-list [role="option"]').first()).toHaveAttribute('id', 'palette-opt-export-comments');
  await page.keyboard.press('Enter');
  await chooseMarkdown(page);
  await expectMarkdown(await download);
});

test('par défaut : un document Word', async ({ page }) => {
  await openCommented(page);
  await page.click('#comments-export');
  const download = page.waitForEvent('download');
  await page.click('#comments-go');
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/commentaires\.docx$/);
  const doc = strFromU8(unzipSync(readFileSync((await file.path())!))['word/document.xml']);
  for (const text of ['Page 1', 'Surlignage', 'Marie : À relire', 'Vérifier le chiffre', 'Page 2', 'Rectangle']) expect(doc).toContain(text);
});

test('aucun commentaire : message clair, aucun fichier créé', async ({ page }) => {
  await openPdf(page, 'simple-3p.pdf');
  await waitFirstPage(page);
  await page.click('#panel-tab-comments');
  let downloaded = false;
  page.on('download', () => (downloaded = true));
  await page.click('#comments-export');
  await expect(page.locator('#toast')).toContainText('Aucun commentaire à exporter');
  await page.waitForTimeout(500);
  expect(downloaded).toBe(false);
});
