import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression, Interval } from '@nestjs/schedule';

/** What the scheduler drives. Each one is already idempotent on its own. */
export interface JobTargets {
  scanDeposits(): Promise<void>;
  expireOrders(): Promise<void>;
  sweepDeposits(): Promise<void>;
  /** PRD §13.1. Daily, because it reads every deposit address from the chain. */
  reconcile(): Promise<void>;
  /** PRD §10. Drains the email copies the money transactions queued. */
  deliverNotifications(): Promise<void>;
  /** PRD §13.1. Drops spent sign-in challenges past the retention window. */
  purgeOtpChallenges(): Promise<void>;
  /**
   * 2026-12-05 rule 9. Until the provider webhook has a signing secret, this
   * is the only thing that ever moves a gift card order off PENDING — so it
   * carries the settlement for every order the sweep reads, one at a time.
   */
  pollStoreOrders(): Promise<void>;
}

export interface JobsConfig {
  /**
   * Off for tests, migrations and one-off scripts. A process that only meant
   * to run a migration should not start watching a chain.
   */
  enabled: boolean;
}

interface JobLogger {
  error(message: string): void;
}

/**
 * The clocks (PRD §6.9, §8.2, §8.3).
 *
 * Every job here fails silently when it stops: a watcher that died looks
 * exactly like a chain with no deposits, and an expiry sweep that died looks
 * exactly like a desk with no stale orders. So each run is logged on failure
 * and never allowed to overlap itself — two watchers scanning one range race
 * for the same journal keys, and two sweeps can spend the same gas twice.
 */
@Injectable()
export class JobsService {
  private readonly running = new Set<string>();

  constructor(
    private readonly targets: JobTargets,
    private readonly config: JobsConfig,
    private readonly log: JobLogger = new Logger(JobsService.name),
  ) {}

  /** Finality is 1–2 s, so this is the interval a deposit waits on. */
  @Interval(5_000)
  scanDeposits(): Promise<void> {
    return this.run('deposits', () => this.targets.scanDeposits());
  }

  /** PRD §6.9's windows are minutes; checking every half minute is enough. */
  @Interval(30_000)
  expireOrders(): Promise<void> {
    return this.run('orders', () => this.targets.expireOrders());
  }

  /** Sweeping is housekeeping, not a user-facing clock. */
  @Cron(CronExpression.EVERY_5_MINUTES)
  sweepDeposits(): Promise<void> {
    return this.run('sweeps', () => this.targets.sweepDeposits());
  }

  /**
   * PRD §10. The in-app copy was delivered the moment its journal committed;
   * this is only the email leg, and a receipt is not a countdown.
   */
  @Interval(15_000)
  deliverNotifications(): Promise<void> {
    return this.run('notifications', () => this.targets.deliverNotifications());
  }

  /**
   * PRD §13.1. Daily is generous: the table grows by a row per sign-in and
   * the window is measured in weeks.
   */
  @Cron(CronExpression.EVERY_DAY_AT_4AM)
  purgeOtpChallenges(): Promise<void> {
    return this.run('otp-purge', () => this.targets.purgeOtpChallenges());
  }

  /**
   * Polling is the only safety net slice 1 has: the provider webhook waits
   * on a signing secret the client has not sent (2026-12-05 rule 9), so this
   * is the only clock that ever releases or refunds a customer's locked
   * USDT. Fifteen seconds matches `deliverNotifications` — fast enough that
   * a customer is not left staring at PENDING, not so fast it hammers the
   * provider.
   */
  @Interval(15_000)
  pollStoreOrders(): Promise<void> {
    return this.run('store-orders', () => this.targets.pollStoreOrders());
  }

  /**
   * PRD §13.1 and §13.3. Daily rather than often: it reads every deposit
   * address from the chain, and §15 item 7 measures a clean run in days.
   * The report itself logs the drift — this only has to make sure the
   * question gets asked.
   */
  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  reconcile(): Promise<void> {
    return this.run('reconciliation', () => this.targets.reconcile());
  }

  private async run(name: string, work: () => Promise<void>): Promise<void> {
    if (!this.config.enabled) return;
    if (this.running.has(name)) return;

    this.running.add(name);
    try {
      await work();
    } catch (err) {
      // Never rethrow: an unhandled rejection in a timer takes the process
      // down, and the next tick is the recovery path.
      this.log.error(
        `Scheduled job "${name}" failed: ${(err as Error).message}`,
      );
    } finally {
      this.running.delete(name);
    }
  }
}
