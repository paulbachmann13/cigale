/** Graduations et angle de la règle virtuelle : calculs purs, testés sans navigateur. */

/** Points PDF par millimètre (1 point = 1/72 de pouce). */
export const PT_PER_MM = 72 / 25.4;
/** Place du zéro, en pixels depuis le bout de la règle (pour que son chiffre soit entier). */
export const RULER_INSET = 12;

export interface RulerMark {
  /** Position en pixels depuis le début de la règle. */
  x: number;
  mm: number;
  kind: 'mm' | 'half' | 'cm';
  /** Chiffre écrit sous le trait (en centimètres). */
  label?: string;
}

/** Les traits à dessiner : au millimètre si l'affichage le permet, sinon tous les 5 mm, tous les centimètres… (jamais une bouillie de traits). */
export function rulerMarks(length: number, pxPerMm: number, inset = RULER_INSET): RulerMark[] {
  if (!(pxPerMm > 0) || !Number.isFinite(pxPerMm)) return [];
  const step = [1, 5, 10, 50, 100, 500].find((s) => s * pxPerMm >= 3) ?? 1000;
  const labelStep = [10, 20, 50, 100, 200, 500].find((s) => s * pxPerMm >= 24) ?? 1000;
  const out: RulerMark[] = [];
  for (let mm = 0; inset + mm * pxPerMm <= length - inset + 1e-6; mm += step) {
    const kind = mm % 10 === 0 ? 'cm' : mm % 5 === 0 ? 'half' : 'mm';
    out.push({ x: inset + mm * pxPerMm, mm, kind, ...(mm % labelStep === 0 ? { label: String(mm / 10) } : {}) });
  }
  return out;
}

/** Angle affiché (0 à 180°, sens des mathématiques : 45° monte vers la droite) d'une règle tournée de `angle` radians à l'écran. */
export function rulerDegrees(angle: number): number {
  const deg = Math.round((-angle * 180) / Math.PI * 10) / 10;
  return ((deg % 180) + 180) % 180;
}

/** Rotation à l'écran (radians) pour un angle affiché ; la règle reste à l'endroit. */
export function rulerRotation(degrees: number): number {
  const d = degrees > 90 ? degrees - 180 : degrees;
  return d === 0 ? 0 : (-d * Math.PI) / 180;
}

/** Vrai si la règle est retournée : ses chiffres sont alors écrits dans l'autre sens pour rester lisibles. */
export const rulerFlipped = (angle: number): boolean => Math.cos(angle) < -1e-6;

const fr = (n: number, digits: number) => n.toFixed(digits).replace('.', ',');
/** « 45° », « 12,5° ». */
export const formatDegrees = (d: number): string => `${fr(d, Number.isInteger(d) ? 0 : 1)}°`;
/** « 4,2 cm ». */
export const formatCm = (mm: number): string => `${fr(mm / 10, 1)} cm`;
