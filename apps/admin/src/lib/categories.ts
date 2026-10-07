import type { CategoryNode } from '@jack/contracts';

/**
 * The category tree, walked once.
 *
 * The API answers with nested nodes because that is the shape a storefront
 * renders, but a table and a `<select>` both want a flat list in the same
 * order. Flattening depth-first preserves the sort the API already applied, so
 * a child never appears above its parent.
 */
export type FlatCategory = {
  node: CategoryNode;
  depth: number;
  /** Indented for a `<select>`, where nesting cannot be shown any other way. */
  label: string;
};

export function flattenCategories(nodes: readonly CategoryNode[], depth = 0): FlatCategory[] {
  return nodes.flatMap((node) => [
    { node, depth, label: `${'— '.repeat(depth)}${node.name.ar}` },
    ...flattenCategories(node.children, depth + 1),
  ]);
}

/**
 * A category and everything beneath it.
 *
 * Used to keep a category out of its own parent picker: the API refuses a move
 * that would make one a descendant of itself, and an option that can only be
 * rejected should not be offered.
 */
export function subtreeIds(node: CategoryNode): Set<string> {
  const ids = new Set<string>([node.id]);
  for (const child of node.children) {
    for (const id of subtreeIds(child)) ids.add(id);
  }
  return ids;
}

export function findCategory(nodes: readonly CategoryNode[], id: string): CategoryNode | undefined {
  for (const node of nodes) {
    if (node.id === id) return node;
    const found = findCategory(node.children, id);
    if (found !== undefined) return found;
  }
  return undefined;
}
