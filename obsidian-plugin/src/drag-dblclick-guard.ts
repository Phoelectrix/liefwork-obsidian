// Item 10 (founder, 16 December 2026): at a close zoom, a drag sometimes threw
// the view out to the whole coral. pan-zoom swallows the click that ends a pan,
// but not a double-click: when the platform counts two pointer presses as one
// (two quick pans, or a pan and a click), its empty-space double-click fits the
// whole coral. This remembers whether either of the last two presses moved past
// the pan threshold, so the plant view can drop that double-click. Pure; the
// plant view feeds it pointer events (capture phase, before the renderer).
// The same gap is in the app's pan-zoom; when it is fixed there and the pin
// moves, this can go.

export class DragDblclickGuard {
  private start: { x: number; y: number } | null = null;
  private maxDist = 0;
  /** Whether each of the last two finished presses was a drag (newest last). */
  private last: boolean[] = [];

  constructor(private readonly thresholdPx: number) {}

  down(x: number, y: number): void {
    this.start = { x, y };
    this.maxDist = 0;
  }

  move(x: number, y: number): void {
    if (!this.start) return;
    this.maxDist = Math.max(this.maxDist, Math.hypot(x - this.start.x, y - this.start.y));
  }

  up(): void {
    if (!this.start) return;
    this.last = [...this.last, this.maxDist >= this.thresholdPx].slice(-2);
    this.start = null;
  }

  /** A double-click made of presses either of which was a drag. */
  blocksDblclick(): boolean {
    return this.last.some(Boolean);
  }
}
