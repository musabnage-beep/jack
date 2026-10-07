import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { LOCATION_HISTORY_RETENTION_DAYS } from '@jack/contracts';

import { TrackingService } from './tracking.service';

const DAY_MS = 24 * 60 * 60_000;

/**
 * How often the sweep runs.
 *
 * Hourly against a seven-day window, so a breadcrumb outlives its retention by
 * at most an hour. The two numbers are deliberately far apart: the window is a
 * promise about what this business keeps, and the interval is only how promptly
 * the promise is kept. Tightening the interval would add load without changing
 * what is held.
 */
const SWEEP_INTERVAL_MS = 60 * 60_000;

/**
 * Deletes driver breadcrumbs once they are older than the retention window.
 *
 * This exists because the trail is a record of where a named employee was at a
 * given minute. It is kept at all for one reason - a customer disputing that an
 * order ever reached their street, and a branch manager answering them - and
 * seven days covers that comfortably. Past it the data has no use this business
 * can name, and data with no use is only a liability, so it goes.
 *
 * Separate from `TrackingService` so that constructing the service does not
 * start a timer. A test that wants to check the sweep calls `sweepHistory`
 * directly; this class only decides when.
 *
 * Every instance runs it, and that is harmless: the delete is idempotent, and an
 * instance that finds nothing left to remove has done the cheapest possible
 * index scan.
 */
@Injectable()
export class LocationRetentionService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(LocationRetentionService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly tracking: TrackingService) {}

  onApplicationBootstrap(): void {
    // Not on boot. A process that has just come up is usually one of several
    // coming up together, and the first thing it should do is serve requests.
    this.timer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  private async sweep(): Promise<void> {
    const before = new Date(Date.now() - LOCATION_HISTORY_RETENTION_DAYS * DAY_MS);

    try {
      const removed = await this.tracking.sweepHistory(before);
      if (removed > 0) {
        this.logger.log(`Removed ${removed} location records older than ${before.toISOString()}`);
      }
    } catch (error) {
      // A failed sweep is a retention breach measured in one hour, which is
      // worth a line in the log and is not worth taking the process down for.
      this.logger.warn(
        `Location retention sweep failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
