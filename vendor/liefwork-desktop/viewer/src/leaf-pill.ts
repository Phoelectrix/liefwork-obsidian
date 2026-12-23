// The pill: a rectangle with fully round ends, one lief shape for a file.
// Pure geometry (frame, slots, trace, hit test, extremes); painting is a later
// task. Type-only imports from leaf.ts, which dispatches here (no runtime cycle).
import type { Box, LeafBase, PathSink } from "./leaf.ts";

/** Padding before the icon (ray side) and after the name, in lief heights. */
export const PILL_PAD_BEFORE = 0.36;
export const PILL_PAD_AFTER = 0.5;
/** Gap between icon and name, and before the readout (em of px). */
export const PILL_ICON_GAP_EM = 0.45;
export const PILL_READOUT_GAP_EM = 0.6;
/** Cubic approximation of a quarter circle. */
const K = 0.5523;

/** iconW: 0 when no icon. readoutW: the whole compartment, gap after the name
 *  included (0 when none). nameW, when given, overrides the text box's width. */
export interface LiefContent { iconW: number; readoutW: number; nameW?: number }
/** Offsets along screen x from the base (bx): the LEFT edge of each element,
 *  whatever the facing. The frame mirrors on the left of a branch; the content
 *  does not (icon, name, readout always read left to right). */
export interface PillSlots { iconX: number; nameX: number; readoutX: number }
export interface PillLeaf extends LeafBase {
  shape: "pill";
  px: number;
  r: number;
  iconW: number;
  readoutW: number;
  nameW: number;
  slots: PillSlots;
}

/** The pill around a name's text box (middle-anchored, relative to its anchor).
 *  `bx` is the near-ray edge; the 0.36-height padding is always the ray side.
 *  Null for an empty box. */
export function pillGeometry(box: Box, anchorH: "left" | "right", px: number, heightEm: number, content: LiefContent): PillLeaf | null {
  const boxW = box.maxX - box.minX, boxH = box.maxY - box.minY;
  if (!(boxW > 0) || !(boxH > 0) || !Number.isFinite(boxW) || !Number.isFinite(boxH)) return null;
  const nameW = content.nameW ?? boxW;
  const iconW = Math.max(0, content.iconW);
  const readoutW = Math.max(0, content.readoutW);
  const h1 = heightEm * px; // a one-line lief's height; padding does not grow with extra lines
  const padRay = PILL_PAD_BEFORE * h1, padFar = PILL_PAD_AFTER * h1;
  // The gap closes with the icon slot (it scales by how open the slot is).
  const gap = iconW > 0 ? PILL_ICON_GAP_EM * px * Math.min(1, iconW / (1.15 * px)) : 0;
  const L = padRay + iconW + gap + nameW + readoutW + padFar;
  const r = h1 / 2;
  const b = Math.max(r, boxH / 2 + (heightEm / 2 - 0.5) * px);
  const dir: 1 | -1 = anchorH === "right" ? -1 : 1;
  // Content runs left to right on screen; the ray side holds the 0.36 padding.
  const nameLeft = dir === 1 ? box.minX : box.maxX - nameW;
  const bx = dir === 1 ? nameLeft - gap - iconW - padRay : nameLeft + nameW + readoutW + padRay;
  const nameX = nameLeft - bx;
  const slots: PillSlots = {
    iconX: nameX - gap - iconW,
    nameX,
    readoutX: nameX + nameW + PILL_READOUT_GAP_EM * px,
  };
  return { shape: "pill", bx, by: (box.minY + box.maxY) / 2, dir, L, b, px, r, iconW, readoutW, nameW, slots };
}

/** Append the outline (a rounded rectangle, every side and corner a cubic), offset by (ox, oy). */
export function tracePill(sink: PathSink, f: PillLeaf, ox: number, oy: number): void {
  const x0 = ox + Math.min(f.bx, f.bx + f.dir * f.L), x1 = x0 + f.L;
  const y0 = oy + f.by - f.b, y1 = oy + f.by + f.b;
  const r = Math.min(f.r, f.L / 2, f.b), k = r * K;
  sink.moveTo(x0 + r, y0);
  sink.bezierCurveTo(x1 - r, y0, x1 - r, y0, x1 - r, y0);
  sink.bezierCurveTo(x1 - r + k, y0, x1, y0 + r - k, x1, y0 + r);
  sink.bezierCurveTo(x1, y1 - r, x1, y1 - r, x1, y1 - r);
  sink.bezierCurveTo(x1, y1 - r + k, x1 - r + k, y1, x1 - r, y1);
  sink.bezierCurveTo(x0 + r, y1, x0 + r, y1, x0 + r, y1);
  sink.bezierCurveTo(x0 + r - k, y1, x0, y1 - r + k, x0, y1 - r);
  sink.bezierCurveTo(x0, y0 + r, x0, y0 + r, x0, y0 + r);
  sink.bezierCurveTo(x0, y0 + r - k, x0 + r - k, y0, x0 + r, y0);
  sink.closePath();
}

/** Point inside the pill, with slack (the slack grows the rounded rectangle). */
export function pointInPill(f: PillLeaf, x: number, y: number, padPx = 0): boolean {
  const x0 = Math.min(f.bx, f.bx + f.dir * f.L), x1 = x0 + f.L;
  const r = Math.min(f.r, f.L / 2, f.b) + padPx;
  // Distance past the straight part of the rounded rectangle, per axis.
  const dx = Math.max(x0 + r - padPx - x, x - (x1 - r + padPx), 0);
  const dy = Math.max(Math.abs(y - f.by) - (f.b - r + padPx), 0);
  return dx * dx + dy * dy <= r * r;
}

/** The outline's corners of its bounding rectangle (box coordinates). */
export function pillExtremes(f: PillLeaf): [number, number][] {
  const x0 = Math.min(f.bx, f.bx + f.dir * f.L), x1 = x0 + f.L;
  return [[x0, f.by - f.b], [x1, f.by - f.b], [x1, f.by + f.b], [x0, f.by + f.b]];
}
