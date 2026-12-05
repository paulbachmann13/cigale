import { describe, expect, it } from 'vitest';
import { orderWithRecent, pushRecent, readRecent, recentOf } from '../../src/app/palette';
import type { MenuItem } from '../../src/app/menu';

const cmd = (id: string): MenuItem => ({ id, label: id, run: () => {} });
const cmds = ['a', 'b', 'c', 'd'].map(cmd);

describe('pushRecent', () => {
  it('met l’identifiant en tête sans doublon', () => {
    expect(pushRecent(['a', 'b'], 'b')).toEqual(['b', 'a']);
  });
  it('limite à 5 par défaut', () => {
    expect(pushRecent(['1', '2', '3', '4', '5'], 'x')).toEqual(['x', '1', '2', '3', '4']);
  });
  it('respecte max', () => {
    expect(pushRecent(['a', 'b'], 'c', 2)).toEqual(['c', 'a']);
  });
});

describe('recentOf / orderWithRecent', () => {
  it('ignore les commandes qui n’existent plus', () => {
    expect(recentOf(cmds, ['zz', 'c', 'a']).map((c) => c.id)).toEqual(['c', 'a']);
  });
  it('limite à 5 récentes', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f'].map(cmd);
    expect(recentOf(many, ['a', 'b', 'c', 'd', 'e', 'f']).length).toBe(5);
  });
  it('place les récentes en tête, puis le reste dans l’ordre d’origine', () => {
    expect(orderWithRecent(cmds, ['c', 'zz']).map((c) => c.id)).toEqual(['c', 'a', 'b', 'd']);
  });
  it('sans récentes, garde l’ordre initial', () => {
    expect(orderWithRecent(cmds, []).map((c) => c.id)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('readRecent', () => {
  it('sans localStorage (environnement de test), renvoie une liste vide', () => {
    expect(readRecent()).toEqual([]);
  });
});
