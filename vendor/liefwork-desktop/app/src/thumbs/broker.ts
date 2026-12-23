// The app's picture source (spec 2026-10-29 §4): answers the viewer's dims and
// bitmap reads from what it holds, and turns its asks into thumb:// fetches.
// Latest-wins per caller (a screen want replaces the screen's asks, a lens want
// the lens's; in-flight fetches finish and are kept), dims before pictures
// (the pictures' own dims first, the rest in chunks), priority selected → lens
// → screen then largest first, decoded off-frame before the coral is told,
// news coalesced to at most one onChange per 100 ms. A bitmap evicted for room
// is not fetched again while the screen asks for the same pictures.
import type { PictureAsk, PictureDims, PictureSource } from "../../../viewer/src/pictures";
import type { MediaDims } from "./media-dims";
import { joinPath } from "../paths";
import { createBitmapStore } from "./bitmap-store";
import { isPictureAddress } from "./picture-address";
import { BUCKET_RANK, bucketFor, thumbUrl, type Bucket } from "./thumb-url";

export interface ThumbBrokerDeps {
  mediaDims: MediaDims;
  fetch: typeof fetch;
  decode: (b: Blob) => Promise<ImageBitmap>;
  /** The open root's absolute path; asks' paths are relative to it. */
  root: () => string;
  schedule?: (fn: () => void, ms: number) => () => void;
  maxInFlight?: number;
  /** The bitmap store's cap (bytes); default 96 MB. */
  capBytes?: number;
}

export interface ThumbBroker extends PictureSource {
  /** Something arrived: `dimsChanged` when any file's shape (or no-picture) changed. */
  onChange(cb: (dimsChanged: boolean) => void): void;
  /** A new root: drops pending and in-flight work, dims and held bitmaps. */
  setRoot(): void;
  stats(): { held: number; mb: number; inFlight: number; pending: number };
}

/** What an address fetch carries besides the signal: the size asked. */
export type AddressInit = RequestInit & { bucket: Bucket };

interface InFlight { path: string; bucket: Bucket }

const COALESCE_MS = 100;
/** Paths per mediaDims call: a long answer never holds up the pictures' own. */
const DIMS_CHUNK = 128;
const chunks = <T>(xs: T[], n: number): T[][] =>
  Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, (i + 1) * n));
const isAbort = (e: unknown) => (e as { name?: unknown } | null)?.name === "AbortError";
const flightKey = (path: string, bucket: Bucket) => `${path}\u0000${bucket}`;
const PRIORITY: Record<PictureAsk["priority"], number> = { selected: 0, lens: 1, screen: 2 };

const defaultSchedule = (fn: () => void, ms: number) => {
  const t = setTimeout(fn, ms);
  return () => clearTimeout(t);
};

export function createThumbBroker(deps: ThumbBrokerDeps): ThumbBroker {
  const schedule = deps.schedule ?? defaultSchedule;
  const maxInFlight = deps.maxInFlight ?? 6;
  /** Paths evicted for room while the screen asked for the same pictures. */
  let evicted = new Set<string>();
  const store = createBitmapStore(deps.capBytes, (p) => evicted.add(p));
  const listeners: ((dimsChanged: boolean) => void)[] = [];

  /** Bumped by setRoot: work begun under an older generation is discarded. */
  let gen = 0;
  /** Known dims; null = no picture. Absent = unknown. */
  let dims = new Map<string, PictureDims | null>();
  /** Paths whose dims were asked (answered or in flight) this root. */
  let dimsAsked = new Set<string>();
  let dimsInFlight = new Set<string>();
  /** The `v` each path was last asked with: a different one is a changed file. */
  let seenV = new Map<string, number | undefined>();
  let pending: PictureAsk[] = [];
  /** The latest screen want's asks (with its selected ones), and the lens's:
   *  each caller's latest wins, without wiping the other's. */
  let screenAsks: PictureAsk[] = [];
  let lensAsks: PictureAsk[] = [];
  /** The paths the latest screen want asked pictures of: a different set starts
   *  a new generation, which may fetch what the last one evicted. */
  let screenPics = new Set<string>();
  /** Fetches under way, one per path and bucket (each counts against the cap). */
  let inFlight = new Map<string, InFlight>();
  let aborts = new AbortController();
  let warned = false;
  let warnedReject = false;

  let cancelNotify: (() => void) | null = null;
  let notifyDims = false;
  function notify(dimsChanged: boolean): void {
    notifyDims ||= dimsChanged;
    if (cancelNotify) return;
    cancelNotify = schedule(() => {
      const d = notifyDims;
      cancelNotify = null;
      notifyDims = false;
      for (const cb of listeners) cb(d);
    }, COALESCE_MS);
  }

  const abs = (path: string) => joinPath(deps.root(), path);

  /** A changed file: forget what was known about its old self. Its fetches
   *  and dims still under way are disowned, so what they bring is discarded. */
  function forget(path: string): void {
    store.delete(path);
    dims.delete(path);
    dimsAsked.delete(path);
    dimsInFlight.delete(path);
    evicted.delete(path);
    for (const [k, f] of inFlight) if (f.path === path) inFlight.delete(k);
  }

  function askDims(paths: string[]): void {
    if (!paths.length) return;
    // An address is no path: its size is not asked of the host but learned from
    // the bitmap (see `start`).
    paths = paths.filter((p) => !isPictureAddress(p));
    if (!paths.length) return;
    const g = gen;
    const vs = paths.map((p) => seenV.get(p));
    /** Still this file's question (not a changed file's old one). */
    const current = (i: number) => seenV.get(paths[i]!) === vs[i];
    for (const p of paths) { dimsAsked.add(p); dimsInFlight.add(p); }
    deps.mediaDims(paths.map(abs)).then(
      (answers) => {
        if (g !== gen) return;
        let changed = false;
        paths.forEach((p, i) => {
          if (!current(i)) return;
          dimsInFlight.delete(p);
          const a = answers[i];
          if (a === 0) { dims.set(p, null); changed = true; }
          else if (Array.isArray(a)) { dims.set(p, { w: a[0], h: a[1] }); changed = true; }
        });
        if (changed) notify(true);
        pump();
      },
      () => {
        if (g !== gen) return;
        paths.forEach((p, i) => { if (current(i)) { dimsInFlight.delete(p); dimsAsked.delete(p); } });
        pump();
      },
    );
  }

  /** The picture asks worth fetching, best first, one per path. */
  function queueOf(asks: PictureAsk[]): PictureAsk[] {
    const byPath = new Map<string, PictureAsk>();
    for (const a of asks) {
      if (a.dimsOnly) continue;
      const prev = byPath.get(a.path);
      byPath.set(a.path, !prev ? a : {
        ...prev,
        priority: PRIORITY[a.priority] < PRIORITY[prev.priority] ? a.priority : prev.priority,
        devicePx: Math.max(a.devicePx, prev.devicePx),
      });
    }
    return [...byPath.values()]
      .filter((a) => !covered(a))
      .sort((a, b) => PRIORITY[a.priority] - PRIORITY[b.priority] || b.devicePx - a.devicePx);
  }

  /** Nothing to fetch: no picture, evicted this generation (a lens ask aside:
   *  it asks once), or an equal or larger one held or coming. */
  function covered(a: PictureAsk): boolean {
    if (dims.get(a.path) === null) return true;
    if (a.priority !== "lens" && evicted.has(a.path)) return true;
    const need = BUCKET_RANK[bucketFor(a.devicePx)];
    const held = store.get(a.path);
    if (held && BUCKET_RANK[held.bucket] >= need) return true;
    for (const f of inFlight.values()) if (f.path === a.path && BUCKET_RANK[f.bucket] >= need) return true;
    return false;
  }

  function pump(): void {
    const waiting: PictureAsk[] = [];
    while (pending.length && inFlight.size < maxInFlight) {
      const a = pending.shift()!;
      if (dimsInFlight.has(a.path)) { waiting.push(a); continue; } // dims first
      if (covered(a)) continue;
      start(a);
    }
    pending = [...waiting, ...pending];
  }

  function start(a: PictureAsk): void {
    const g = gen;
    const bucket = bucketFor(a.devicePx);
    const signal = aborts.signal;
    const key = flightKey(a.path, bucket);
    const flight: InFlight = { path: a.path, bucket };
    inFlight.set(key, flight);
    /** Still wanted: same root, not disowned, and the file not changed since. */
    const live = () => g === gen && inFlight.get(key) === flight && seenV.get(a.path) === a.v;
    /** Ends the fetch; false when its result must be discarded. */
    const done = () => {
      if (!live()) return false;
      inFlight.delete(key);
      return true;
    };
    const noPicture = () => { dims.set(a.path, null); notify(true); };
    void (async () => {
      let res: Response;
      try {
        // An address is fetched as it is (the adapter reads it); a path is a thumb:// URL.
        res = await (isPictureAddress(a.path)
          ? deps.fetch(a.path, { signal, bucket } as AddressInit)
          : deps.fetch(thumbUrl(bucket, abs(a.path), a.v), { signal }));
      } catch (e) {
        if (import.meta.env?.DEV && !warnedReject && !isAbort(e)) {
          warnedReject = true;
          console.warn(`thumb: fetch failed for ${a.path}`, e);
        }
        if (done()) pump(); // transient (or aborted): a later want asks again
        return;
      }
      if (!live()) return;
      if (res.status !== 200) {
        if (!done()) return;
        if (res.status === 204) noPicture(); // the OS has none, for this v
        else if (res.status !== 503) { // 503 is transient: not marked
          if (import.meta.env?.DEV && !warned) {
            warned = true;
            console.warn(`thumb: ${res.status} for ${a.path} (no picture this session)`);
          }
          noPicture();
        }
        pump();
        return;
      }
      let bmp: ImageBitmap;
      try {
        bmp = await deps.decode(await res.blob());
      } catch {
        if (done()) pump(); // like a 503: not marked, a later want asks again
        return;
      }
      if (!done()) { bmp.close(); return; }
      store.put(a.path, bucket, bmp);
      const shaped = dims.get(a.path) === undefined && bmp.width > 0 && bmp.height > 0;
      if (shaped) dims.set(a.path, { w: bmp.width, h: bmp.height }); // e.g. a video's poster
      notify(shaped);
      pump();
    })();
  }

  return {
    dims: (path) => dims.get(path),
    bitmap: (path) => store.get(path)?.bmp,
    want(asks) {
      for (const a of asks) {
        if (seenV.has(a.path) && seenV.get(a.path) !== a.v) forget(a.path);
        seenV.set(a.path, a.v);
      }
      const lens = asks.filter((a) => a.priority === "lens");
      if (lens.length > 0) lensAsks = lens;
      // A lens-only want leaves the screen's asks be.
      if (lens.length === 0 || lens.length < asks.length) {
        screenAsks = asks.filter((a) => a.priority !== "lens");
        const pics = new Set(screenAsks.filter((a) => !a.dimsOnly).map((a) => a.path));
        if (pics.size !== screenPics.size || [...pics].some((p) => !screenPics.has(p))) evicted = new Set();
        screenPics = pics;
      }
      const unknown = (ps: string[]) => [...new Set(ps)].filter((p) => !dimsAsked.has(p) && !dims.has(p));
      const picPaths = unknown(asks.filter((a) => !a.dimsOnly).map((a) => a.path));
      const picSet = new Set(picPaths);
      const rest = unknown(asks.map((a) => a.path)).filter((p) => !picSet.has(p));
      for (const c of [...chunks(picPaths, DIMS_CHUNK), ...chunks(rest, DIMS_CHUNK)]) askDims(c);
      pending = queueOf([...screenAsks, ...lensAsks]);
      pump();
    },
    onChange(cb) { listeners.push(cb); },
    setRoot() {
      gen++;
      aborts.abort();
      aborts = new AbortController();
      cancelNotify?.();
      cancelNotify = null;
      notifyDims = false;
      dims = new Map();
      dimsAsked = new Set();
      dimsInFlight = new Set();
      seenV = new Map();
      pending = [];
      screenAsks = [];
      lensAsks = [];
      screenPics = new Set();
      evicted = new Set();
      inFlight = new Map();
      store.clear();
    },
    stats: () => ({ held: store.size(), mb: store.bytes() / 2 ** 20, inFlight: inFlight.size, pending: pending.length }),
  };
}
