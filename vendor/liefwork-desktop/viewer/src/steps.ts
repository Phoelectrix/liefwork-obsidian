// Work done in steps: a generator whose every `yield` is a place where a caller may hand the page's main thread
// back (a growth film opening a big coral: app/src/browser/film.ts). Run straight through (`runSteps`) it is the
// same work in the same order as the plain function it stands for, so the synchronous callers are unchanged.

/** Work in steps, giving `T` at the end. Each `yield` ends one step. */
export type Steps<T> = Generator<void, T, void>;

/** Runs every step at once and gives the result. */
export function runSteps<T>(steps: Steps<T>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** How many items a loop handles between two yields: about 10–40 ms of plain work on a loaded laptop. */
export const STEP_ITEMS = 2000;
