/// <reference types="node" />
/**
 * Pictures in the coral: an image or video lief is its picture. The renderer
 * draws them and the app's thumbnail broker decides what to fetch and keeps
 * it (both vendored); this module is their host in Obsidian.
 *
 * Where a thumbnail comes from, in order:
 *   1. The operating system, through Electron's nativeImage (macOS Quick
 *      Look, the Windows thumbnail cache): fast, cached by the system, and it
 *      covers HEIC, SVG, TIFF, PSD and video.
 *   2. Else the file itself, decoded by the browser and scaled down (PNG, JPG,
 *      GIF, WebP, BMP): Linux, or a file the system has no thumbnail for.
 *   3. Else none: the file stays an ordinary text lief.
 *
 * Everything is read in place. Nothing is written to the vault or to disk, and
 * nothing leaves the computer.
 */
import { FileSystemAdapter, TFile, type App } from "obsidian";
import {
  BUCKET_PX, createThumbBroker, extOf, HEADER_BYTES, imageDims, parseThumbUrl,
  type PictureAsk, type PictureSource, type ThumbBrokerDeps,
} from "./app-engine.ts";

/** Types with a picture. The renderer asks for every "image" type it knows,
 *  which includes files no system draws (Figma, Sketch, RAW): those stay text. */
const PICTURE_EXTS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "heic", "tif", "tiff", "svg", "psd",
  "mov", "mp4", "m4v", "avi", "mkv", "webm",
]);
/** Types the browser can decode itself, and whose size its header gives. */
const DECODABLE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp"]);
/** Larger image files are never read whole to be decoded (the system may still draw them). */
const MAX_DECODE_BYTES = 64 * 2 ** 20;
/** Nor are pictures of more pixels than this (a decode holds 4 bytes each). */
const MAX_DECODE_PIXELS = 80e6;

export function hasPictureType(path: string): boolean {
  return PICTURE_EXTS.has(extOf(path));
}

/** What pictures need of the vault. Paths are vault-relative. */
export interface PictureHost {
  /** The file's size and modified time, or null when it is not there. */
  stat(path: string): { size: number; mtime: number } | null;
  /** The file's first bytes (at most `bytes`). */
  head(path: string, bytes: number): Promise<Uint8Array>;
  read(path: string): Promise<ArrayBuffer>;
  /** The system's thumbnail, its long side about `px`; rejects when it has none. Null: no such system. */
  osThumbnail: ((path: string, px: number) => Promise<ImageBitmap>) | null;
  /** Timers on the window the coral is in now (a hidden window's are frozen). */
  schedule?: ThumbBrokerDeps["schedule"];
  /** Seams for tests. */
  decodeImage?: (b: Blob) => Promise<ImageBitmap>;
  scale?: (b: ImageBitmap, longSide: number) => Promise<ImageBitmap>;
}

export interface CoralPictures extends PictureSource {
  onChange(cb: (dimsChanged: boolean) => void): void;
  /** Drops everything held and under way. */
  destroy(): void;
}

/** The broker joins paths to a root with "/": a bare "/" root, taken off here. */
const ROOT = "/";
const vaultPath = (abs: string): string => abs.slice(ROOT.length);

/** `bmp` no longer than `longSide` (the original is closed when a smaller one replaces it). */
async function scaleDown(bmp: ImageBitmap, longSide: number): Promise<ImageBitmap> {
  const k = longSide / Math.max(bmp.width, bmp.height);
  if (k >= 1) return bmp;
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)));
  const ctx = canvas.getContext("2d");
  if (!ctx) return bmp;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return createImageBitmap(canvas);
}

/** At most `n` of `fn` at once. */
function limiter(n: number): <T>(fn: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (fn) => {
    if (running >= n) await new Promise<void>((r) => waiting.push(r));
    else running++;
    try {
      return await fn();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}

export function createCoralPictures(host: PictureHost): CoralPictures {
  const scale = host.scale ?? scaleDown;
  const decodeImage = host.decodeImage ?? ((b: Blob) => createImageBitmap(b));
  const heads = limiter(8);
  const decodes = limiter(2); // each holds a whole picture for a moment
  /** The finished bitmap rides from `fetch` to `decode` on its (empty) blob. */
  const made = new WeakMap<Blob, ImageBitmap>();

  /** The file's picture, no longer than `px`; null when there is none. */
  async function pictureOf(path: string, px: number): Promise<ImageBitmap | null> {
    const stat = host.stat(path);
    if (!stat || !hasPictureType(path)) return null;
    if (host.osThumbnail) {
      try {
        return await scale(await host.osThumbnail(path, px), px);
      } catch {
        // none from the system: an image can still be decoded here
      }
    }
    // Images only: a video would have to be read whole into memory.
    if (!DECODABLE_EXTS.has(extOf(path)) || stat.size > MAX_DECODE_BYTES) return null;
    return decodes(async () => {
      try {
        const bytes = await host.read(path);
        const d = imageDims(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, HEADER_BYTES)));
        if (d && d[0] * d[1] > MAX_DECODE_PIXELS) return null;
        return await scale(await decodeImage(new Blob([bytes])), px);
      } catch {
        return null;
      }
    });
  }

  const broker = createThumbBroker({
    root: () => ROOT,
    maxInFlight: 4,
    ...(host.schedule ? { schedule: host.schedule } : {}),
    mediaDims: (paths) => Promise.all(paths.map(async (abs) => {
      const path = vaultPath(abs);
      if (!hasPictureType(path) || !host.stat(path)) return 0 as const;
      if (!DECODABLE_EXTS.has(extOf(path))) return host.osThumbnail ? null : (0 as const); // the picture brings its size
      try {
        return await heads(async () => imageDims(await host.head(path, HEADER_BYTES)));
      } catch {
        return null;
      }
    })),
    // The broker's word for "make this thumbnail". Its thumb:// address only
    // names a file and a size: no request is ever made.
    fetch: (async (address: string, init?: RequestInit) => {
      const asked = parseThumbUrl(address);
      const bmp = asked ? await pictureOf(vaultPath(asked.path), BUCKET_PX[asked.bucket]) : null;
      if (init?.signal?.aborted) {
        bmp?.close();
        throw new DOMException("aborted", "AbortError");
      }
      const blob = new Blob([]);
      if (bmp) made.set(blob, bmp);
      return { status: bmp ? 200 : 204, ok: bmp !== null, blob: () => Promise.resolve(blob) };
    }) as unknown as ThumbBrokerDeps["fetch"],
    decode: (blob) => {
      const bmp = made.get(blob);
      made.delete(blob);
      return bmp ? Promise.resolve(bmp) : Promise.reject(new Error("not a picture made here"));
    },
  });

  return {
    dims: (path) => broker.dims(path),
    bitmap: (path, devicePx) => broker.bitmap(path, devicePx),
    // Each ask carries the file's modified time, so an edited picture is
    // fetched afresh (the coral's own nodes don't carry one).
    want: (asks: PictureAsk[]) =>
      broker.want(asks.map((a) => {
        const v = host.stat(a.path)?.mtime;
        return v === undefined ? a : { ...a, v };
      })),
    onChange: (cb) => broker.onChange(cb),
    destroy: () => broker.setRoot(),
  };
}

// ── Obsidian ────────────────────────────────────────────────────────────────

interface NativeThumbnail { isEmpty(): boolean; toPNG(): Uint8Array }
interface NativeImageModule {
  createThumbnailFromPath?: (path: string, size: { width: number; height: number }) => Promise<NativeThumbnail>;
}
interface NodeFsPromises {
  open(path: string, flags: string): Promise<{
    read(buf: Uint8Array, offset: number, length: number, position: number): Promise<{ bytesRead: number }>;
    close(): Promise<void>;
  }>;
}

/** Electron's and Node's modules at runtime (desktop only), typed locally as in vault-adapter.ts. */
function nodeRequire(id: string): unknown {
  try {
    return (window as unknown as { require?: (m: string) => unknown }).require?.(id);
  } catch {
    return undefined;
  }
}

/** The vault as a PictureHost. `schedule`: timers on the coral's own window. */
export function vaultPictureHost(app: App, schedule: PictureHost["schedule"]): PictureHost {
  const fileAt = (path: string): TFile | null => {
    const f = app.vault.getAbstractFileByPath(path);
    return f instanceof TFile ? f : null;
  };
  const read = (path: string): Promise<ArrayBuffer> => {
    const f = fileAt(path);
    return f ? app.vault.readBinary(f) : Promise.reject(new Error(`no such file: ${path}`));
  };
  const adapter = app.vault.adapter;
  const disk = adapter instanceof FileSystemAdapter ? adapter : null;
  const fs = disk ? (nodeRequire("node:fs") as { promises?: NodeFsPromises } | undefined)?.promises : undefined;
  const native = (nodeRequire("electron") as { nativeImage?: NativeImageModule } | undefined)?.nativeImage;
  const mac = process.platform === "darwin";

  return {
    stat: (path) => fileAt(path)?.stat ?? null,
    read,
    head: async (path, bytes) => {
      if (!disk || !fs) return new Uint8Array(await read(path)).subarray(0, bytes);
      const h = await fs.open(disk.getFullPath(path), "r");
      try {
        const buf = new Uint8Array(bytes);
        const { bytesRead } = await h.read(buf, 0, bytes, 0);
        return buf.subarray(0, bytesRead);
      } finally {
        await h.close();
      }
    },
    // Absent on Linux.
    osThumbnail: disk && typeof native?.createThumbnailFromPath === "function"
      ? async (path, px) => {
          // macOS draws at twice the size asked (its Retina copy), which is
          // the one toPNG gives and the only one in the picture's own shape:
          // getSize() and toBitmap() report it squashed to the square asked.
          const side = mac ? px / 2 : px;
          const img = await native.createThumbnailFromPath!(disk.getFullPath(path), { width: side, height: side });
          if (img.isEmpty()) throw new Error("empty thumbnail");
          return createImageBitmap(new Blob([img.toPNG() as BlobPart], { type: "image/png" }));
        }
      : null,
    schedule,
  };
}
