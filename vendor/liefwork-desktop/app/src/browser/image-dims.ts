// A picture's displayed size from the first bytes of its file (PNG, GIF, BMP,
// WebP, JPEG), so the coral can shape a picture lief before the picture is
// decoded. The desktop does the same in Rust (src-tauri/src/thumbs/dims.rs).
// A JPEG turned by its EXIF orientation (5-8) reports its sides swapped, as
// the browser will draw it. Null: not recognised, or the size lies past the
// bytes given.

/** How much of a file to hand `imageDims`: enough to pass a JPEG's EXIF block
 *  and embedded preview in nearly every file. */
export const HEADER_BYTES = 256 * 1024;

export function imageDims(b: Uint8Array): [number, number] | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tag = (at: number, s: string) => at + s.length <= b.length && [...s].every((c, i) => b[at + i] === c.charCodeAt(0));
  const ok = (w: number, h: number): [number, number] | null => (w > 0 && h > 0 ? [w, h] : null);

  if (b.length >= 24 && b[0] === 0x89 && tag(1, "PNG\r\n\x1a\n") && tag(12, "IHDR")) return ok(v.getUint32(16), v.getUint32(20));
  if (b.length >= 10 && tag(0, "GIF8")) return ok(v.getUint16(6, true), v.getUint16(8, true));
  if (b.length >= 26 && tag(0, "BM")) return ok(Math.abs(v.getInt32(18, true)), Math.abs(v.getInt32(22, true)));
  if (b.length >= 30 && tag(0, "RIFF") && tag(8, "WEBP")) {
    if (tag(12, "VP8 ")) return ok(v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff);
    if (tag(12, "VP8L")) {
      const n = v.getUint32(21, true);
      return ok((n & 0x3fff) + 1, ((n >>> 14) & 0x3fff) + 1);
    }
    if (tag(12, "VP8X")) {
      const u24 = (at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);
      return ok(u24(24) + 1, u24(27) + 1);
    }
    return null;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) return jpegDims(b, v);
  return null;
}

function jpegDims(b: Uint8Array, v: DataView): [number, number] | null {
  let turned = false;
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1]!;
    if (marker === 0xff) { at++; continue; } // padding
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { at += 2; continue; }
    const len = v.getUint16(at + 2);
    if (len < 2) return null;
    // Start of frame (not DHT c4, JPG c8, DAC cc): precision, height, width.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (at + 9 > b.length) return null;
      const h = v.getUint16(at + 5);
      const w = v.getUint16(at + 7);
      if (w === 0 || h === 0) return null;
      return turned ? [h, w] : [w, h];
    }
    if (marker === 0xe1) {
      const o = exifOrientation(v, at + 4, Math.min(at + 2 + len, b.length));
      if (o !== null) turned = o >= 5 && o <= 8;
    }
    if (marker === 0xda) return null; // image data, and no frame header before it
    at += 2 + len;
  }
  return null;
}

/** The orientation tag (0x0112) of an APP1 "Exif" block's first directory. */
function exifOrientation(v: DataView, from: number, to: number): number | null {
  const tiff = from + 6;
  if (tiff + 8 > to) return null;
  if (v.getUint32(from) !== 0x45786966 || v.getUint16(from + 4) !== 0) return null; // "Exif\0\0"
  const order = v.getUint16(tiff);
  if (order !== 0x4949 && order !== 0x4d4d) return null;
  const le = order === 0x4949;
  const dir = tiff + v.getUint32(tiff + 4, le);
  if (dir + 2 > to) return null;
  const count = v.getUint16(dir, le);
  for (let i = 0; i < count; i++) {
    const e = dir + 2 + i * 12;
    if (e + 12 > to) return null;
    if (v.getUint16(e, le) === 0x0112) return v.getUint16(e + 8, le);
  }
  return null;
}
