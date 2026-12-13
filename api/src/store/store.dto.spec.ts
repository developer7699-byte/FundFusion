import { type ClassConstructor, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ResolveHeldOrderDto, SetMarginDto } from './store.dto';

/**
 * The validation rules the `ValidationPipe` applies to the engine proxy's
 * bodies, tested where they are declared.
 *
 * These are not decoration. `ResolveHeldOrderDto` guards the one admin action
 * that can mark a customer's order delivered, and a guard that exists only in
 * the browser is not a guard: `curl`, a stale tab, or any regression on the
 * screen reaches the route directly.
 */
async function errorsOn<T extends object>(
  cls: ClassConstructor<T>,
  body: Record<string, unknown>,
): Promise<string[]> {
  const dto = plainToInstance(cls, body);
  const errors = await validate(dto, { whitelist: true });
  return errors.map((e) => e.property);
}

describe('ResolveHeldOrderDto', () => {
  it('refuses a COMPLETED resolution with no code', async () => {
    // Resolving as delivered with nothing to deliver debits the customer and
    // seals nothing. The engine does NOT catch this for us:
    // `resolve_manual_review` is `if code: order.encrypted_code = ...`
    // (`order_engine.py:794`), so a missing code leaves the column null and
    // the engine still fires its COMPLETED webhook.
    await expect(
      errorsOn(ResolveHeldOrderDto, {
        status: 'COMPLETED',
        note: 'delivered by hand',
        reason: 'delivered by hand',
      }),
    ).resolves.toContain('code');
  });

  it('refuses a COMPLETED resolution whose code is blank', async () => {
    await expect(
      errorsOn(ResolveHeldOrderDto, {
        status: 'COMPLETED',
        code: '   ',
        note: 'delivered by hand',
        reason: 'delivered by hand',
      }),
    ).resolves.toContain('code');
  });

  it('accepts a COMPLETED resolution with a code', async () => {
    await expect(
      errorsOn(ResolveHeldOrderDto, {
        status: 'COMPLETED',
        code: 'AMZN-GIFT-7781',
        note: 'delivered by hand',
        reason: 'delivered by hand',
      }),
    ).resolves.toEqual([]);
  });

  it('accepts a FAILED resolution with no code, which is the normal case', async () => {
    // A refund needs nothing to deliver, so the code requirement must key on
    // the status rather than being unconditional.
    await expect(
      errorsOn(ResolveHeldOrderDto, {
        status: 'FAILED',
        note: 'provider never delivered',
        reason: 'provider never delivered',
      }),
    ).resolves.toEqual([]);
  });

  it('still requires a reason, for the audit row', async () => {
    await expect(
      errorsOn(ResolveHeldOrderDto, { status: 'FAILED', note: 'n' }),
    ).resolves.toContain('reason');
  });
});

describe('SetMarginDto', () => {
  it('refuses a margin above the engine’s own bound', async () => {
    await expect(
      errorsOn(SetMarginDto, { marginPercent: 60, reason: 'fat finger' }),
    ).resolves.toContain('marginPercent');
  });

  it('accepts a margin inside the bound', async () => {
    await expect(
      errorsOn(SetMarginDto, { marginPercent: 2.5, reason: 'provider moved' }),
    ).resolves.toEqual([]);
  });
});
