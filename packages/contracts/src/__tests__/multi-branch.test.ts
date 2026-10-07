import { describe, expect, it } from 'vitest';

import { BRANCH_STAFF_ROLES, USER_ROLES, isBranchStaffRole } from '../enums.js';
import {
  ORDER_ACTIONS,
  TRANSITIONS,
  availableActions,
  resolveTransition,
} from '../order-state-machine.js';
import {
  branchStatsQuerySchema,
  createBranchSchema,
  updateBranchSettingsSchema,
} from '../schemas/catalog.js';
import { branchRuleIssue, createStaffSchema, updateUserSchema } from '../schemas/auth.js';

/**
 * The multi-branch foundation, tested where it is decided.
 *
 * Everything here is a pure function or a schema, which is the point: the rules
 * that make one deployment serve many branches are not scattered across
 * controllers waiting for a live database to reveal them. The server-side
 * enforcement that reads these lives in `apps/api/src/auth/__tests__/branch-scope.test.ts`.
 */

describe('branch staff roles', () => {
  it('scopes exactly employee and branch_manager to a branch', () => {
    expect([...BRANCH_STAFF_ROLES].sort()).toEqual(['branch_manager', 'employee']);
  });

  /**
   * The safety argument for adding a role, in one test.
   *
   * A role gains branch authority by being on this list and by nothing else, so
   * this is the complete statement of who has it. `admin` is absent because it is
   * checked separately and earlier; `customer` and `driver` are absent because
   * neither administers a branch. A driver working out of a branch is still not
   * branch staff there - their branch lives on their courier record.
   */
  it('gives branch authority to no other role', () => {
    const scoped = USER_ROLES.filter(isBranchStaffRole);
    expect(scoped).toEqual(['employee', 'branch_manager']);
    expect(isBranchStaffRole('admin')).toBe(false);
    expect(isBranchStaffRole('customer')).toBe(false);
    expect(isBranchStaffRole('driver')).toBe(false);
  });
});

describe('branchRuleIssue', () => {
  it('requires a branch for every branch-scoped role', () => {
    for (const role of BRANCH_STAFF_ROLES) {
      expect(branchRuleIssue(role, null)).not.toBeNull();
      expect(branchRuleIssue(role, undefined)).not.toBeNull();
      expect(branchRuleIssue(role, 'branch-1')).toBeNull();
    }
  });

  it('refuses a branch on an admin, whose reach is not limited by one', () => {
    expect(branchRuleIssue('admin', 'branch-1')).not.toBeNull();
    expect(branchRuleIssue('admin', null)).toBeNull();
  });

  it('leaves customers and drivers alone', () => {
    expect(branchRuleIssue('customer', null)).toBeNull();
    expect(branchRuleIssue('driver', null)).toBeNull();
  });
});

describe('staff schemas', () => {
  const base = {
    fullName: 'Sara Al Qahtani',
    email: 'sara@jack.test',
    password: 'Jack$Market1',
  };

  it('accepts a branch manager with a branch', () => {
    const parsed = createStaffSchema.safeParse({
      ...base,
      role: 'branch_manager',
      branchId: '11111111-1111-4111-8111-111111111111',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a branch manager without one', () => {
    expect(createStaffSchema.safeParse({ ...base, role: 'branch_manager' }).success).toBe(false);
  });

  it('refuses to mint a customer or a driver from this route', () => {
    expect(createStaffSchema.safeParse({ ...base, role: 'customer' }).success).toBe(false);
    expect(createStaffSchema.safeParse({ ...base, role: 'driver' }).success).toBe(false);
    expect(updateUserSchema.safeParse({ role: 'driver' }).success).toBe(false);
  });

  it('lets an edit promote an employee to branch manager', () => {
    expect(updateUserSchema.safeParse({ role: 'branch_manager' }).success).toBe(true);
  });
});

describe('updateBranchSettingsSchema', () => {
  /**
   * What a branch's own manager may change, and - more importantly - may not.
   *
   * Zod strips unknown keys rather than rejecting them, so these assertions are
   * about the *output*: an `isActive` or a `coordinates` sent to this route does
   * not survive parsing and therefore never reaches the update. That is why the
   * settings route takes this schema and not a partial of the full branch one.
   */
  it('carries the operational fields through', () => {
    const parsed = updateBranchSettingsSchema.parse({
      deliveryFee: 1500,
      minimumOrderAmount: 3000,
      preparationMinutes: 25,
    });
    expect(parsed).toEqual({ deliveryFee: 1500, minimumOrderAmount: 3000, preparationMinutes: 25 });
  });

  it('drops identity, location and the active switch', () => {
    const parsed = updateBranchSettingsSchema.parse({
      deliveryFee: 1500,
      code: 'al-nakheel',
      name: { ar: 'فرع آخر' },
      isActive: false,
      coordinates: { latitude: 24.7, longitude: 46.6 },
    });
    expect(parsed).toEqual({ deliveryFee: 1500 });
  });

  it('refuses an empty change rather than issuing a no-op write', () => {
    expect(updateBranchSettingsSchema.safeParse({}).success).toBe(false);
  });

  it('still requires a full week when hours are replaced', () => {
    const day = { dayOfWeek: 0, opensAt: '08:00', closesAt: '23:00', isClosed: false };
    expect(updateBranchSettingsSchema.safeParse({ hours: [day] }).success).toBe(false);
    expect(
      updateBranchSettingsSchema.safeParse({
        hours: Array.from({ length: 7 }, (_, index) => ({ ...day, dayOfWeek: index })),
      }).success,
    ).toBe(true);
  });

  it('keeps money non-negative, exactly as branch creation does', () => {
    expect(updateBranchSettingsSchema.safeParse({ deliveryFee: -1 }).success).toBe(false);
    expect(createBranchSchema.shape.deliveryFee.safeParse(-1).success).toBe(false);
  });
});

describe('branchStatsQuerySchema', () => {
  it('treats branchId as optional, because an admin may mean "all branches"', () => {
    expect(branchStatsQuerySchema.safeParse({}).success).toBe(true);
  });

  it('still insists a named branch be a uuid', () => {
    expect(branchStatsQuerySchema.safeParse({ branchId: 'all' }).success).toBe(false);
  });
});

describe('the order state machine under a branch manager', () => {
  it('gives a branch manager the same actions as an employee at every status', () => {
    const statuses = new Set(TRANSITIONS.flatMap((rule) => [...rule.from, rule.to]));

    for (const status of statuses) {
      expect(availableActions(status, 'branch_manager'), status).toEqual(
        availableActions(status, 'employee'),
      );
    }
  });

  /**
   * A branch manager is branch staff, not a junior admin. The extra authority
   * the role carries is over the branch's configuration - its settings, its
   * roster, its numbers - and deliberately stops at the order queue, where
   * widening it would mean a manager could do something to an order that the
   * employee beside them could not.
   */
  it('adds no action an employee does not already have', () => {
    for (const action of ORDER_ACTIONS) {
      const rule = TRANSITIONS.find((candidate) => candidate.action === action);
      if (rule === undefined) continue;
      expect(rule.actors.includes('branch_manager'), action).toBe(rule.actors.includes('employee'));
    }
  });

  it('refuses a branch manager an illegal transition just as firmly', () => {
    const outcome = resolveTransition({
      current: 'pending',
      action: 'mark_delivered',
      actor: 'branch_manager',
    });
    expect(outcome.ok).toBe(false);
  });
});
