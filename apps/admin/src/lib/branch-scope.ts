import 'server-only';

import type { BranchSummary } from '@jack/contracts';
import type { FilterTab } from '@jack/web-kit';
import { fetchBranches } from './queries';
import { param } from './params';
import type { SearchParams } from './params';

/**
 * Which branch an admin is currently looking at.
 *
 * Several endpoints - the staff product list, low stock, stock movements -
 * answer *for a branch* and refuse an admin who does not name one, because
 * price and stock differ per branch and an aggregate would not be actionable.
 * An admin has no branch of their own, so the choice lives in the URL and this
 * resolves it once for every screen that needs it.
 *
 * An unknown or missing id falls back to the first working branch rather than
 * erroring: landing on `/products` with no query string is the normal way in.
 */
export type BranchScope = {
  branches: BranchSummary[];
  /** Null only when the store has no working branch at all. */
  branch: BranchSummary | null;
  tabs: FilterTab[];
};

export async function resolveBranchScope(params: SearchParams): Promise<BranchScope> {
  const branches = await fetchBranches();
  const selectable = branches.filter((branch) => branch.isActive);

  const requested = param(params, 'branchId');
  const branch =
    selectable.find((candidate) => candidate.id === requested) ?? selectable[0] ?? null;

  return {
    branches,
    branch,
    tabs: selectable.map((candidate) => ({ value: candidate.id, label: candidate.name.ar })),
  };
}
