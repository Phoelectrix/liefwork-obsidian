// The frond (spec 2026-10-13-frond-design.md §2): a folder's files past 13 a
// side are upgraded into a fern of pseudo-branches on the Fibonacci ladder.
// Pure whole-number code: a count and the settings in, a slot tree out. The
// shape depends on the COUNT only (count fixes geometry, text is projection).

export interface FrondCapBand { pairs: number; cap: number }

export interface FrondConfig {
  /** Off (absent or false) = today's long lief runs, bit-identical. */
  enabled: boolean;
  /** Loose liefs a side before the first upgrade; the stem has 2·side slots. */
  side: number;
  /** Cap on a pseudo-branch's slots A SIDE at frond levels 1…ladder.length,
   *  like `side` (founder, 14 October 2026): 8 = a pseudo-branch of 16 slots.
   *  The Fibonacci run 13 · 8 · 5 · 3 · 2 a side, all the way down. */
  ladder: number[];
  /** uniform: every level-1 slot caps at ladder[0]. caps: level-1 caps fall
   *  along the stem by pair (capBands, base first; caps a side too). Deeper
   *  levels keep ladder. */
  taper: "uniform" | "caps" | "pyramid" | "even";
  capBands: FrondCapBand[];
  /** fixed: every pseudo-branch departs at one angle (the decay floor when it
   *  is above 0, else angleDeg). continuation: the normal branch rules. */
  angleMode: "fixed" | "continuation";
  angleDeg: number;
  /** Fold step: pseudo-branches (and their liefs) are scaled by φ^foldStep
   *  against a real branch at the same depth, so real folders lead from a
   *  wide view. once: one step at the fold, deeper folds keep the normal
   *  depth taper. perLevel: φ^(foldStep·level). 0 = same size as real. */
  foldStep: number;
  foldMode: "once" | "perLevel";
  /** The frond's own depth taper: a level-L pseudo-branch is its folder's size
   *  × levelScale^L (× the fold step). Independent of sizing.childScale, which
   *  then sets only the taper between real branches. Equal to childScale =
   *  sized as a real child L levels deeper. */
  levelScale: number;
  /** A frond's lead-in (founder, 18 November 2026: the last small branch
   *  before a big frond was swallowed): the gap before a folder's first
   *  pseudo-branch is widened by this share of that pseudo-branch's length
   *  (the base one, the longest), so it grows with the frond. Absent/0 = off. */
  leadIn?: number;
  /** The branch buffer for pseudo-branch forks (founder, 18 November 2026:
   *  a frond's regular geometry can sit tighter than real branches). Absent =
   *  clearance.branchBuffer, as every other fork. */
  buffer?: number;
  /** The pseudo-stems' line (founder's trial, 8 December 2026). straight
   *  (absent = straight, bit-identical): as every branch. gentle: one gentle
   *  curve, no spiral (src/curves/gentle.ts): the heading turns
   *  by `bendDeg` along the whole stem, smoothly and one way, leaving the fork
   *  and reaching the tip straight; mirrored by side, so a frond's two sides
   *  bend as a pair. Real branches are never curved by it. */
  curve?: "straight" | "gentle";
  /** A gentle pseudo-stem's whole turn, degrees, back toward its parent's
   *  heading (toward the folder's tip, as a fern's pinnae). Held to 0…45 by
   *  the size pass: a bend away from the parent crosses neighbours. */
  bendDeg?: number;
}

export const defaultFrondConfig: FrondConfig = {
  enabled: false,
  side: 13,
  ladder: [8, 5, 3, 2],
  taper: "uniform",
  capBands: [{ pairs: 5, cap: 8 }, { pairs: 4, cap: 5 }, { pairs: 4, cap: 3 }],
  angleMode: "fixed",
  angleDeg: 42,
  foldStep: 0,
  foldMode: "once",
  levelScale: 1,
  curve: "straight",
  // 20°: a bend the eye reads as a curve, not a wave (founder's trial, 8 December 2026).
  bendDeg: 20,
};

export type FrondSlot = { kind: "lief" } | { kind: "branch"; slots: FrondSlot[] };

const LIEF: FrondSlot = { kind: "lief" };

function validate(cfg: FrondConfig): void {
  if (!(Number.isInteger(cfg.side) && cfg.side >= 1)) throw new Error(`frond: side must be an integer ≥ 1 (got ${cfg.side})`);
  if (cfg.ladder.length === 0 || cfg.ladder.some((r) => !(Number.isInteger(r) && r >= 1))) {
    throw new Error(`frond: every ladder rung must be an integer ≥ 1 (got ${cfg.ladder.join(",")})`);
  }
  if (cfg.taper === "caps" && cfg.capBands.some((b) => !(Number.isInteger(b.cap) && b.cap >= 1) || b.pairs < 0)) {
    throw new Error("frond: every cap band needs an integer cap ≥ 1 and pairs ≥ 0");
  }
}

/** Slots of a pseudo-branch at level L (1-based): its rung, both sides. */
const ladderSlots = (cfg: FrondConfig, level: number): number => 2 * cfg.ladder[level - 1]!;

/** Level-1 slot cap of stem slot p (0-based, base first; slots alternate
 *  sides, so pair = ⌊p/2⌋). Pairs past the last band take the last band's cap. */
function level1Cap(p: number, cfg: FrondConfig): number {
  if (cfg.taper === "uniform") return ladderSlots(cfg, 1);
  const pair = Math.floor(p / 2);
  let seen = 0;
  for (const b of cfg.capBands) {
    seen += b.pairs;
    if (pair < seen) return 2 * b.cap;
  }
  const last = cfg.capBands[cfg.capBands.length - 1];
  return last ? 2 * last.cap : ladderSlots(cfg, 1);
}

/** Full capacity of ONE segment (26 stem slots at the defaults). */
export function frondCapacity(cfg: FrondConfig): number {
  validate(cfg);
  if (cfg.taper === "pyramid") return pyramidCapacity(PYRAMID_STEM, PYRAMID_LEVELS);
  if (cfg.taper === "even") return evenCapacity(PYRAMID_STEM, PYRAMID_LEVELS);
  const deeper = cfg.ladder.slice(1).reduce((a, r) => a * 2 * r, 1);
  let level1 = 0;
  for (let p = 0; p < 2 * cfg.side; p++) level1 += level1Cap(p, cfg);
  return level1 * deeper;
}

/** A leaf slot at the current level: its path from the stem (each index
 *  counted from its parent's base) and how many files it holds. */
interface Cell { path: number[]; m: number }

/** Visit order (spec §2.2): base first, position-major — compare the deepest
 *  index first, the stem slot last. */
function visitCmp(a: Cell, b: Cell): number {
  for (let d = a.path.length - 1; d >= 0; d--) {
    const x = a.path[d]! - b.path[d]!;
    if (x !== 0) return x;
  }
  return 0;
}

/** Turn the final cells (in path order) back into a slot tree. */
function materialise(cells: Cell[], depth: number): FrondSlot[] {
  const out: FrondSlot[] = [];
  let i = 0;
  while (i < cells.length) {
    const key = cells[i]!.path[depth]!;
    let j = i;
    while (j < cells.length && cells[j]!.path[depth] === key) j++;
    const group = cells.slice(i, j);
    if (group.length === 1 && group[0]!.path.length === depth + 1) {
      const m = group[0]!.m;
      out.push(m === 1 ? LIEF : { kind: "branch", slots: Array.from({ length: m }, () => LIEF) });
    } else {
      out.push({ kind: "branch", slots: materialise(group, depth + 1) });
    }
    i = j;
  }
  return out;
}

/** One segment holding n ≤ frondCapacity(cfg) files. */
function segmentPlan(n: number, cfg: FrondConfig): FrondSlot[] {
  const S = 2 * cfg.side;
  if (n <= S) return Array.from({ length: n }, () => LIEF);
  let cells: Cell[] = Array.from({ length: S }, (_, p) => ({ path: [p], m: 1 }));
  let remaining = n - S;
  for (let level = 1; level <= cfg.ladder.length; level++) {
    const capOf = (c: Cell): number => (level === 1 ? level1Cap(c.path[0]!, cfg) : ladderSlots(cfg, level));
    const order = [...cells].sort(visitCmp);
    // Rounds: each visits every cell in visit order and adds one file to each
    // cell still under its cap.
    let progressed = true;
    while (remaining > 0 && progressed) {
      progressed = false;
      for (const c of order) {
        if (remaining === 0) break;
        if (c.m < capOf(c)) { c.m++; remaining--; progressed = true; }
      }
    }
    if (remaining === 0) return materialise(cells, 0);
    // Level complete (every cell at its cap): each cell's m files become m
    // cells one level deeper, each holding one file.
    cells = cells.flatMap((c) => Array.from({ length: c.m }, (_, i) => ({ path: [...c.path, i], m: 1 })));
  }
  if (remaining > 0) throw new Error(`frond: ${n} exceeds one segment's capacity`);
  return materialise(cells, 0);
}

/** The stem's slots, base → tip. Past one segment's capacity the stem grows
 *  further segments at its tip (spec §2.4): the first g − 1 are full, the tip
 *  segment holds the rest, laid out by the same ladder. */
export function frondPlan(n: number, cfg: FrondConfig): FrondSlot[] {
  validate(cfg);
  const cap = frondCapacity(cfg);
  const plan = cfg.taper === "pyramid" ? pyramidPlan : cfg.taper === "even" ? evenPlan : segmentPlan;
  if (n <= cap) return plan(n, cfg);
  const g = Math.ceil(n / cap);
  const out: FrondSlot[] = [];
  for (let k = 0; k < g - 1; k++) out.push(...plan(cap, cfg));
  out.push(...plan(n - (g - 1) * cap, cfg));
  return out;
}

export function countFrondFiles(slots: FrondSlot[]): number {
  let n = 0;
  for (const s of slots) n += s.kind === "lief" ? 1 : countFrondFiles(s.slots);
  return n;
}

// ── The pyramid (SPIKE, founder 17 November 2026) ──────────────────────────
// A stem of 20 slots, loose at first. Past 20 files, loose files are replaced
// by pseudo-branches from the base up: each stage, every existing pair grows
// one Fibonacci step and a new pair of 3 starts above them, so the frond is
// pyramidal at every count. Full: two pairs each of 21, 13, 8, 5, 3 (200
// files). Then the motif repeats inside: a branch of m files takes the tip end
// of the motif (its last m caps), so short branches grow small branches.

/** Loose files on a frond's stem before the first pseudo-branch. */
export const PYRAMID_STEM = 20;
/** Folding levels before the stem grows another segment (≈ 47,000 files). */
export const PYRAMID_LEVELS = 4;
/** The rungs: 1 = a loose lief, then the Fibonacci branch sizes. */
const RUNGS = [1, 3, 5, 8, 13, 21];
/** The motif's per-slot caps, base → tip: four each of 21, 13, 8, 5, 3. */
const MOTIF = [21, 13, 8, 5, 3].flatMap((r) => [r, r, r, r]);

/** Per-slot caps for a stem of m slots, base → tip: the tip end of the motif
 *  (longer stems repeat 21 at the base). */
export function pyramidCaps(m: number): number[] {
  return m > MOTIF.length ? [...Array<number>(m - MOTIF.length).fill(21), ...MOTIF] : MOTIF.slice(MOTIF.length - m);
}

export function pyramidCapacity(m: number, levels: number): number {
  if (levels === 0) return m;
  return pyramidCaps(m).reduce((a, c) => a + pyramidCapacity(c, levels - 1), 0);
}

const rungIndex = (cap: number): number => {
  let i = 0;
  while (i + 1 < RUNGS.length && RUNGS[i + 1]! <= cap) i++;
  return i;
};

/** The size a slot (its index p among its parent's slots, base first) aims for
 *  at stage t: loose until its pair's turn, then one rung per stage, to its cap. */
function stageTarget(p: number, cap: number, t: number): number {
  const steps = t - Math.floor(p / 2);
  if (steps < 0) return 1;
  return RUNGS[Math.min(steps + 1, rungIndex(cap))]!;
}

interface PCell { path: number[]; m: number; cap: number }

function pyramidPlan(n: number, _cfg: FrondConfig): FrondSlot[] {
  const S = PYRAMID_STEM;
  if (n <= S) return Array.from({ length: n }, () => LIEF);
  const caps0 = pyramidCaps(S);
  let cells: PCell[] = Array.from({ length: S }, (_, p) => ({ path: [p], m: 1, cap: caps0[p]! }));
  let remaining = n - S;
  for (let level = 1; level <= PYRAMID_LEVELS; level++) {
    const order = [...cells].sort(visitCmp);
    // Stages: each lifts every slot toward its stage target, in rounds of one
    // file per slot in visit order, so slots at one stage grow evenly.
    for (let t = 0; remaining > 0; t++) {
      const target = (c: PCell) => stageTarget(c.path[c.path.length - 1]!, c.cap, t);
      let progressed = true, any = false;
      while (remaining > 0 && progressed) {
        progressed = false;
        for (const c of order) {
          if (remaining === 0) break;
          if (c.m < target(c)) { c.m++; remaining--; progressed = any = true; }
        }
      }
      if (!any && order.every((c) => c.m >= c.cap)) break; // level full
    }
    if (remaining === 0) return materialise(cells, 0);
    cells = cells.flatMap((c) => {
      const caps = pyramidCaps(c.m);
      return Array.from({ length: c.m }, (_, i) => ({ path: [...c.path, i], m: 1, cap: caps[i]! }));
    });
  }
  if (remaining > 0) throw new Error(`frond: ${n} exceeds one pyramid segment's capacity`);
  return materialise(cells, 0);
}

// ── The even pyramid (SPIKE, founder 18 November 2026) ─────────────────────
// Every file sits at the SAME fold depth: the shallowest that holds them all.
// Up to 20 files: loose. Past that, every file is on a pseudo-branch, and past
// a level's capacity every branch subdivides. A stem of p pairs carries
// Fibonacci weights base → tip (3 | 5 3 | 8 5 3 | 13 8 5 3 | 21 13 8 5 3, then
// doubled from the base up to ten pairs); it uses the fewest pairs that hold
// its files, shared out in proportion to what each slot can hold.

const EVEN_MIN_LEAF = 2; // a file-holding pseudo-branch holds at least 2

/** Per-slot weights (both sides, base → tip) of a stem with p pairs. */
export function evenWeights(p: number): number[] {
  const R = [21, 13, 8, 5, 3];
  const pairs = p <= 5 ? R.slice(5 - p) : [...R.slice(0, p - 5).flatMap((r) => [r, r]), ...R.slice(p - 5)];
  return pairs.flatMap((r) => [r, r]);
}
/** Pairs a stem of weight w may carry (its file slots, two a pair, at most 10). */
const evenMaxPairs = (w: number): number => Math.max(1, Math.min(10, Math.floor(w / 2)));

const evenCapMemo = new Map<string, number>();
/** Files a slot of weight w holds with its files `d` folds below it (d = 0: w files). */
export function evenCapacity(w: number, d: number): number {
  if (d === 0) return w;
  const key = `${w}|${d}`;
  const hit = evenCapMemo.get(key);
  if (hit !== undefined) return hit;
  const v = evenWeights(evenMaxPairs(w)).reduce((a, x) => a + evenCapacity(x, d - 1), 0);
  evenCapMemo.set(key, v);
  return v;
}
/** Fewest files a slot needs to be a genuine d-fold subtree (2 per leaf branch, 2 slots a stem). */
const evenMin = (d: number): number => EVEN_MIN_LEAF * 2 ** d;

/** n files split over weights in proportion to caps, each ≥ min, base first on ties. */
function share(n: number, caps: number[], min: number): number[] {
  const total = caps.reduce((a, c) => a + c, 0);
  const ideal = caps.map((c) => (n * c) / total);
  const out = ideal.map((x, i) => Math.min(caps[i]!, Math.max(min, Math.floor(x))));
  let left = n - out.reduce((a, x) => a + x, 0);
  const order = ideal.map((x, i) => ({ i, f: x - Math.floor(x) })).sort((a, b) => b.f - a.f || a.i - b.i);
  while (left > 0) { let moved = false; for (const { i } of order) { if (left === 0) break; if (out[i]! < caps[i]!) { out[i]!++; left--; moved = true; } } if (!moved) break; }
  while (left < 0) { let moved = false; for (let k = order.length - 1; k >= 0 && left < 0; k--) { const i = order[k]!.i; if (out[i]! > min) { out[i]!--; left++; moved = true; } } if (!moved) break; }
  return out;
}

/** A stem of weight w holding n files with every file d folds below it. */
function evenStem(n: number, w: number, d: number): FrondSlot[] {
  if (d === 0) return Array.from({ length: n }, () => LIEF);
  const maxP = evenMaxPairs(w);
  let p = 1;
  while (p < maxP && evenWeights(p).reduce((a, x) => a + evenCapacity(x, d - 1), 0) < n) p++;
  const capOf = (q: number) => evenWeights(q).reduce((a, x) => a + evenCapacity(x, d - 1), 0);
  // Never more slots than the files can fill at their minimum, while the rest still fit.
  while (p > 1 && 2 * p * evenMin(d - 1) > n && capOf(p - 1) >= n) p--;
  const ws = evenWeights(p);
  const sizes = share(n, ws.map((x) => evenCapacity(x, d - 1)), Math.max(1, Math.min(evenMin(d - 1), Math.floor(n / ws.length))));
  return ws.map((x, i) => ({ kind: "branch", slots: evenStem(sizes[i]!, x, d - 1) }) as FrondSlot);
}

function evenPlan(n: number, _cfg: FrondConfig): FrondSlot[] {
  let d = 0;
  while (evenCapacity(PYRAMID_STEM, d) < n) d++;
  return evenStem(n, PYRAMID_STEM, d);
}
