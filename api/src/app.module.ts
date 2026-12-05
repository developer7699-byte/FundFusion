import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { platformConfig } from './config/platform.config';
import { DbModule } from './db/db.module';
import { LedgerModule } from './ledger/ledger.module';
import { CapabilityModule } from './capability/capability.module';
import { AuditModule } from './audit/audit.module';
import { V1Module } from './v1/v1.module';
import { P2pModule } from './p2p/p2p.module';
import { SettingsModule } from './settings/settings.module';
import { EmailModule } from './auth/v1/email.module';
import { NotificationsModule } from './notifications/notifications.module';
import { JobsModule } from './jobs/jobs.module';
import { ThrottlerModule } from '@nestjs/throttler';
import { HealthController } from './health.controller';
import { ChainModule } from './chain/chain.module';
import { DisputesModule } from './disputes/disputes.module';
import { WalletV1Module } from './wallet/v1/wallet-v1.module';
import { PaymentModule } from './payment/payment.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [platformConfig] }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    DbModule,
    LedgerModule,
    ChainModule.register(),
    CapabilityModule,
    AuditModule,
    V1Module,
    P2pModule,
    DisputesModule,
    EmailModule,
    NotificationsModule,
    SettingsModule,
    JobsModule,
    WalletV1Module,
    PaymentModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
