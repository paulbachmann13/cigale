import { expect, test } from '@playwright/test';
import { gotoHome, openPdf, waitFirstPage, withoutFilePickers } from './helpers';

test.beforeEach(async ({ page }) => {
  await withoutFilePickers(page);
  await gotoHome(page);
});

const openDoc = async (page: import('@playwright/test').Page) => {
  await openPdf(page, 'simple-3p.pdf');
  await waitFirstPage(page);
};

test('Ctrl/⌘+K ouvre la palette, filtre et exécute une commande', async ({ page }) => {
  await openDoc(page);
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.locator('#command-palette');
  await expect(palette).toBeVisible();
  await expect(palette).toHaveAttribute('role', 'dialog');

  await page.locator('#palette-input').fill('filigr');
  await expect(page.locator('#palette-list [role="option"]').first()).toHaveAttribute('id', 'palette-opt-tool-watermark');

  await page.keyboard.press('Enter');
  await expect(page.locator('#command-palette')).toHaveCount(0);
  await expect(page.locator('#dialog-watermark')).toBeVisible();
});

test('la recherche ignore les accents et Échap ferme la palette', async ({ page }) => {
  await openDoc(page);
  await page.keyboard.press('ControlOrMeta+k');
  await page.locator('#palette-input').fill('proprietes');
  await expect(page.locator('#palette-opt-properties')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.locator('#command-palette')).toHaveCount(0);
});

test('une commande exécutée revient en tête des récentes', async ({ page }) => {
  await openDoc(page);
  await page.keyboard.press('ControlOrMeta+k');
  await page.locator('#palette-input').fill('filigr');
  await page.keyboard.press('Enter');
  await expect(page.locator('#dialog-watermark')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.locator('#palette-list .palette-group')).toHaveText('Récentes');
  await expect(page.locator('#palette-list [role="option"]').first()).toHaveAttribute('id', 'palette-opt-tool-watermark');
});

test('la flèche bas change l’option active', async ({ page }) => {
  await openDoc(page);
  await page.keyboard.press('ControlOrMeta+k');
  const input = page.locator('#palette-input');
  await expect(input).toHaveAttribute('aria-expanded', 'true');
  const before = await input.getAttribute('aria-activedescendant');
  expect(before).toBeTruthy();

  await page.keyboard.press('ArrowDown');
  await expect(input).not.toHaveAttribute('aria-activedescendant', before!);
});
