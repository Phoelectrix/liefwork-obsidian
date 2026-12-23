import { test, expect } from "bun:test";
import { DragDblclickGuard } from "../src/drag-dblclick-guard.ts";

// Item 10 (founder, 16 Dec): at a close zoom, a drag sometimes threw the view
// out to the whole coral. A pan's trailing click is swallowed by pan-zoom, but
// a double-click made of drags reached its empty-space "fit the whole coral".

function gesture(g: DragDblclickGuard, dx: number) {
  g.down(100, 100);
  g.move(100 + dx / 2, 100);
  g.move(100 + dx, 100);
  g.up();
}

test("a real double-click (no movement) is let through", () => {
  const g = new DragDblclickGuard(4);
  gesture(g, 0);
  gesture(g, 1);
  expect(g.blocksDblclick()).toBe(false);
});

test("two pans read as a double-click are blocked", () => {
  const g = new DragDblclickGuard(4);
  gesture(g, 30);
  gesture(g, 30);
  expect(g.blocksDblclick()).toBe(true);
});

test("a pan then a click is blocked; a click then a pan is blocked", () => {
  const a = new DragDblclickGuard(4);
  gesture(a, 30);
  gesture(a, 0);
  expect(a.blocksDblclick()).toBe(true);
  const b = new DragDblclickGuard(4);
  gesture(b, 0);
  gesture(b, 30);
  expect(b.blocksDblclick()).toBe(true);
});

test("an old pan does not block a later real double-click", () => {
  const g = new DragDblclickGuard(4);
  gesture(g, 30);
  gesture(g, 0);
  gesture(g, 0);
  expect(g.blocksDblclick()).toBe(false);
});

test("movement before the button goes down does not count", () => {
  const g = new DragDblclickGuard(4);
  g.move(500, 500);
  gesture(g, 0);
  gesture(g, 0);
  expect(g.blocksDblclick()).toBe(false);
});
