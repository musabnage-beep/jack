/**
 * The guards in front of the destructive operational scripts.
 *
 * These are tested without a database on purpose: the whole point of the guards
 * is that they decide *before* a connection is used for anything, so the tests
 * have to be able to ask "would this have been allowed?" without any risk of
 * finding out the hard way.
 */
import { describe, expect, it } from 'vitest';

import {
  DESTRUCTIVE_APPROVAL_TOKEN,
  STRANDED_DELIVERY_SCOPE,
  STRANDED_ORDER_STATUSES,
  assessTarget,
  parseOpsArgs,
} from './ops-guard';

const localDev = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://jack:secret@localhost:5433/jack_market?schema=public',
};

describe('parseOpsArgs', () => {
  it('is a dry run when nothing is asked for', () => {
    expect(parseOpsArgs([])).toEqual({ ok: true, execute: false, confirmation: null });
  });

  it('treats --dry-run as the default spelled out', () => {
    expect(parseOpsArgs(['--dry-run'])).toEqual({ ok: true, execute: false, confirmation: null });
  });

  it('arms only on --execute', () => {
    expect(parseOpsArgs(['--execute'])).toMatchObject({ ok: true, execute: true });
  });

  it('carries the confirmation through so the caller can check it names this script', () => {
    expect(parseOpsArgs(['--execute', '--confirm=release-stranded-drivers'])).toEqual({
      ok: true,
      execute: true,
      confirmation: 'release-stranded-drivers',
    });
  });

  it.each(['--force', '--exec', '-y', '--yes', '--confirm'])(
    'refuses the near miss %s rather than reading it as a dry run',
    (arg) => {
      // A flag that looks like it arms the script but silently does not is the
      // worst of both worlds: the operator believes the orders were cancelled.
      expect(parseOpsArgs([arg])).toMatchObject({ ok: false });
    },
  );
});

describe('assessTarget', () => {
  it('allows the local development database', () => {
    expect(assessTarget(localDev)).toEqual({
      allowed: true,
      description: 'localhost:5433/jack_market',
    });
  });

  it('refuses production', () => {
    const verdict = assessTarget({ ...localDev, NODE_ENV: 'production' });
    expect(verdict).toMatchObject({ allowed: false, reason: 'NODE_ENV is production' });
  });

  it('refuses a database that is not on this machine, whatever NODE_ENV claims', () => {
    // A staging box with NODE_ENV=development is still somebody else's data.
    const verdict = assessTarget({
      ...localDev,
      DATABASE_URL: 'postgresql://jack:secret@db.internal:5432/jack_market',
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.allowed === false && verdict.reason).toContain('not loopback');
  });

  it('refuses a local database that is not the development one', () => {
    const verdict = assessTarget({
      ...localDev,
      DATABASE_URL: 'postgresql://jack:secret@localhost:5432/jack_production',
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.allowed === false && verdict.reason).toContain('jack_production');
  });

  it('refuses when there is no database to assess', () => {
    expect(assessTarget({ NODE_ENV: 'development' })).toMatchObject({ allowed: false });
    expect(assessTarget({ ...localDev, DATABASE_URL: 'not a url' })).toMatchObject({
      allowed: false,
    });
  });

  it('never puts the credentials in the description it prints', () => {
    const verdict = assessTarget(localDev);
    expect(verdict.description).not.toContain('secret');
    expect(verdict.description).not.toContain('jack:');
  });

  it('is not unlocked by a merely truthy approval variable', () => {
    for (const value of ['1', 'true', 'yes', 'please', '']) {
      expect(
        assessTarget({
          ...localDev,
          NODE_ENV: 'production',
          JACK_OPS_DESTRUCTIVE_APPROVAL: value,
        }),
      ).toMatchObject({ allowed: false });
    }
  });

  it('is unlocked only by the runbook token', () => {
    expect(
      assessTarget({
        ...localDev,
        NODE_ENV: 'production',
        JACK_OPS_DESTRUCTIVE_APPROVAL: DESTRUCTIVE_APPROVAL_TOKEN,
      }),
    ).toMatchObject({ allowed: true });
  });
});

describe('the scope a release may touch', () => {
  it('only reaches a delivery that still has a courier', () => {
    expect(STRANDED_DELIVERY_SCOPE.courierId).toEqual({ not: null });
  });

  it('only reaches an order still inside the driver leg', () => {
    expect([...STRANDED_DELIVERY_SCOPE.order.status.in]).toEqual([...STRANDED_ORDER_STATUSES]);
  });

  it.each(['delivered', 'cancelled', 'delivery_failed', 'pending', 'confirmed', 'preparing'])(
    'can never reach an order that is %s',
    (status) => {
      // Cancelling a delivered order would be a refund, not a cleanup, and
      // cancelling one the store is still preparing would destroy live work.
      expect(STRANDED_ORDER_STATUSES).not.toContain(status);
    },
  );
});
