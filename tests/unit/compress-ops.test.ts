import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFNumber, PDFRawStream } from '@cantoo/pdf-lib';
import { compressDocument, maskRefs } from '../../src/pdf/compress-ops';
import { makePdf, readPages } from './helpers';

/** Octets pseudo-aléatoires (incompressibles) : de gros objets orphelins qui ne peuvent pas être réduits. */
function noise(size: number): Uint8Array {
  const out = new Uint8Array(size);
  let s = 12345;
  for (let i = 0; i < size; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    out[i] = s >>> 24;
  }
  return out;
}

/** PNG RVB avec canal alpha (couleur 6) : pdf-lib en tire une image + un /SMask. */
function rgbaPng(w: number, h: number): Uint8Array {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * (w * 4 + 1) + 1 + x * 4;
    raw[o] = x * 7;
    raw[o + 1] = y * 9;
    raw[o + 2] = 128;
    raw[o + 3] = (x + y) % 256;
  }
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = table[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RVBA
  return new Uint8Array(
    Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]),
  );
}

describe('masques d\'images exclus de la compression', () => {
  it('un objet cité comme /SMask est dans la liste exclue ; une image ordinaire non', async () => {
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const mask = ctx.register(ctx.stream(noise(60 * 1024), { Type: 'XObject', Subtype: 'Image', Width: PDFNumber.of(10), Height: PDFNumber.of(10), BitsPerComponent: PDFNumber.of(8), ColorSpace: PDFName.of('DeviceGray'), Filter: PDFName.of('DCTDecode') }));
    const photo = ctx.register(ctx.stream(noise(60 * 1024), { Type: 'XObject', Subtype: 'Image', SMask: mask, Filter: PDFName.of('DCTDecode') }));
    const plain = ctx.register(ctx.stream(noise(60 * 1024), { Type: 'XObject', Subtype: 'Image', Filter: PDFName.of('DCTDecode') }));
    const refs = maskRefs(ctx);
    expect(refs.has(String(mask))).toBe(true);
    expect(refs.has(String(photo))).toBe(false);
    expect(refs.has(String(plain))).toBe(false);
  });
});

describe('compresser un PDF', () => {
  it('retire les objets orphelins, garde le texte et 3 pages', async () => {
    const doc = await PDFDocument.load(await makePdf(3));
    for (let i = 0; i < 3; i++) doc.context.register(doc.context.flateStream(noise(200 * 1024)));
    const original = await doc.save();

    const r = await compressDocument(original, 'balanced', undefined, 3);
    expect(r.before).toBe(original.length);
    expect(r.after).toBe(r.bytes.length);
    expect(r.changed).toBe(true);
    expect(r.bytes.length).toBeLessThanOrEqual(original.length);

    const reopened = await PDFDocument.load(r.bytes);
    expect(reopened.getPageCount()).toBe(3);
    expect(await readPages(r.bytes)).toEqual(await readPages(original));
  });

  it('PDF déjà compact : rendu à l’identique, changed false', async () => {
    const first = await compressDocument(await makePdf(3), 'strong');
    const compact = first.bytes;

    const r = await compressDocument(compact, 'strong', undefined, 3);
    expect(r.changed).toBe(false);
    expect(r.images).toBe(0);
    expect(r.after).toBe(compact.length);
    expect(Buffer.from(r.bytes).equals(Buffer.from(compact))).toBe(true);
  });

  it('image avec masque alpha (SMask) : toujours présente et le PDF se rouvre', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([300, 300]);
    const img = await doc.embedPng(rgbaPng(40, 40));
    page.drawImage(img, { x: 10, y: 10, width: 120, height: 120 });
    const original = await doc.save();

    const r = await compressDocument(original, 'light', undefined, 1);
    const reopened = await PDFDocument.load(r.bytes);
    expect(reopened.getPageCount()).toBe(1);

    let smaskImages = 0;
    for (const [, obj] of reopened.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image') && obj.dict.has(PDFName.of('SMask'))) smaskImages++;
    }
    expect(smaskImages).toBe(1);
  });
});
