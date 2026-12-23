// Depth of every branch (root = 0), iterative so very deep trees are safe.
export function branchDepths(
  branches: ReadonlyArray<{ id: string; parentBranchId: string | null }>,
): Map<string, number> {
  const parent = new Map(branches.map((b) => [b.id, b.parentBranchId]));
  const depth = new Map<string, number>();
  for (const b of branches) {
    const chain: string[] = [];
    const onChain = new Set<string>();
    let cur: string | null = b.id;
    let d = -1;
    while (cur !== null) {
      const known = depth.get(cur);
      if (known !== undefined) { d = known; break; }
      if (onChain.has(cur)) break;
      onChain.add(cur);
      chain.push(cur);
      cur = parent.get(cur) ?? null;
    }
    for (let i = chain.length - 1; i >= 0; i--) { d += 1; depth.set(chain[i]!, d); }
  }
  return depth;
}
