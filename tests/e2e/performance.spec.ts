import { expect, test } from '@playwright/test';
import { gotoHome, openPdf, waitFirstPage } from './helpers';

// Cible du cahier des charges : première page d'un PDF de 500 pages en moins de 2 s.
test('500 pages : première page en moins de 2 s', async ({ page }) => {
  await gotoHome(page);
  await openPdf(page, 'long-500p.pdf');
  await waitFirstPage(page);
  const ms = await page.evaluate(() => (window as any).cigale.app.sessions[0].view.firstRenderMs as number);
  console.log(`PERF première page (500 pages) : ${Math.round(ms)} ms`);
  expect(ms).toBeLessThan(2000);
  await expect(page.locator('#page-count')).toHaveText('sur 500');
  // le défilement ne dessine que les pages visibles : peu de canevas à la fois
  await page.fill('#page-input', '400');
  await page.press('#page-input', 'Enter');
  await expect.poll(() => page.evaluate(() => (window as any).cigale.app.sessions[0].view.page)).toBe(400);
  const canvases = await page.locator('.page canvas').count();
  expect(canvases).toBeLessThan(30);
});

// Une modification sur un document de 500 pages (worker + rechargement + miniatures) reste fluide.
test('500 pages : pivoter, supprimer et annuler en moins de 3 s chacun', async ({ page }) => {
  await gotoHome(page);
  await openPdf(page, 'long-500p.pdf');
  await waitFirstPage(page);
  await page.locator('.left-panel .thumb[data-page="250"]').scrollIntoViewIfNeeded();
  await page.locator('.left-panel .thumb[data-page="250"]').click();
  const measure = async (label: string, action: () => Promise<void>, ready: () => Promise<unknown>) => {
    const t0 = Date.now();
    await action();
    await ready();
    const ms = Date.now() - t0;
    console.log(`PERF ${label} : ${ms} ms`);
    expect(ms, label).toBeLessThan(3000);
  };
  const rotation = () => page.evaluate(async () => (await (window as any).cigale.app.sessions[0].view.pdf.getPage(250)).rotate as number);
  await measure('pivoter une page (500 p.)', () => page.click('#btn-rot-right'), () => expect.poll(rotation).toBe(90));
  await measure('supprimer une page (500 p.)', () => page.click('#btn-delete'), () => expect(page.locator('#page-count')).toHaveText('sur 499'));
  await measure('annuler (500 p.)', () => page.click('#btn-undo'), () => expect(page.locator('#page-count')).toHaveText('sur 500'));
});

// Défilement réel du conteneur : de 10 en 10 pages sur 500, chaque page doit être rendue vite.
test('500 pages : défilement de 10 en 10 pages, moyenne par saut < 1,5 s', async ({ page }) => {
  await gotoHome(page);
  await openPdf(page, 'long-500p.pdf');
  await waitFirstPage(page);
  const scrollTo = (n: number) =>
    page.evaluate((n) => {
      const view = document.querySelector('.doc-view:not([hidden])') as HTMLElement;
      const target = view.querySelector(`.page[data-page-number="${n}"]`) as HTMLElement;
      let c = target.parentElement as HTMLElement | null;
      while (c && !(c.scrollHeight > c.clientHeight)) c = c.parentElement;
      c!.scrollTop = target.offsetTop;
    }, n);
  const rendered = (n: number) =>
    page.evaluate((n) => {
      const c = document.querySelector(`.doc-view:not([hidden]) .page[data-page-number="${n}"] canvas:not(.ink-canvas)`) as HTMLCanvasElement | null;
      return !!c && c.width > 0;
    }, n);
  let total = 0;
  const targets = [10, 20, 30, 40, 50];
  for (const n of targets) {
    const t0 = Date.now();
    await scrollTo(n);
    await expect.poll(() => rendered(n), { timeout: 10000 }).toBe(true);
    total += Date.now() - t0;
  }
  const avg = total / targets.length;
  console.log(`PERF défilement 50 pages (500 p.), moyenne par saut : ${Math.round(avg)} ms`);
  console.log(`PERF défilement total : ${total} ms`);
  expect(avg).toBeLessThan(1500);
});

// Un trait au stylet sur une page qui porte déjà 2000 traits : le dessin en cours doit rester fluide.
test('trait au stylet sur une page de 2000 traits : pointermove < 16 ms en moyenne', async ({ page }) => {
  await gotoHome(page);
  // même réglage que ecriture.spec.ts : l'outil #tool-ink est dans la barre du haut
  await page.evaluate(() => localStorage.setItem('cigale-settings', JSON.stringify({ floatingBar: false })));
  await openPdf(page, 'simple-3p.pdf');
  await waitFirstPage(page);
  await page.waitForSelector('.textLayer span');
  await page.click('#btn-comment'); // ouvre le groupe d'outils qui contient #tool-ink
  await page.evaluate(() => {
    const s = (window as any).cigale.app.sessions[0];
    const strokes = Array.from({ length: 2000 }, (_, i) => ({
      id: 'p' + i,
      page: 0,
      points: Array.from({ length: 20 }, (_, k) => [50 + (i % 40) * 12 + k, 50 + Math.floor(i / 40) * 14 + (k % 5)]),
      color: [0, 0, 0.8],
      width: 1.5,
      pen: 'pen',
    }));
    s.ink.model.change(0, strokes);
  });
  await page.click('#tool-ink');
  await page.evaluate(() => {
    const p = (window as any).cigale.app.sessions[0].annotator.perf;
    for (const k of ['live', 'base', 'move']) {
      p[k].n = 0;
      p[k].ms = 0;
    }
  });
  const pb = (await page.locator('.doc-view:not([hidden]) .page[data-page-number="1"]').boundingBox())!;
  await page.mouse.move(pb.x + 200, pb.y + 300);
  await page.mouse.down();
  for (let i = 1; i <= 100; i++) await page.mouse.move(pb.x + 200 + i * 2, pb.y + 300 + Math.sin(i / 5) * 20, { steps: 1 });
  await page.mouse.up();
  const r = await page.evaluate(() => {
    const s = (window as any).cigale.app.sessions[0];
    const p = s.annotator.perf;
    return { live: { ...p.live }, base: { ...p.base }, move: { ...p.move }, count: s.ink.model.strokeCount as number };
  });
  const avg = (x: { n: number; ms: number }) => (x.n ? x.ms / x.n : 0);
  const mv = avg(r.move).toFixed(2);
  const live = avg(r.live).toFixed(2);
  const base = avg(r.base).toFixed(2);
  console.log(`PERF trait sur page de 2000 traits : pointermove ${mv} ms, dessin trait en cours ${live} ms, redessin page ${base} ms (moyennes)`);
  expect(r.count).toBe(2001);
  expect(avg(r.live)).toBeLessThan(16);
});
