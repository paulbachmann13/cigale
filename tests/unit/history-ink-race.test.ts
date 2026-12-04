import { describe, expect, it } from 'vitest';
import { History } from '../../src/data/history';
import type { InkAction } from '../../src/data/ink-model';

const a = {} as unknown as InkAction;

describe('historique : course entre encre et étapes', () => {
  it("un trait écrit pendant l'écriture de l'encre ne passe pas pour enregistré", () => {
    const A = new Uint8Array([1]);
    const B = new Uint8Array([2]);
    const h = new History(A, true);
    h.pushInk([a], 'x');
    const tok = h.step;
    h.pushInk([a], 'y');
    expect(h.replaceCurrent(B, new Map([[0, 1]]), tok)).toBe(true);
    expect(h.current).toBe(A);
    h.markSaved(B);
    expect(h.dirty).toBe(true);
    expect(h.undo()).toBe(B);
  });

  it("jeton d'une étape disparue : rien ne change", () => {
    const A = new Uint8Array([1]);
    const B = new Uint8Array([2]);
    const h = new History(A, true);
    h.pushInk([a], 'x');
    const tok = h.step;
    h.undo();
    h.push(B, 'op');
    expect(h.replaceCurrent(new Uint8Array([3]), new Map(), tok)).toBe(false);
    expect(h.current).toBe(B);
  });

  it("migration : trait pendant l'attente, le jeton garde l'ancienne étape et signale l'abandon", () => {
    const A = new Uint8Array([1]);
    const N = new Uint8Array([9]);
    const h = new History(A, true);
    const tok = h.step; // jeton pris avant normalizeInkOp
    h.pushInk([a], 'trait'); // l'utilisateur trace pendant l'attente
    expect(h.replaceCurrent(N, new Map(), tok)).toBe(true);
    expect(h.current).toBe(A); // l'étape courante (le trait) garde ses octets
    expect(h.step).not.toBe(tok); // => migrateInk abandonne sans recharger la vue
  });

  it("sans jeton : l'étape courante, comme avant", () => {
    const A = new Uint8Array([1]);
    const B = new Uint8Array([2]);
    const h = new History(A, true);
    h.replaceCurrent(B, new Map());
    expect(h.current).toBe(B);
  });
});
