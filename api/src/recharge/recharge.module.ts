import { Logger, Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuditService } from '../audit/audit.service';
import { CapabilityModule } from '../capability/capability.module';
import { CapabilityService } from '../capability/capability.service';
import { DbService } from '../db/db.service';
import { AccountService, DRIZZLE } from '../ledger/account.service';
import { LedgerModule } from '../ledger/ledger.module';
import { PostingService } from '../ledger/posting.service';
import { NotificationService } from '../notifications/notification.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { RateModule } from '../rates/rate.module';
import { RateService } from '../rates/rate.service';
import { A1TopupAdapter, SANDBOX_BASE_URL } from './a1topup.adapter';
import { MockRechargeAdapter } from './mock-recharge.adapter';
import { RechargeController } from './recharge.controller';
import { RechargeSettlementService } from './recharge-settlement.service';
import { RECHARGE_PROVIDER, type RechargeProvider } from './recharge.port';
import { RechargeService } from './recharge.service';
import { DisplayIdModule } from '../common/display-id.module';

const log = new Logger('RechargeModule');

/**
 * Selected by environment, never by build (2026-12-05 rule 2): a demo and a
 * test exercise the same adapter a production deploy would pick, not a
 * stand-in swapped in at compile time.
 *
 * `A1TOPUP_TOKEN` is the switch. Unset selects the mock, which reproduces the
 * sandbox's digit rules — and as of 2026-12-15 that is what actually runs,
 * because the token supplied does not authenticate.
 *
 * **The base URL defaults to the sandbox, deliberately.** Live is one
 * environment variable away and is held shut by release gate 5.4.4 until the
 * token is rotated into the secret manager and the server IP is whitelisted.
 * A default of live would mean a misconfigured deploy spends real money on
 * its first request; a default of sandbox means it spends nothing and says
 * so.
 */
function makeRechargeProvider(): RechargeProvider {
  const token = process.env.A1TOPUP_TOKEN?.trim();
  if (!token) {
    log.warn(
      'A1TOPUP_TOKEN is not set, so recharge runs on the mock adapter. It ' +
        'reproduces the sandbox digit rules and moves no real money.',
    );
    return new MockRechargeAdapter();
  }

  const baseUrl = process.env.A1TOPUP_BASE_URL?.trim() || SANDBOX_BASE_URL;
  if (!baseUrl.includes('/sandbox')) {
    // Not refused — a deliberate production deploy is allowed — but never
    // silent. A line in the boot log is the one chance anyone has to notice
    // that this process can spend money.
    log.warn(
      `A1Topup is pointed at ${baseUrl}, which is not the sandbox. Real ` +
        'money will move. Release gate 5.4.4 requires a rotated token in the ' +
        'secret manager and a whitelisted server IP.',
    );
  }
  return new A1TopupAdapter({ token, baseUrl });
}

/**
 * Mobile and DTH recharge (docs/superpowers/specs/2026-12-15-mobile-recharge-
 * a1topup-design.md).
 *
 * Built with factories for the reason `StoreModule`'s doc gives: Nest cannot
 * inject an interface, and naming each implementation here once with an
 * explicit `inject` array is what makes a mis-wiring impossible rather than
 * merely unlikely.
 */
@Module({
  imports: [DisplayIdModule, 
    LedgerModule,
    CapabilityModule,
    AuditModule,
    RateModule,
    NotificationsModule,
  ],
  controllers: [RechargeController],
  providers: [
    {
      provide: DRIZZLE,
      useFactory: (db: DbService) => db.db,
      inject: [DbService],
    },
    { provide: RECHARGE_PROVIDER, useFactory: makeRechargeProvider },
    {
      provide: RechargeService,
      useFactory: (
        db: DbService,
        rates: RateService,
        capabilities: CapabilityService,
        posting: PostingService,
        accounts: AccountService,
        audit: AuditService,
      ) =>
        new RechargeService(
          db.db,
          rates,
          capabilities,
          posting,
          accounts,
          audit,
        ),
      inject: [
        DbService,
        RateService,
        CapabilityService,
        PostingService,
        AccountService,
        AuditService,
      ],
    },
    {
      provide: RechargeSettlementService,
      useFactory: (
        db: DbService,
        provider: RechargeProvider,
        posting: PostingService,
        notifications: NotificationService,
      ) =>
        new RechargeSettlementService(db.db, provider, posting, notifications),
      inject: [
        DbService,
        RECHARGE_PROVIDER,
        PostingService,
        NotificationService,
      ],
    },
  ],
  // Exported for JobsModule's polling clock and for the callback doorbell in
  // InternalModule, both of which import this module rather than wiring a
  // second copy of the provider.
  exports: [RechargeSettlementService, RECHARGE_PROVIDER],
})
export class RechargeModule {}
