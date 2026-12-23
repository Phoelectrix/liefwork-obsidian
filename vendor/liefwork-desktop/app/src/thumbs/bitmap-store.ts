// Decoded thumbnails held for painting: one bitmap per path (the largest
// bucket seen), least-recently-used eviction under a byte cap (w × h × 4),
// evicted bitmaps closed.
import { BITMAP_CAP_BYTES } from "../../../viewer/src/pictures";
import { BUCKET_RANK, type Bucket } from "./thumb-url";

export interface HeldBitmap { bmp: ImageBitmap; bucket: Bucket }

export interface BitmapStore {
  /** The path's bitmap, if held; marks it recent. */
  get(path: string): HeldBitmap | undefined;
  put(path: string, bucket: Bucket, bmp: ImageBitmap): void;
  /** Drops (and closes) the path's bitmap. */
  delete(path: string): void;
  bytes(): number;
  size(): number;
  clear(): void;
}

const bytesOf = (b: ImageBitmap) => b.width * b.height * 4;

/** `onEvict`: a path dropped to make room (not by delete or clear). */
export function createBitmapStore(capBytes = BITMAP_CAP_BYTES, onEvict?: (path: string) => void): BitmapStore {
  const held = new Map<string, HeldBitmap>(); // insertion order = recency, oldest first
  let total = 0;

  function drop(path: string): void {
    const h = held.get(path);
    if (!h) return;
    held.delete(path);
    total -= bytesOf(h.bmp);
    h.bmp.close();
  }

  return {
    get(path) {
      const h = held.get(path);
      if (h) { held.delete(path); held.set(path, h); }
      return h;
    },
    put(path, bucket, bmp) {
      const old = held.get(path);
      if (old && old.bmp !== bmp && BUCKET_RANK[old.bucket] > BUCKET_RANK[bucket]) {
        bmp.close();
        return;
      }
      if (old && old.bmp !== bmp) drop(path);
      else if (old) { held.delete(path); total -= bytesOf(old.bmp); }
      held.set(path, { bmp, bucket });
      total += bytesOf(bmp);
      // The newest always stays, even alone over the cap.
      for (const oldest of held.keys()) {
        if (total <= capBytes || held.size <= 1) break;
        drop(oldest);
        onEvict?.(oldest);
      }
    },
    delete: drop,
    bytes: () => total,
    size: () => held.size,
    clear() {
      for (const h of held.values()) h.bmp.close();
      held.clear();
      total = 0;
    },
  };
}
