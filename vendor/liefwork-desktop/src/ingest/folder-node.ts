/**
 * A plain, Obsidian-free representation of one node in the source tree.
 * A folder, a note, or a heading-within-a-note all share this shape — they
 * differ only by whether they carry `children`. Produced by the vault adapter,
 * consumed by `folderToHierarchy`.
 */
export interface FolderNode {
  /** Display name: folder name, note basename, or heading text. */
  name: string;
  /** Vault-relative path (notes), folder path, or `file.md#i-heading`
   *  (headings). The engine uses this as the node's stable identity. */
  path: string;
  /** ISO timestamp used for chronological (oldest-first) ordering. */
  createdAt?: string;
  /** ISO last-modified time (desktop scanner `modified_ms`). Drives the
   *  "modified" file sort (frond spec §5); absent = fall back to createdAt. */
  modifiedAt?: string;
  /** ISO time a photo or video was taken; the file sorts read it before `createdAt`. */
  takenAt?: string;
  /** Explicit per-branch sort key (frontmatter `order`). Overrides `createdAt`
   *  when present — durable, intentional order vs the fragile fs timestamp. */
  order?: number;
  /** Present on folders (and notes that have headings). Absent = a leaf. */
  children?: FolderNode[];
  /** Set by the vault adapter on every folder — the one producer that knows a
   *  node is a directory. Propagated to `HierarchyNode.isBranch` so an empty
   *  folder renders as a branch, not a lief. */
  isBranch?: boolean;
  /** File size in bytes (desktop scanner). Files only. Propagated to
   *  `HierarchyNode.size` → the file label's readout. */
  size?: number;
  /** Set by the vault adapter on a non-markdown file lief (all-files mode).
   *  Propagated to `HierarchyNode.nonMd` → the renderer tints it apart. */
  nonMd?: boolean;
  /** Set when this folder is a recognised archive branch (folder-note `kind: archive`). */
  isArchive?: boolean;
  /** Set by the desktop scanner on a folder it did NOT read because the read
   *  ceiling was reached (spec §8). Rendered as an unexplored bud. */
  unexplored?: boolean;
  /** Set by the desktop scanner on a folder it could not read (permission
   *  denied). Rendered as a locked bud. */
  locked?: boolean;
  /** With `locked`: macOS's privacy block refused it (asking the system again can help). */
  blocked?: boolean;
  /** Authored display title (a hint). Names the node in the hierarchy; `name`
   *  stays its identity (path, folder-note test, file type). */
  title?: string;
  /** Authored picture key (a hint); becomes `HierarchyNode.picture`. */
  picture?: string;
  /** Authored web address (a hint). Carried for the app; not in the hierarchy. */
  href?: string;
  /** Authored link to another place (a hint). Carried for the app; not in the hierarchy. */
  link?: string;
  /** Files: this is its folder's own note (a hint). Left out of the hierarchy and
   *  the counts like a note named after its folder. */
  ownNote?: boolean;
  /** Folders: the path (same form as a file node's `path`) of the folder's own note. */
  noteRel?: string;
}
