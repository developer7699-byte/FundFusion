import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { AuditService } from '../audit/audit.service';
import { DRIZZLE } from '../ledger/account.service';
import { Decimal, inr, inrString, usdt, usdtString } from '../money/money';
import {
  PLATFORM_SETTINGS,
  SETTING_KEYS,
  type SettingChange,
  type SettingDefinition,
  type SettingKey,
  type SettingsReader,
  type SettingsWriter,
} from './platform-settings';

type Db = NodePgDatabase<typeof schema>;

export type { SettingChange };

export interface SettingView {
  value: string | number;
  default: string | number;
  min: string | number;
  max: string | number;
  kind: SettingDefinition['kind'];
  description: string;
}

/**
 * The commercial numbers, held where an admin can change them and an auditor
 * can see who did (PRD §9.4). Nothing here is a secret — see
 * `platform-settings.ts` for why that line exists.
 *
 * Values are read per call rather than injected once at construction, so a
 * change takes effect on the next order rather than on the next deploy. The
 * engine's hot paths read two or three of these, which is a cheap indexed
 * lookup against the cost of restarting a service to change a markup.
 */
@Injectable()
export class PlatformSettingsService implements SettingsReader, SettingsWriter {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  async integer(key: SettingKey): Promise<number> {
    const value = await this.value(key);
    return Number(value);
  }

  /**
   * Money leaves this service as a string, like every other amount, at the
   * scale of its own asset: USDT at 18 dp, INR at 2. Forcing an INR price
   * through `usdt()` would render ₹90 as `90.000000000000000000`, which is not
   * a number `NUMERIC(20,2)` describes.
   */
  async money(key: SettingKey): Promise<string> {
    const raw = String(await this.value(key));
    return PLATFORM_SETTINGS[key].kind === 'MONEY_INR'
      ? inrString(inr(raw))
      : usdtString(usdt(raw));
  }

  async all(): Promise<Record<SettingKey, SettingView>> {
    const stored = await this.stored();
    const out = {} as Record<SettingKey, SettingView>;

    for (const key of SETTING_KEYS) {
      const definition = PLATFORM_SETTINGS[key];
      out[key] = {
        value: stored.get(key) ?? definition.default,
        default: definition.default,
        min: definition.min,
        max: definition.max,
        kind: definition.kind,
        description: definition.description,
      };
    }
    return out;
  }

  /**
   * Change one number. Validated before it is stored, so a refused change
   * leaves the previous value in place — a half-applied commercial parameter
   * is worse than a rejected one.
   */
  async set(
    key: SettingKey,
    value: string | number,
    change: SettingChange,
  ): Promise<void> {
    await this.setMany({ [key]: value }, change);
  }

  /**
   * Change several numbers as one unit.
   *
   * This exists because some numbers are only meaningful as a set. A buy price
   * and a sell price are the pair that make a band: written one at a time,
   * raising the band means raising the buy price first and lowering it means
   * lowering the sell price first, because the intermediate state is a crossed
   * spread the neighbour rules are right to refuse. Written together, the
   * intermediate state never exists.
   *
   * Neighbour rules run against the combined result — pending values where
   * this call supplies them, stored values everywhere else — so a pair that
   * disagrees is refused before either half is stored. One audit entry covers
   * the whole change, because one reason explains it.
   *
   * `set()` is a single-key call into this, so there is one write path.
   */
  async setMany(
    values: Partial<Record<SettingKey, string | number>>,
    change: SettingChange,
  ): Promise<void> {
    const entries = Object.entries(values) as [SettingKey, string | number][];
    if (entries.length === 0) {
      throw new BadRequestException('No settings were supplied to change.');
    }

    const next = new Map<SettingKey, string | number>();
    for (const [key, value] of entries) {
      const definition = PLATFORM_SETTINGS[key] as SettingDefinition | undefined;
      if (!definition) {
        throw new BadRequestException(`Unknown setting "${String(key)}".`);
      }
      next.set(key, this.validate(key, definition, value));
    }

    await this.assertAgreesWithNeighbours(next);

    const stored = await this.stored();
    const previous = Object.fromEntries(
      [...next.keys()].map((key) => [
        key,
        stored.get(key) ?? PLATFORM_SETTINGS[key].default,
      ]),
    );

    await this.db.transaction(async (tx) => {
      for (const [key, value] of next) {
        await tx
          .insert(schema.systemSetting)
          .values({ key, value: { value } })
          .onConflictDoUpdate({
            target: schema.systemSetting.key,
            set: { value: { value }, updatedAt: new Date() },
          });
      }
    });

    // A one-key change keeps the `{ value }` shape it has always audited under,
    // so the audit screen and every existing row still read the same way. Only
    // a genuine multi-key change reports a map, because `{ value }` cannot say
    // which of two prices moved.
    const only = next.size === 1 ? [...next.keys()][0] : null;

    await this.audit.record({
      actorId: change.actorId,
      action: 'SETTING_CHANGE',
      entity: 'system_setting',
      entityId: only ?? [...next.keys()].join(','),
      reason: change.reason,
      oldValue: only ? { value: previous[only] } : previous,
      newValue: only ? { value: next.get(only) } : Object.fromEntries(next),
    });
  }

  /**
   * PRD §6.9 runs two clocks over one order: the quote's TTL bounds the
   * customer's decision, and the search window bounds the merchant's. A TTL
   * longer than the window would leave an order broadcast at a price that
   * has already lapsed, which is a state nothing downstream can resolve.
   */
  private async assertAgreesWithNeighbours(
    pending: Map<SettingKey, string | number>,
  ): Promise<void> {
    /** Pending where this change supplies it, stored everywhere else. */
    const read = async (key: SettingKey): Promise<string> =>
      String(pending.has(key) ? pending.get(key) : await this.value(key));

    await this.assertWithdrawalCapsAgree(pending, read);
    await this.assertQuoteFitsSearchWindow(pending, read);
    await this.assertPriceBandUncrossed(pending, read);
  }

  private async assertQuoteFitsSearchWindow(
    pending: Map<SettingKey, string | number>,
    read: (key: SettingKey) => Promise<string>,
  ): Promise<void> {
    if (
      !pending.has('quote.ttlSeconds') &&
      !pending.has('order.searchWindowSeconds')
    ) {
      return;
    }

    const ttl = Number(await read('quote.ttlSeconds'));
    const window = Number(await read('order.searchWindowSeconds'));

    if (window < ttl) {
      throw new BadRequestException(
        `The merchant search window (${window}s) cannot be shorter than the quote TTL (${ttl}s): an order would outlive the price it was broadcast at.`,
      );
    }
  }

  /**
   * A sell price above the buy price loses money on every round trip through
   * the platform, and nothing downstream would notice — the quote is valid,
   * the journal balances, and the loss only shows up in the revenue total.
   *
   * Checked here rather than in the pricing endpoint so that the generic
   * `PUT /admin/settings/:key` route cannot cross the band either.
   */
  private async assertPriceBandUncrossed(
    pending: Map<SettingKey, string | number>,
    read: (key: SettingKey) => Promise<string>,
  ): Promise<void> {
    if (
      !pending.has('rate.buyPriceInr') &&
      !pending.has('rate.sellPriceInr')
    ) {
      return;
    }

    const buy = inr(await read('rate.buyPriceInr'));
    const sell = inr(await read('rate.sellPriceInr'));

    // Both zero is "never set", not a crossed band.
    if (buy.isZero() && sell.isZero()) return;

    if (sell.gt(buy)) {
      throw new BadRequestException(
        `A sell price of ₹${inrString(sell)} above the buy price of ₹${inrString(buy)} is a crossed spread: the platform would lose money on every round trip.`,
      );
    }
  }

  private validate(
    key: SettingKey,
    definition: SettingDefinition,
    value: string | number,
  ): string | number {
    if (definition.kind === 'INTEGER') {
      const n = Number(value);
      if (!Number.isFinite(n)) {
        throw new BadRequestException(`${key} must be a number.`);
      }
      if (!Number.isInteger(n)) {
        throw new BadRequestException(`${key} must be a whole number.`);
      }
      if (n < Number(definition.min) || n > Number(definition.max)) {
        throw new BadRequestException(
          `${key} must be between ${definition.min} and ${definition.max}.`,
        );
      }
      return n;
    }

    // Money: parsed by the same code every other amount goes through, so a
    // value this column cannot hold exactly is refused here rather than
    // silently truncated on the way in. An INR price at three decimal places
    // is refused for that reason, not rounded.
    const isInr = definition.kind === 'MONEY_INR';
    const parse = isInr ? inr : usdt;
    const render = isInr ? inrString : usdtString;

    const amount = parse(String(value));
    if (
      amount.lt(parse(String(definition.min))) ||
      amount.gt(parse(String(definition.max)))
    ) {
      throw new BadRequestException(
        `${key} must be between ${definition.min} and ${definition.max}.`,
      );
    }
    return render(amount);
  }

  private async value(key: SettingKey): Promise<string | number> {
    const [row] = await this.db
      .select({ value: schema.systemSetting.value })
      .from(schema.systemSetting)
      .where(eq(schema.systemSetting.key, key))
      .limit(1);

    return (
      (row?.value as { value: string | number } | undefined)?.value ??
      PLATFORM_SETTINGS[key].default
    );
  }

  /**
   * PRD §8.4 stacks three limits on one withdrawal. Each only binds if the
   * one above it is larger, and a limit that cannot bind is worse than no
   * limit: whoever set it believes they capped something.
   */
  private async assertWithdrawalCapsAgree(
    pending: Map<SettingKey, string | number>,
    read: (key: SettingKey) => Promise<string>,
  ): Promise<void> {
    const keys = [
      'withdrawal.autoApproveUsdt',
      'withdrawal.dailyCapUsdt',
      'withdrawal.weeklyCapUsdt',
    ] as const;
    if (!keys.some((k) => pending.has(k))) return;

    const [autoApprove, daily, weekly] = await Promise.all(
      keys.map(async (k) => new Decimal(await read(k))),
    );

    if (weekly.lt(daily)) {
      throw new BadRequestException(
        `A weekly cap of ${weekly.toFixed()} below the daily cap of ${daily.toFixed()} can never bind — the daily cap would stop every withdrawal first.`,
      );
    }
    if (autoApprove.gt(daily)) {
      throw new BadRequestException(
        `An auto-approve threshold of ${autoApprove.toFixed()} above the daily cap of ${daily.toFixed()} approves everything the cap allows without review.`,
      );
    }
  }

  private async stored(): Promise<Map<string, string | number>> {
    const rows = await this.db
      .select({
        key: schema.systemSetting.key,
        value: schema.systemSetting.value,
      })
      .from(schema.systemSetting);

    return new Map(
      rows.map((r) => [r.key, (r.value as { value: string | number }).value]),
    );
  }
}
