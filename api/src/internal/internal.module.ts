import { Module } from '@nestjs/common';
import { StoreModule } from '../store/store.module';
import { InternalController } from './internal.controller';
import {
  ROOTER_WEBHOOK_SECRET,
  WebhookSignatureGuard,
} from './webhook-signature.guard';

/**
 * The engine's callback surface.
 *
 * Imports `StoreModule` rather than re-wiring the settlement service: the
 * callback and the sweep must settle through one instance, built once, with
 * one provider and one secret box. Two wirings would be two answers to "what
 * does COMPLETED do to the money".
 */
@Module({
  imports: [StoreModule],
  controllers: [InternalController],
  providers: [
    WebhookSignatureGuard,
    {
      // The environment is read once, here, rather than per request inside
      // the guard: a guard that read `process.env` on every call could not be
      // tested against a held clock, and this is also the only place an
      // operator needs to look to see where the secret comes from.
      //
      // Empty is the same as unset. The guard fails closed on `null` and says
      // so in the log, loudly enough to tell a missing secret from a bad
      // signature.
      provide: ROOTER_WEBHOOK_SECRET,
      useFactory: () => process.env.ROOTER_WEBHOOK_SECRET?.trim() || null,
    },
  ],
})
export class InternalModule {}
