// Span labels (frond spec §6.3): a pseudo-branch is named by the span it holds,
// from its first and last files in sort order. Text is projection — the frond's
// shape never depends on it.
import type { FileSortKey, HierarchyNode } from "../types.ts";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

interface Parts { y: number; mo: number; d: number }

// Building an Intl.DateTimeFormat is costly and a big frond names thousands of spans.
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string | undefined): Intl.DateTimeFormat {
  const k = timeZone ?? "";
  let f = formatters.get(k);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", {
      timeZone, year: "numeric", month: "numeric", day: "numeric",
    });
    formatters.set(k, f);
  }
  return f;
}

function parts(iso: string, timeZone: string | undefined): Parts | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const p: Record<string, number> = {};
  for (const x of formatter(timeZone).formatToParts(new Date(t))) if (x.type !== "literal") p[x.type] = Number(x.value);
  return { y: p.year!, mo: p.month! - 1, d: p.day! };
}

const two = (n: number): string => String(n).padStart(2, "0");
const dayMon = (p: Parts): string => `${p.d} ${MON[p.mo]}`;

/** Days, never times (founder's review, 11 Nov 2026: a time never said which
 *  day it meant). Neighbouring spans on one day share its label; their order
 *  still shows which is newer. `year` ends a span within one year with that
 *  year (founder, 19 Nov 2026: the month alone is confusing). */
function dateSpan(a: Parts, b: Parts, year: boolean): string {
  if (a.y !== b.y) {
    return Math.floor(a.y / 100) === Math.floor(b.y / 100) ? `${a.y}–${two(b.y % 100)}` : `${a.y}–${b.y}`;
  }
  const y = year ? ` ${a.y}` : "";
  if (a.mo !== b.mo) return `${dayMon(a)}–${dayMon(b)}${y}`;
  if (a.d !== b.d) return `${a.d}–${b.d} ${MON[a.mo]}${y}`;
  return dayMon(a) + y;
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

const isDigit = (c: string | undefined): boolean => c !== undefined && c >= "0" && c <= "9";
/** Code points kept per side; a longer side shows its tail behind "…" so the
 *  label stays short (meristem names are capped at 200 chars). */
const SIDE_TAIL = 24;

function nameSpan(a: string, b: string): string {
  // By code point, so a cut never splits a surrogate pair.
  const ca = Array.from(a), cb = Array.from(b);
  let i = 0;
  while (i < ca.length && i < cb.length && ca[i]!.toLowerCase() === cb[i]!.toLowerCase()) i++;
  if (i === ca.length && i === cb.length) return clip(Array.from(a));
  // The name sort is natural: a difference in or just after a number reads
  // whole numbers on both sides ("IMG-8–IMG-15", not "IMG-8–IMG-1").
  const numeric = isDigit(ca[i]) || isDigit(cb[i]) || (i > 0 && isDigit(ca[i - 1]));
  const end = (c: string[]): number => {
    if (!numeric) return Math.min(c.length, i + 1);
    let e = i;
    while (e < c.length && isDigit(c[e])) e++;
    return e > i || (i > 0 && isDigit(c[i - 1])) ? e : Math.min(c.length, i + 1);
  };
  const side = (c: string[]): string => {
    const cut = c.slice(0, end(c));
    if (cut.length > 0) cut[0] = cap(cut[0]!);
    return clip(cut);
  };
  return `${side(ca)}–${side(cb)}`;
}

function clip(c: string[]): string {
  return c.length > SIDE_TAIL ? `…${c.slice(-SIDE_TAIL).join("")}` : c.join("");
}

// As fileComparator orders them: a photo's date taken stands in for its created date.
const born = (n: HierarchyNode): string | undefined => n.takenAt ?? n.createdAt;
const iso = (n: HierarchyNode, key: FileSortKey): string | undefined => (key === "modified" ? n.modifiedAt ?? born(n) : born(n));

/** The span text for a pseudo-branch holding `first` … `last` (sort order).
 *  null when a date sort lacks a date on either end. `timeZone` undefined =
 *  the viewer's local zone (tests pass "UTC"). `year`: see dateSpan. */
export function spanLabel(first: HierarchyNode, last: HierarchyNode, key: FileSortKey, timeZone?: string, year = false): string | null {
  if (key === "name") return nameSpan(first.name, last.name);
  const ia = iso(first, key), ib = iso(last, key);
  if (!ia || !ib) return null;
  const a = parts(ia, timeZone), b = parts(ib, timeZone);
  return a && b ? dateSpan(a, b, year) : null;
}

/** Whether a frond's span labels need the year: false only when its files
 *  (ends `first`, `last` in sort order) all sit in `now`'s year, where the
 *  year would repeat on every span and say nothing. */
export function spansNeedYear(first: HierarchyNode, last: HierarchyNode, key: FileSortKey, now: number, timeZone?: string): boolean {
  if (key === "name") return false;
  const ia = iso(first, key), ib = iso(last, key);
  const a = ia ? parts(ia, timeZone) : null, b = ib ? parts(ib, timeZone) : null;
  const y = parts(new Date(now).toISOString(), timeZone)?.y;
  return !(a && b && a.y === y && b.y === y);
}
