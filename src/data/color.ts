/** Conversions de couleurs pour le nuancier : pures, testées. Composantes entre 0 et 1, teinte en degrés. */
import type { Rgb } from './annotations';

export type Hsv = [number, number, number];

const clamp = (v: number) => Math.min(1, Math.max(0, v));

export function hsvToRgb([hue, s, v]: Hsv): Rgb {
  const f = (n: number) => {
    const k = (n + hue / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5), f(3), f(1)];
}

export function rgbToHsv([r, g, b]: Rgb): Hsv {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let hue = 0;
  if (d > 0) hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [((hue * 60) % 360 + 360) % 360, max === 0 ? 0 : d / max, max];
}

export const rgbToHex = (c: Rgb): string => `#${c.map((v) => Math.round(clamp(v) * 255).toString(16).padStart(2, '0')).join('')}`.toUpperCase();

/** « #1A6FD9 », « 1a6fd9 » ou « #f80 » ; `null` si ce n'est pas un code couleur. */
export function hexToRgb(text: string): Rgb | null {
  let x = text.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(x)) x = x.replace(/./g, '$&$&');
  if (!/^[0-9a-f]{6}$/i.test(x)) return null;
  return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16) / 255) as Rgb;
}

export const sameColor = (a: Rgb, b: Rgb): boolean => a.every((c, i) => Math.abs(c - b[i]) < 0.01);
