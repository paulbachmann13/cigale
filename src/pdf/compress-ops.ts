/**
 * Compresser un PDF : réencodage JPEG des grosses photos JPEG simples, puis suppression des objets devenus inutiles.
 * Principe : ne jamais abîmer. Une image non reconnue, ou en erreur, est laissée telle quelle ; si le résultat n'est
 * pas plus petit, les octets d'origine sont rendus. Logique pure : octets → octets.
 */
import { PDFArray, PDFContext, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream } from '@cantoo/pdf-lib';
import { PageOpError, loadForEdit } from './page-ops';
import { saveDoc } from './protection';

export type CompressLevel = 'strong' | 'balanced' | 'light';
export interface CompressResult {
  bytes: Uint8Array;
  /** Taille d'origine, en octets. */
  before: number;
  /** Taille du fichier rendu, en octets (= before si rien n'a changé). */
  after: number;
  /** Vrai si le fichier rendu est plus petit que l'original (sinon les octets d'origine sont renvoyés). */
  changed: boolean;
  /** Nombre d'images réencodées. */
  images: number;
}

const LEVELS: Record<CompressLevel, { dpi: number; quality: number }> = {
  strong: { dpi: 100, quality: 0.6 },
  balanced: { dpi: 150, quality: 0.75 },
  light: { dpi: 220, quality: 0.85 },
};
const MIN_STREAM_BYTES = 50 * 1024;
/** Sans largeur d'affichage connue : la plus grande dimension est plafonnée à dpi × 11,7 pixels. */
const MAX_INCHES = 11.7;
const SKIPPED_KEYS = ['SMask', 'Mask', 'Decode', 'ImageMask', 'DecodeParms'] as const;

const N = (name: string) => PDFName.of(name);

/** Seules les photos JPEG simples (8 bits, RVB ou gris, sans masque ni décodage particulier) sont candidates. */
function isCandidate(dict: PDFDict, size: number): boolean {
  if (size <= MIN_STREAM_BYTES) return false;
  if (dict.get(N('Subtype')) !== N('Image')) return false;
  if (dict.get(N('Filter')) !== N('DCTDecode')) return false;
  if (SKIPPED_KEYS.some((k) => dict.has(N(k)))) return false;
  const bpc = dict.get(N('BitsPerComponent'));
  if (!(bpc instanceof PDFNumber) || bpc.asNumber() !== 8) return false;
  const cs = dict.get(N('ColorSpace'));
  return cs === N('DeviceRGB') || cs === N('DeviceGray');
}

/** Réencode un JPEG à la résolution cible. Le canevas produit du RVB : même un gris devient RVB. */
async function reencode(contents: Uint8Array, dpi: number, quality: number): Promise<{ bytes: Uint8Array; width: number; height: number } | undefined> {
  const bitmap = await createImageBitmap(new Blob([contents as BlobPart], { type: 'image/jpeg' }), { imageOrientation: 'none' });
  try {
    // Pas de largeur d'affichage connue ici : on plafonne la plus grande dimension (voir MAX_INCHES).
    const scale = Math.min(1, (dpi * MAX_INCHES) / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
  } finally {
    bitmap.close();
  }
}

/** Supprime les objets indirects non atteignables depuis le trailer. Doute sur un objet : il est gardé. */
function pruneUnused(doc: PDFDocument): void {
  const ctx = doc.context;
  const seen = new Set<PDFRef>();
  const stack: unknown[] = [ctx.trailerInfo.Root, ctx.trailerInfo.Info, ctx.trailerInfo.Encrypt, ctx.trailerInfo.ID];
  while (stack.length) {
    const v = stack.pop();
    if (v instanceof PDFRef) {
      if (seen.has(v)) continue;
      seen.add(v);
      stack.push(ctx.lookup(v));
    } else if (v instanceof PDFStream) {
      stack.push(v.dict); // tous les flux (bruts ou créés par pdf-lib) : leurs ressources restent atteignables
    } else if (v instanceof PDFDict) {
      for (const [, val] of v.entries()) stack.push(val);
    } else if (v instanceof PDFArray) {
      for (let i = 0; i < v.size(); i++) stack.push(v.get(i));
    }
  }
  for (const [ref] of [...ctx.enumerateIndirectObjects()]) if (!seen.has(ref)) ctx.delete(ref);
}

/**
 * Références (sous forme de texte, « 12 0 R ») des objets cités comme /SMask ou /Mask d'un flux : ce sont des masques d'autres
 * images, à ne jamais réencoder (un masque en RVB casserait la transparence).
 */
export function maskRefs(ctx: PDFContext): Set<string> {
  const refs = new Set<string>();
  for (const [, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFStream)) continue;
    for (const key of ['SMask', 'Mask'] as const) {
      const val = obj.dict.get(N(key));
      if (val instanceof PDFRef) refs.add(String(val));
    }
  }
  return refs;
}

/** Réencode les grosses photos JPEG et retire les objets inutilisés. Le fichier n'est rendu que s'il est plus petit. */
export async function compressDocument(bytes: Uint8Array, level: CompressLevel, password?: string, expectedPages?: number): Promise<CompressResult> {
  const doc = await loadForEdit(bytes, password);
  if (expectedPages !== undefined && doc.getPageCount() !== expectedPages) throw new PageOpError('structure');
  const before = bytes.length;
  const { dpi, quality } = LEVELS[level];
  const ctx = doc.context;
  let images = 0;

  // Sous Node (pas de canevas hors écran), cette étape est sautée : ce n'est pas une erreur.
  if (typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined') {
    const masks = maskRefs(ctx);
    for (const [ref, obj] of [...ctx.enumerateIndirectObjects()]) {
      if (!(obj instanceof PDFRawStream) || masks.has(String(ref)) || !isCandidate(obj.dict, obj.contents.length)) continue;
      try {
        const out = await reencode(obj.contents, dpi, quality);
        if (!out || out.bytes.length >= obj.contents.length) continue;
        const stream = ctx.stream(out.bytes, {});
        for (const [key, val] of obj.dict.entries()) stream.dict.set(key, val);
        stream.dict.set(N('Width'), PDFNumber.of(out.width));
        stream.dict.set(N('Height'), PDFNumber.of(out.height));
        stream.dict.set(N('Filter'), N('DCTDecode'));
        stream.dict.set(N('ColorSpace'), N('DeviceRGB'));
        stream.dict.set(N('Length'), PDFNumber.of(out.bytes.length));
        stream.dict.delete(N('DecodeParms'));
        ctx.assign(ref, stream);
        images++;
      } catch {
        // image laissée telle quelle
      }
    }
  }

  pruneUnused(doc);
  // Enregistrement commun du projet : chiffrement conservé, formulaires et calque d'encre intacts, object streams (défaut de pdf-lib).
  const out = await saveDoc(doc);
  if (out.length >= before) return { bytes, before, after: before, changed: false, images: 0 };
  return { bytes: out, before, after: out.length, changed: true, images };
}
