import { Module } from '@nestjs/common';
import { EMAIL_SENDER, LoggingEmailSender } from '../auth/v1/email-sender';
import { DbService } from '../db/db.service';
import { DRIZZLE } from '../ledger/account.service';
import { DeliveryService } from './delivery.service';
import { NotificationController } from './notification.controller';
import { NotificationService } from './notification.service';

/**
 * Notifications (PRD §10).
 *
 * `NotificationService` is also constructed directly by the services that
 * write inside their own money transactions — a notification has to join the
 * caller's transaction, so it is handed the caller's handle rather than
 * resolved independently. This module exists for the two things that do need
 * the container: the delivery job and the read surface.
 */
@Module({
  controllers: [NotificationController],
  providers: [
    {
      provide: DRIZZLE,
      useFactory: (db: DbService) => db.db,
      inject: [DbService],
    },
    { provide: EMAIL_SENDER, useClass: LoggingEmailSender },
    NotificationService,
    DeliveryService,
  ],
  exports: [NotificationService, DeliveryService],
})
export class NotificationsModule {}
