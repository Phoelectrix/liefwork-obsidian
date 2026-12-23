// Picture liefs (spec 2026-10-29 §2-§3): a media file's lief is its picture.
// The geometry's inputs: what a picture source answers (dims, bitmaps, asks),
// the styling knobs, and the box a picture takes at a label's px. Pure; the
// source itself is the host's (the desktop app passes one in; the viewer
// package keeps no Tauri dependency).
import type { LabelLike } from "./leaf.ts";
import type { LiefBlock } from "../../src/types.ts";
import { fileTypeOf } from "./file-types.ts";

/** A picture's pixel dimensions (any unit: only the aspect is read). */
export interface PictureDims { w: number; h: number }

/** What the host knows about a file's picture, and the channel to ask for more. */
export interface PictureSource {
  /** undefined = not known yet, null = no picture. */
  dims(path: string): PictureDims | null | undefined;
  /** The best bitmap held for this size (may be smaller), if any. */
  bitmap(path: string, devicePx: number): CanvasImageSource | undefined;
  want(asks: PictureAsk[]): void;
}

/** The lens's picture rule: the view's shorter side, CSS px (the canvas's
 *  clientWidth / clientHeight, never getBoundingClientRect), and the item's
 *  own px at rest (the picture as drawn there, which the lens never shrinks). */
export interface LensBox { viewShort: number; restPx: number }

/** A media lief's picture box at label px (pictureBox through the host's
 *  dims), the lens's when `lens`: a box → the lief is its picture; null or
 *  undefined → the text lief. The renderer's `picOf`. */
export type PictureBoxOf = (lp: LabelLike, px: number, lens: false | LensBox) => { w: number; h: number } | null | undefined;

export interface PictureAsk {
  path: string;
  video: boolean;
  devicePx: number;
  dimsOnly: boolean;
  priority: "selected" | "lens" | "screen";
  /** The file's modifiedAt (ms), so a changed file is asked afresh. */
  v?: number;
}

export interface PictureStyling {
  on: boolean;
  /** The mould's width in label px (spec §2.2); the mould is 4:3. */
  em: number;
  /** A hovered picture's long side, CSS px: its own size, apart from the text
   *  lens's; capped at 0.9 × the view's shorter side (spec: the hover lens). */
  lensPx: number;
  /** A hovered picture's smallest long side, CSS px: a picture too small to
   *  see is shown at this size, and one drawn larger at × lensFactor, up to
   *  lensPx. 0 = one size, lensPx (founder, 24 November 2026). */
  lensMinPx: number;
  /** × the picture's size at rest, between lensMinPx and lensPx. */
  lensFactor: number;
  /** The type-hue hairline's alpha (spec §2.1). */
  hairline: number;
  /** Under this long side (CSS px) a picture lief is a swatch (spec §2.3). */
  swatchPx: number;
  /** At most this many pictures painted per frame; the rest are swatches. */
  frameCap: number;
  /** The gap kept between neighbouring pictures (CSS px). Pictures always
   *  fill the spacing along their branch less this gap, at every zoom, with
   *  no maximum and no minimum: they scale with the coral, zoomed in or out
   *  (founder, 16 November 2026). */
  gapPx: number;
}

export const defaultPictureStyling: PictureStyling = {
  on: true, em: 8.25, lensPx: 320, lensMinPx: 0, lensFactor: 2, hairline: 0.5, swatchPx: 8, frameCap: 600, gapPx: 1,
};

/** The host's decoded-bitmap cap (spec §4.7: 96 MB, w × h × 4), and the share
 *  of it one frame's asks may fill: a frame never asks for a bitmap it would
 *  evict in the same frame. */
export const BITMAP_CAP_BYTES = 96 * 2 ** 20;
export const ASK_BUDGET_BYTES = 0.9 * BITMAP_CAP_BYTES;
/** The lief buckets' long sides (device px), as the host fetches them. */
const LIEF_BUCKETS_PX = [96, 256, 512, 1024] as const;

/** A picture ask's estimated decoded bytes: its bucket's long side squared ×
 *  0.75 (a 4:3 picture) × 4 bytes a pixel. */
export function askBytes(devicePx: number): number {
  const b = LIEF_BUCKETS_PX.find((x) => devicePx <= x) ?? 1024;
  return b * b * 0.75 * 4;
}

/** The asks within budget (spec §4.7): picture asks best first (priority, then
 *  size) until the next would pass `budgetBytes` or `frameCap` pictures; the
 *  rest go dimsOnly, their paths in `overflow` (painted as swatches unless
 *  held). Order of `asks` is kept. */
export function budgetAsks(asks: PictureAsk[], frameCap: number, budgetBytes: number): { asks: PictureAsk[]; overflow: Set<string> } {
  const rank = { selected: 0, lens: 1, screen: 2 } as const;
  const pics = asks.filter((a) => !a.dimsOnly)
    .sort((a, b) => rank[a.priority] - rank[b.priority] || b.devicePx - a.devicePx);
  const keep = new Set<PictureAsk>();
  let bytes = 0;
  for (const a of pics) {
    const n = askBytes(a.devicePx);
    if (keep.size >= frameCap || bytes + n > budgetBytes) break;
    keep.add(a);
    bytes += n;
  }
  const overflow = new Set<string>();
  const out = asks.map((a) => {
    if (a.dimsOnly || keep.has(a)) return a;
    overflow.add(a.path);
    return { ...a, dimsOnly: true };
  });
  return { asks: out, overflow };
}

/** A file lief of an image or video type. */
export function isMedia(lp: Pick<LabelLike, "kind" | "fileType">): boolean {
  return lp.kind !== "meristem" && (lp.fileType === "images" || lp.fileType === "video");
}

/** A lief that has a picture to draw: an explicit key, or a media file by extension. Never a meristem. */
export function hasPicture(lp: Pick<LabelLike, "kind" | "fileType" | "picture">): boolean {
  return lp.kind !== "meristem" && (lp.picture !== undefined || isMedia(lp));
}

/** The key the PictureSource is asked by: the explicit picture, else the file path. */
export function pictureKeyOf(lp: Pick<LabelLike, "picture" | "path">): string | undefined {
  return lp.picture ?? lp.path;
}

/** The same question asked of a block before labels exist (the cascade's sizing pass). */
export function blockHasPicture(block: Pick<LiefBlock, "name" | "picture" | "fileName">): boolean {
  return block.picture !== undefined || isMedia({ kind: "lief", fileType: fileTypeOf(block.fileName ?? block.name) });
}

/** The picture's box at label `px` (spec §2.2): landscape and square fill the
 *  mould's width, height by aspect; portraits the mould's height; never cropped,
 *  never from the name. Before its dims are known, 4:3 (video 16:9); no
 *  picture (`null`) → null, an ordinary text lief. The lens: the long side is
 *  its size at rest × lensFactor, at least lensMinPx (0: always the most), at
 *  most min(lensPx, 0.9 × viewShort), apart from the text lens's px, but never less
 *  than the picture's own box at rest (at lens.restPx: a picture already drawn
 *  larger is left as it is). */
export function pictureBox(d: PictureDims | null | undefined, video: boolean, px: number, ps: PictureStyling, lens: false | LensBox): { w: number; h: number } | null {
  if (d === null) return null;
  const ar = d && d.w > 0 && d.h > 0 ? d.w / d.h : video ? 16 / 9 : 4 / 3;
  if (!lens) return boxAt(ar, ps.em * px);
  const most = Math.min(ps.lensPx, 0.9 * lens.viewShort);
  const rest = boxAt(ar, ps.em * lens.restPx);
  const restLong = Math.max(rest.w, rest.h);
  if (restLong > most) return rest;
  const long = ps.lensMinPx > 0 ? Math.min(most, Math.max(restLong * ps.lensFactor, ps.lensMinPx)) : most;
  // The long side is `long`: the width of a landscape, the height of a portrait.
  // A portrait fits the landscape mould's height (0.75 × its width), so its
  // mould width is long / 0.75.
  return boxAt(ar, ar >= 1 ? long : long / 0.75);
}

/** The box of aspect `ar` in a mould of width `W`. */
function boxAt(ar: number, W: number): { w: number; h: number } {
  if (ar >= 1) return { w: W, h: W / ar };
  // Portraits fit in the landscape mould (founder, 16 November 2026, "for
  // now"): the mould's height, so a portrait never needs more room than a
  // landscape and the landscapes set the spacing.
  const mouldH = 0.75 * W;
  return { w: mouldH * ar, h: mouldH };
}
