import { Test } from '@nestjs/testing';
import { EmailModule } from '../auth/v1/email.module';
import { DbModule } from '../db/db.module';
import { DbService } from '../db/db.service';
import { DeliveryService } from './delivery.service';
import { NotificationController } from './notification.controller';
import { NotificationService } from './notification.service';
import { NotificationsModule } from './notifications.module';

/**
 * The container, not the classes.
 *
 * Every service here already had unit tests, and every one of them passed
 * while the application refused to start: the specs call `new
 * DeliveryService(db, email, 1)` directly, so nothing ever asked Nest to
 * build one. It could not — the batch size is a `number`, and the injector
 * went looking for a `Number` provider.
 *
 * A green unit suite is not evidence that a module instantiates. This is.
 */
describe('the notifications module', () => {
  async function build() {
    // DbModule is @Global in the application; a testing module only has what
    // it imports, so it comes in explicitly here.
    return Test.createTestingModule({
      imports: [DbModule, EmailModule, NotificationsModule],
    })
      .overrideProvider(DbService)
      .useValue({ db: {} })
      .compile();
  }

  it('instantiates every provider it declares', async () => {
    const moduleRef = await build();

    expect(moduleRef.get(NotificationService)).toBeInstanceOf(
      NotificationService,
    );
    expect(moduleRef.get(DeliveryService)).toBeInstanceOf(DeliveryService);
    expect(moduleRef.get(NotificationController)).toBeInstanceOf(
      NotificationController,
    );
  });

  it('gives the delivery job its default batch size', async () => {
    const moduleRef = await build();

    const delivery = moduleRef.get(DeliveryService);
    expect((delivery as unknown as { batch: number }).batch).toBe(
      DeliveryService.BATCH,
    );
  });
});
