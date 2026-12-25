import { expect, test } from '@playwright/test';
import { gotoHome, openPdf, waitFirstPage, withoutFilePickers } from './helpers';

test.beforeEach(async ({ page }) => {
  await withoutFilePickers(page);
  await gotoHome(page);
  await openPdf(page, 'simple-3p.pdf');
  await waitFirstPage(page);
});

const fileMenu = async (page: import('@playwright/test').Page, id: string) => {
  await page.click('#file-menu');
  await page.click(`[data-id="${id}"]`);
};

test('fermer tous les documents ; « Annuler » garde le document modifié', async ({ page }) => {
  await openPdf(page, 'simple-3p.pdf');
  const count = () => page.evaluate(() => (window as unknown as { cigale: { app: { sessions: unknown[] } } }).cigale.app.sessions.length);
  await expect.poll(count).toBe(2);
  await page.click('#btn-rot-right');
  await expect(page.locator('#btn-undo')).toBeEnabled();
  await fileMenu(page, 'close-all');
  await expect(page.locator('dialog[open]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(count).toBe(1); // l'autre, sans modification, s'est fermé
});

test('nouvelle fenêtre : un accueil à part, sans proposer le travail ouvert dans la première', async ({ page }) => {
  await page.click('#btn-rot-right');
  await page.waitForTimeout(3000); // la copie de secours est écrite
  const [other] = await Promise.all([page.waitForEvent('popup'), fileMenu(page, 'new-window')]);
  await expect(other.locator('#drafts-list #no-drafts')).toBeVisible();
  await page.close();
  await other.reload();
  await expect(other.locator('#drafts-list [data-draft]')).toHaveCount(1); // fermée sans enregistrer : on peut reprendre
});

test('un travail repris ailleurs entre-temps n’est ni rouvert ni supprimé', async ({ page, context }) => {
  await page.click('#btn-rot-right');
  await page.waitForTimeout(3000);
  await page.close();
  const a = await context.newPage();
  const b = await context.newPage();
  for (const p of [a, b]) await gotoHome(p);
  await a.click('[data-resume]');
  await expect(a.locator('#btn-rot-right')).toBeEnabled();
  await waitFirstPage(a);
  await b.click('[data-discard]');
  await expect(b.locator('#toast')).toContainText('autre fenêtre');
  await expect(b.locator('#drafts-list #no-drafts')).toBeVisible();
});
