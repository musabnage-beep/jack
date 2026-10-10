import { Injectable } from '@nestjs/common';
import { DEFAULT_DRIVER_COMPENSATION, supportChannels } from '@jack/contracts';
import type { DriverCompensation, SupportChannelsDto } from '@jack/contracts';
import type { Prisma } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';

/**
 * Runtime configuration, read from the database rather than compiled in.
 *
 * The VAT rate is the reason this exists: it is a legal figure that has changed
 * before and will change again, so it must be editable without a deployment.
 * Values are cached briefly because checkout reads them on every request, and
 * the cache is dropped on write so an admin sees their own change immediately.
 */

const CACHE_TTL_MS = 30_000;

export type VatConfig = {
  vatBasisPoints: number;
  pricesIncludeVat: boolean;
};

export const SETTING_KEYS = {
  vatBasisPoints: 'vat.basis_points',
  pricesIncludeVat: 'vat.prices_include_vat',
  cancellationWindowMinutes: 'orders.cancellation_window_minutes',
  driverPerDeliveryFee: 'driver.per_delivery_fee',
  driverDeliveryFeeShareBasisPoints: 'driver.delivery_fee_share_basis_points',
} as const;

@Injectable()
export class SettingsService {
  private cache = new Map<string, unknown>();
  private cachedAt = 0;

  constructor(private readonly prisma: PrismaService) {}

  /**
   * The tax configuration in force right now.
   *
   * Falls back to the statutory 15% VAT-inclusive default if a row is missing,
   * so a half-seeded database cannot silently charge zero tax.
   */
  async vatConfig(): Promise<VatConfig> {
    const values = await this.load();

    const rate = values.get(SETTING_KEYS.vatBasisPoints);
    const inclusive = values.get(SETTING_KEYS.pricesIncludeVat);

    return {
      vatBasisPoints: typeof rate === 'number' && Number.isInteger(rate) ? rate : 1500,
      pricesIncludeVat: typeof inclusive === 'boolean' ? inclusive : true,
    };
  }

  /**
   * What a driver is paid per delivery, right now.
   *
   * There is no amount in this method. Both dials come out of the settings table,
   * and the fallback is `DEFAULT_DRIVER_COMPENSATION` from the contracts package,
   * which hands over the delivery fee the branch already charges rather than a
   * figure somebody typed here. That matters more than it sounds: a constant in
   * this file would be the real pay rate for every deployment whose settings rows
   * were never seeded, and nobody would find out until payroll.
   *
   * A malformed row falls back per-dial rather than wholesale, so an admin who
   * breaks one value does not silently reset the other.
   */
  async driverCompensation(): Promise<DriverCompensation> {
    const values = await this.load();

    const flat = values.get(SETTING_KEYS.driverPerDeliveryFee);
    const share = values.get(SETTING_KEYS.driverDeliveryFeeShareBasisPoints);

    return {
      perDeliveryFee:
        typeof flat === 'number' && Number.isInteger(flat) && flat >= 0
          ? flat
          : DEFAULT_DRIVER_COMPENSATION.perDeliveryFee,
      deliveryFeeShareBasisPoints:
        typeof share === 'number' && Number.isInteger(share) && share >= 0 && share <= 10_000
          ? share
          : DEFAULT_DRIVER_COMPENSATION.deliveryFeeShareBasisPoints,
    };
  }

  /**
   * How a driver reaches a human.
   *
   * There is no fallback here, unlike every other reader in this class, and the
   * asymmetry is deliberate. A VAT rate that defaults to nothing undercharges
   * every order, so `vatConfig` guesses; a support number that defaults to
   * something rings a stranger, so this one must not. `supportChannels` in the
   * contracts package decides what counts as configured and answers nulls for a
   * store that has configured nothing - which the apps render as "no channel
   * set up" rather than as a button that goes nowhere.
   *
   * Served from the same cached map as the money settings, so an admin fixing a
   * wrong number sees it within the TTL and a support screen opening does not
   * put a query on the database.
   */
  async supportChannels(): Promise<SupportChannelsDto> {
    return supportChannels(await this.load());
  }

  async numberValue(key: string, fallback: number): Promise<number> {
    const value = (await this.load()).get(key);
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  }

  /** Everything an unauthenticated client is allowed to read, as one object. */
  async publicSettings(): Promise<Record<string, unknown>> {
    const rows = await this.prisma.setting.findMany({ where: { isPublic: true } });
    return Object.fromEntries(rows.map((row) => [row.key, row.value]));
  }

  async all(): Promise<
    Array<{ key: string; value: unknown; description: string | null; isPublic: boolean }>
  > {
    const rows = await this.prisma.setting.findMany({ orderBy: { key: 'asc' } });
    return rows.map((row) => ({
      key: row.key,
      value: row.value,
      description: row.description,
      isPublic: row.isPublic,
    }));
  }

  /**
   * Updates an existing setting. Keys cannot be invented through the API: an
   * unknown key is a typo, and creating it would produce a value nothing reads.
   */
  async update(key: string, value: Prisma.InputJsonValue, actorId: string): Promise<void> {
    const existing = await this.prisma.setting.findUnique({ where: { key } });
    if (existing === null) throw AppException.notFound(`Setting "${key}"`);

    assertValueIsSane(key, value);

    await this.prisma.setting.update({
      where: { key },
      data: { value, updatedById: actorId },
    });

    this.invalidate();
  }

  invalidate(): void {
    this.cachedAt = 0;
    this.cache = new Map();
  }

  private async load(): Promise<Map<string, unknown>> {
    if (Date.now() - this.cachedAt < CACHE_TTL_MS && this.cache.size > 0) {
      return this.cache;
    }

    const rows = await this.prisma.setting.findMany();
    this.cache = new Map(rows.map((row) => [row.key, row.value as unknown]));
    this.cachedAt = Date.now();
    return this.cache;
  }
}

/**
 * Guards the settings whose shape the money engine depends on. A VAT rate typed
 * as "15" instead of 1500 would undercharge every order by a hundredfold.
 */
function assertValueIsSane(key: string, value: unknown): void {
  if (key === SETTING_KEYS.vatBasisPoints) {
    if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 10_000) {
      throw AppException.validation({
        value: ['The VAT rate must be an integer number of basis points, 0 to 10000 (1500 = 15%).'],
      });
    }
    // Zero-rating is legitimate, but no real jurisdiction taxes at under 1%.
    // A rate below 100 basis points is a percentage typed into a basis-point
    // field, and accepting it would undercharge every order a hundredfold.
    if ((value as number) > 0 && (value as number) < 100) {
      throw AppException.validation({
        value: [
          `A VAT rate of ${String(value)} basis points is 0.${String(value).padStart(2, '0')}%. Did you mean ${String((value as number) * 100)} (${String(value)}%)? Use 0 to zero-rate.`,
        ],
      });
    }
  }

  if (key === SETTING_KEYS.pricesIncludeVat && typeof value !== 'boolean') {
    throw AppException.validation({ value: ['This setting must be true or false.'] });
  }

  // Halalas, like every other amount in this system. An admin who means 15 SAR
  // and types 15 would be paying their drivers fifteen halalas a delivery, so the
  // unit is named in the message rather than left to be inferred from a rejection.
  if (key === SETTING_KEYS.driverPerDeliveryFee) {
    if (!Number.isInteger(value) || (value as number) < 0) {
      throw AppException.validation({
        value: [
          'Driver pay per delivery must be a whole number of halalas, 0 or more (1500 = 15 SAR).',
        ],
      });
    }
  }

  if (key === SETTING_KEYS.driverDeliveryFeeShareBasisPoints) {
    if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 10_000) {
      throw AppException.validation({
        value: [
          "The driver's share of the delivery fee must be an integer number of basis points, 0 to 10000 (10000 = the whole fee).",
        ],
      });
    }
  }
}
