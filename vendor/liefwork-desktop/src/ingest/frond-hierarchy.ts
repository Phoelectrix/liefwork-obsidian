// The frond as hierarchy (spec 2026-10-13, Stage A): each folder with more
// than 2·side files has its files regrouped into VIRTUAL pseudo-branch nodes
// following the ladder (src/library/frond.ts). The engine then lays the frond
// out with its own branch passes, and the count-only path (countOnlyHierarchy,
// lief runs, runFileIndex) works unchanged: a pseudo-branch is just a folder
// whose files are a slice of the real folder's files in sort order.
import type { HierarchyInput, HierarchyNode } from "../types.ts";
import type { EngineConfig } from "../library/types.ts";
import { frondPlan, PYRAMID_STEM, type FrondSlot } from "../library/frond.ts";
import { isBranchNode, orderedRunFiles } from "../library/run-files.ts";
import { spanLabel, spansNeedYear } from "../library/span-label.ts";
import { resolveEffectiveConfig } from "../library/passes/structure.ts";

export { frondNodeId, isFrondNodeId, realFolderId } from "./frond-id.ts";
import { frondNodeId } from "./frond-id.ts";

export function frondHierarchy(input: HierarchyInput, cfg: EngineConfig): HierarchyInput {
  const fc = cfg.frond;
  if (!fc?.enabled) return input;

  const walk = (node: HierarchyNode, parentCfg: EngineConfig): HierarchyNode => {
    if (!isBranchNode(node)) return node;
    // Archives are not fronded: their entries collapse to leaves for the (shelved) spiral layout.
    if (node.isArchive) return node;
    const eff = resolveEffectiveConfig(parentCfg, node);
    const kids = node.children ?? [];
    const files = orderedRunFiles(node, eff); // sort order, pinned files excluded
    // An authored order is by hand, not by date or name: its spans are file indices.
    const spanKey = eff.sort.liefsLast && eff.sort.files && eff.sort.files !== "authored" ? eff.sort.files : null;
    const others = kids
      .filter((c) => isBranchNode(c) || c.sortPin === "base")
      .map((c) => (isBranchNode(c) ? walk(c, eff) : c));
    if (files.length <= (fc.taper === "pyramid" || fc.taper === "even" ? PYRAMID_STEM : 2 * fc.side)) {
      return others.length === 0 && files.length === 0 ? node : { ...node, children: [...others, ...files] };
    }

    // Depth-first, base → tip (spec §2.5): a lief slot takes the next file; a
    // branch slot becomes a virtual node holding its slots' files.
    let next = 0;
    const year = spanKey !== null && spansNeedYear(files[0]!, files[files.length - 1]!, spanKey, Date.now());
    const emit = (slots: FrondSlot[], path: number[], level: number): HierarchyNode[] => {
      let k = 0; // index among THIS parent's frond children
      return slots.map((s, i) => {
        if (s.kind === "lief") return files[next++]!;
        const p = [...path, i];
        const first = next;
        const children = emit(s.slots, p, level + 1);
        const head = files[first]!;
        return {
          id: frondNodeId(node.id, p),
          // Stage B span (§6.3): dates or names of the first/last file; `#i–j` file indices when undated,
          // or when sort.files does not order the files (it does only with liefsLast — structure.ts sortChildren).
          name: (spanKey ? spanLabel(files[first]!, files[next - 1]!, spanKey, undefined, year) : null) ?? `#${first + 1}–${next}`,
          isBranch: true,
          frond: { level, slot: k++ },
          ...(head.createdAt ? { createdAt: head.createdAt } : {}),
          ...(head.modifiedAt ? { modifiedAt: head.modifiedAt } : {}),
          children,
        };
      });
    };
    const frondKids = emit(frondPlan(files.length, fc), [], 1);
    return { ...node, children: [...others, ...frondKids] };
  };

  return { root: walk(input.root, cfg) };
}
