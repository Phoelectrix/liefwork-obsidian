// The Retrofuturist parallelogram: a sharp-cornered frame with a fixed italic
// lean (tan 0.21, in SCREEN x, so it leans the same way on both sides). Same
// content model as the pill (leaf-pill.ts): icon, name, readout. Pure
// geometry: painting is a later task. Type-only imports from leaf.ts, which
// dispatches here (no runtime cycle).
import type { Box, LeafBase, PathSink } from "./leaf.ts";
import type { LiefContent } from "./leaf-pill.ts";

/** Lean of the frame, tan 12 degrees, in screen x per unit of y. */
export const RETRO_LEAN = 0.21;
/** The frame's near edge sits this far from the ray end (em of px). */
export const RETRO_START_EM = 0.6;
/** Padding on the ray side and the far side, in lief heights. */
export const RETRO_PAD_RAY = 0.42;
export const RETRO_PAD_FAR = 0.46;
/** Gap between icon and name, and before the readout (em of px). */
export const RETRO_ICON_GAP_EM = 0.45;
export const RETRO_READOUT_GAP_EM = 0.6;
/** The readout: its font (em) and the compartment's slack (em of px). */
export const RETRO_READOUT_EM = 0.46;
/** The readout's two lines sit at ±this (em of px) about the lief's axis. */
export const RETRO_READOUT_LINE_EM = 0.27;
export const RETRO_READOUT_PAD_EM = 0.9;

/** Offsets along screen x from the base (bx): the LEFT edge of each element,
 *  whatever the facing. The frame mirrors on the left of a branch; the content
 *  does not (icon, name, readout always read left to right). */
export interface RetroSlots { iconX: number; nameX: number; readoutX: number }
export interface ParallelogramLeaf extends LeafBase {
  shape: "parallelogram";
  px: number;
  iconW: number;
  readoutW: number;
  nameW: number;
  slots: RetroSlots;
}

/** The frame around a name's text box (middle-anchored, relative to its
 *  anchor). `bx` is the frame's near-ray edge at the ray's height; the ray end
 *  lies RETRO_START_EM · px before it. The 0.42-height padding is always the
 *  ray side. readoutW is the whole compartment (gap after the name included).
 *  Null for an empty box. */
export function parallelogramGeometry(box: Box, anchorH: "left" | "right", px: number, heightEm: number, content: LiefContent): ParallelogramLeaf | null {
  const boxW = box.maxX - box.minX, boxH = box.maxY - box.minY;
  if (!(boxW > 0) || !(boxH > 0) || !Number.isFinite(boxW) || !Number.isFinite(boxH)) return null;
  const nameW = content.nameW ?? boxW;
  const iconW = Math.max(0, content.iconW);
  const readoutW = Math.max(0, content.readoutW);
  const h1 = heightEm * px; // a one-line lief's height; padding does not grow with extra lines
  const padRay = RETRO_PAD_RAY * h1, padFar = RETRO_PAD_FAR * h1;
  // The gap closes with the icon slot (it scales by how open the slot is).
  const gap = iconW > 0 ? RETRO_ICON_GAP_EM * px * Math.min(1, iconW / (1.15 * px)) : 0;
  const L = padRay + iconW + gap + nameW + readoutW + padFar;
  const b = Math.max((heightEm / 2) * px, boxH / 2 + (heightEm / 2 - 0.5) * px);
  const dir: 1 | -1 = anchorH === "right" ? -1 : 1;
  // Content runs left to right on screen; the ray side holds the 0.42 padding.
  const nameLeft = dir === 1 ? box.minX : box.maxX - nameW;
  const bx = dir === 1 ? nameLeft - gap - iconW - padRay : nameLeft + nameW + readoutW + padRay;
  const nameX = nameLeft - bx;
  const slots: RetroSlots = {
    iconX: nameX - gap - iconW,
    nameX,
    readoutX: nameX + nameW + RETRO_READOUT_GAP_EM * px,
  };
  return { shape: "parallelogram", bx, by: (box.minY + box.maxY) / 2, dir, L, b, px, iconW, readoutW, nameW, slots };
}

/** The frame's corners (box coordinates) for an outline shifted by (ox, oy). */
function corners(f: ParallelogramLeaf, ox: number, oy: number): [number, number][] {
  const P = (u: number, v: number): [number, number] => [ox + f.bx + f.dir * u - v * RETRO_LEAN, oy + f.by + v];
  return [P(0, -f.b), P(f.L, -f.b), P(f.L, f.b), P(0, f.b)];
}

/** Append the frame outline (straight edges, sharp corners), offset by (ox, oy). */
export function traceParallelogram(sink: PathSink, f: ParallelogramLeaf, ox: number, oy: number): void {
  const pts = corners(f, ox, oy);
  sink.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 1; i <= pts.length; i++) {
    const [px, py] = pts[i - 1]!, [qx, qy] = pts[i % pts.length]!;
    sink.bezierCurveTo(px, py, qx, qy, qx, qy);
  }
  sink.closePath();
}

/** Point inside the frame, with slack. Edges are straight and lean in screen x. */
export function pointInParallelogram(f: ParallelogramLeaf, x: number, y: number, padPx = 0): boolean {
  const v = y - f.by;
  if (Math.abs(v) > f.b + padPx) return false;
  const u = f.dir * (x - f.bx + v * RETRO_LEAN);
  return u >= -padPx && u <= f.L + padPx;
}

/** Every point that may be drawn: the frame's corners. */
export function parallelogramExtremes(f: ParallelogramLeaf): [number, number][] {
  return corners(f, 0, 0);
}
