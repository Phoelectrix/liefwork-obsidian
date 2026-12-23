// The thumb:// scheme's URLs (src-tauri thumb scheme). A URL is immutable: it
// carries the file's modifiedAt as `v`, which the server ignores, so a changed
// file gets a fresh URL instead of a stale cached picture.

export type Bucket = "s" | "m" | "l" | "xl";

/** Long-side device px per bucket. */
export const BUCKET_PX: Record<Bucket, number> = { s: 96, m: 256, l: 512, xl: 1024 };
export const BUCKET_RANK: Record<Bucket, number> = { s: 0, m: 1, l: 2, xl: 3 };

/** WebView2 serves custom schemes as http://<scheme>.localhost. */
export function isWindows(): boolean {
  return typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);
}

export function thumbUrl(bucket: Bucket, abs: string, v?: number, windows = isWindows()): string {
  const base = windows ? "http://thumb.localhost" : "thumb://localhost";
  const query = v === undefined ? "" : `?v=${v}`;
  return `${base}/${bucket}/${encodeURIComponent(abs)}${query}`;
}

/** The smallest bucket that covers `devicePx`, else the largest (`xl`): a
 *  picture zoomed past 512 device px asks for the 1024 one, so zooming in
 *  shows it clearer (founder, 16 November 2026). */
export function bucketFor(devicePx: number): Bucket {
  if (devicePx <= BUCKET_PX.s) return "s";
  if (devicePx <= BUCKET_PX.m) return "m";
  if (devicePx <= BUCKET_PX.l) return "l";
  return "xl";
}

/** The bucket and absolute path a `thumbUrl` names (either platform's form);
 *  null for anything else. */
export function parseThumbUrl(url: string): { bucket: Bucket; path: string } | null {
  const m = /^(?:thumb:\/\/localhost|http:\/\/thumb\.localhost)\/(s|m|l|xl)\/([^?#]*)/.exec(url);
  if (!m) return null;
  try {
    return { bucket: m[1] as Bucket, path: decodeURIComponent(m[2]!) };
  } catch {
    return null;
  }
}
