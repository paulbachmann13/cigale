import { describe, expect, it } from 'vitest';
import { groupBySheet, sheetLayout } from '../../src/data/print-layout';

describe('impression : pages par feuille', () => {
  it('1 page : la feuille est la page', () => {
    expect(sheetLayout(1, [595, 842])).toEqual({ width: 595, height: 842, cols: 1, rows: 1 });
  });
  it('2 pages verticales : feuille horizontale, côte à côte', () => {
    expect(sheetLayout(2, [595, 842])).toEqual({ width: 842, height: 595, cols: 2, rows: 1 });
  });
  it('2 diapositives horizontales : feuille verticale, l’une sous l’autre', () => {
    expect(sheetLayout(2, [842, 595])).toEqual({ width: 595, height: 842, cols: 1, rows: 2 });
  });
  it('4 pages : grille 2 × 2 sur la même orientation', () => {
    expect(sheetLayout(4, [595, 842])).toEqual({ width: 595, height: 842, cols: 2, rows: 2 });
  });
  it('regroupe dans l’ordre, dernière feuille incomplète', () => {
    expect(groupBySheet([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(groupBySheet([1, 2, 3, 4, 5], 4)).toEqual([[1, 2, 3, 4], [5]]);
    expect(groupBySheet([], 4)).toEqual([]);
  });
});
