/** Impression : mise en page de 1, 2 ou 4 pages par feuille (logique pure, tailles en points PDF). */
export type PagesPerSheet = 1 | 2 | 4;

export interface SheetLayout {
  /** Taille de la feuille. */
  width: number;
  height: number;
  cols: number;
  rows: number;
}

/**
 * La feuille garde le format de la première page. À 2 pages, elle est tournée d'un quart (deux pages côte à côte
 * pour des pages verticales, l'une sous l'autre pour des diapositives horizontales) ; à 4 pages, grille 2 × 2.
 */
export function sheetLayout(perSheet: PagesPerSheet, first: [number, number]): SheetLayout {
  const [w, h] = first;
  if (perSheet === 1) return { width: w, height: h, cols: 1, rows: 1 };
  if (perSheet === 4) return { width: w, height: h, cols: 2, rows: 2 };
  const portrait = h >= w;
  return { width: h, height: w, cols: portrait ? 2 : 1, rows: portrait ? 1 : 2 };
}

/** Les pages de chaque feuille, dans l'ordre de lecture. */
export function groupBySheet<T>(items: T[], perSheet: PagesPerSheet): T[][] {
  return Array.from({ length: Math.ceil(items.length / perSheet) }, (_, i) => items.slice(i * perSheet, (i + 1) * perSheet));
}
