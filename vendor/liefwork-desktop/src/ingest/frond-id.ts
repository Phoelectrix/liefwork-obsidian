// Pseudo-branch (frond) id helpers. Dependency-free on purpose: the viewer and
// the public bundle import these without pulling in the layout engine.

const FROND_MARK = "\u0000frond:";

/** NUL cannot occur in a path, so a virtual id never collides with a real one. */
export function frondNodeId(folderId: string, path: number[]): string {
  return `${folderId}${FROND_MARK}${path.join(".")}`;
}

/** True for a pseudo-branch's virtual id (frondNodeId). */
export function isFrondNodeId(id: string): boolean {
  return id.includes(FROND_MARK);
}

/** A pseudo-branch's real folder id (any frond depth); other ids unchanged.
 *  Everything that turns a node into a filesystem path or a per-folder
 *  setting goes through here (frond spec §6.4). */
export function realFolderId(id: string): string {
  const i = id.indexOf(FROND_MARK);
  return i < 0 ? id : id.slice(0, i);
}

/** The slot path of a pseudo-branch's virtual id (frondNodeId); null for any other id. */
export function frondPath(id: string): number[] | null {
  const i = id.indexOf(FROND_MARK);
  if (i < 0) return null;
  const tail = id.slice(i + FROND_MARK.length);
  return tail === "" ? [] : tail.split(".").map(Number);
}
