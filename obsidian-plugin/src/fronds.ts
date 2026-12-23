import { isFrondNodeId, realFolderId } from "./app-engine.ts";

/** Fronds (item 3): with folding on, a big folder's files are regrouped into
 *  virtual pseudo-branches whose tips carry made-up ids (folder id + a frond
 *  mark) and a date-range label. Liefs inside keep their real file paths.
 *  Everything the plugin does with a node treats its id as a vault path, so a
 *  frond's tip is handed on as its real folder — id AND name: a menu or dialog
 *  acting on it (rename, delete, "Move … to trash?") acts on the whole folder,
 *  so it must say the folder's name, never the frond's date range. */
export function realNode<T extends { hierarchyId: string; name?: string }>(node: T): T {
  if (!isFrondNodeId(node.hierarchyId)) return node;
  const id = realFolderId(node.hierarchyId);
  const name = id === "/" || id === "" ? node.name : id.split("/").pop();
  return { ...node, hierarchyId: id, ...(name !== undefined ? { name } : {}) };
}

/** The saved "Fold big folders" choice → on/off. On by default, existing
 *  installs included (founder, 17 December 2026: people used to the old look
 *  can find the switch; the reverse would rarely happen). Only a user's own
 *  "off" is saved as false; 0.3.0 test builds that defaulted off saved
 *  nothing unless the user toggled it. */
export function resolveFronds(saved: unknown): boolean {
  return saved !== false;
}

/** The id to light for a selection: the frond the user clicked while the
 *  selection is still that frond's folder, else the selection itself. Actions
 *  always use the folder (realNode); only the highlight stays on the frond. */
export function litIdFor(selectedPath: string, clickedId: string | null): string {
  return clickedId !== null && isFrondNodeId(clickedId) && realFolderId(clickedId) === selectedPath ? clickedId : selectedPath;
}

/** The ids to light for a selection: a clicked frond AND its folder (the
 *  folder is what the file explorer can show, so it is lit with the frond —
 *  founder, 17 December), else the selection alone. */
export function litIdsFor(selectedPath: string, clickedId: string | null): string[] {
  const lit = litIdFor(selectedPath, clickedId);
  return lit === selectedPath ? [selectedPath] : [lit, selectedPath];
}
