import { describe, expect, it } from 'vitest';
import { alternatePages } from '../../src/data/page-order';
import { hexToRgb, hsvToRgb, rgbToHex, rgbToHsv } from '../../src/data/color';
import { PT_PER_MM, formatCm, formatDegrees, rulerDegrees, rulerFlipped, rulerMarks, rulerRotation } from '../../src/data/ruler';

describe('règle : graduations et angle', () => {
  it('au millimètre quand le zoom le permet, en vraies dimensions du papier', () => {
    const k = PT_PER_MM * 2; // zoom 200 %
    const m = rulerMarks(600, k);
    expect(m[1].x - m[0].x).toBeCloseTo(k);
    expect(m.filter((x) => x.label).map((x) => x.label).slice(0, 3)).toEqual(['0', '1', '2']);
    expect(m[5].kind).toBe('half');
    expect(m[10].kind).toBe('cm');
    expect(m[m.length - 1].x).toBeLessThanOrEqual(600 - 12);
  });
  it('en petit, moins de traits et de chiffres plutôt qu’une bouillie', () => {
    const m = rulerMarks(600, 0.8);
    expect(m[1].mm).toBe(5);
    expect(m.filter((x) => x.label)[1].label).toBe('5');
    expect(rulerMarks(600, 0)).toEqual([]);
  });
  it('angle comme en maths, entre 0 et 180°', () => {
    for (const d of [0, 30, 45, 90, 120, 150]) expect(rulerDegrees(rulerRotation(d))).toBe(d);
    expect(rulerDegrees(Math.PI)).toBe(0);
    expect(rulerDegrees(Math.PI / 4)).toBe(135); // vers le bas à droite
    expect(rulerFlipped(Math.PI)).toBe(true);
    expect(rulerFlipped(rulerRotation(90))).toBe(false);
    expect([formatDegrees(45), formatDegrees(12.5), formatCm(42)]).toEqual(['45°', '12,5°', '4,2 cm']);
  });
});

describe('couleurs du nuancier', () => {
  it('code, teinte/saturation/luminosité et retour', () => {
    for (const code of ['#000000', '#FFFFFF', '#12AB9F', '#C2562F', '#7F00FF']) expect(rgbToHex(hsvToRgb(rgbToHsv(hexToRgb(code)!)))).toBe(code);
    expect(rgbToHex(hexToRgb('f80')!)).toBe('#FF8800');
    expect(hexToRgb('#12ab9')).toBeNull();
    expect(hexToRgb('rouge')).toBeNull();
  });
});

describe('une page sur deux', () => {
  it('pages paires ou impaires, telles qu’elles sont numérotées', () => {
    expect(alternatePages(5, 'even')).toEqual([1, 3]);
    expect(alternatePages(5, 'odd')).toEqual([0, 2, 4]);
    expect(alternatePages(1, 'even')).toEqual([]);
  });
});
