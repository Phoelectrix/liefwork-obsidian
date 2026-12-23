// A hinted picture is an address (an http(s) URL or a same-origin path such as
// /thumbs/a.png), where every other picture key is a path in the coral. A
// same-origin address and a path key cannot be told apart by their shape alone
// (a folder may be named "https:" or "url:"), so the app marks an address where
// it copies the hint onto the tree (stores/tree.svelte.ts) with a prefix that
// begins with "//". A path key is the node's tree path: root-relative, never
// starting with "/", and a path segment is never empty, so no path key can
// begin "//". (A NUL-led marker would be refused by the engine's validation:
// a picture is 1-2,048 chars with no NUL.) The engine and the renderer treat
// the key as opaque; the broker and the browser adapter read it.

/** What every marked address key starts with. */
export const ADDRESS_MARK = "//url:";

/** Whether a hint's `picture` is an address (as the engine's hint reader
 *  validated it) rather than a path: an absolute http(s) URL, or a path
 *  starting with a single "/". */
export const looksLikeAddress = (s: string): boolean =>
  /^https?:\/\//i.test(s) || (s.startsWith("/") && !s.startsWith("//"));

/** The engine accepts a picture of at most this many characters. */
const MAX_KEY = 2048;

/** The picture key for a hinted picture: addresses are marked, paths stay as
 *  they are. An address too long to carry the marker within the engine's
 *  2,048 characters gives undefined (the entry has no picture). */
export const pictureKeyForHint = (picture: string): string | undefined => {
  if (!looksLikeAddress(picture)) return picture;
  const key = ADDRESS_MARK + picture;
  return key.length <= MAX_KEY ? key : undefined;
};

/** True for a marked address key: it is never joined to the coral's root. */
export const isPictureAddress = (key: string): boolean => key.startsWith(ADDRESS_MARK);

/** The address a marked key holds. */
export const addressOf = (key: string): string => key.slice(ADDRESS_MARK.length);
