import { UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { WebhookSignatureGuard } from './webhook-signature.guard';

const SECRET = 'webhook-signing-secret-not-a-real-one';

/**
 * The engine's own scheme, re-implemented here from
 * `engine/monitor_bot/core/security.py:sign_webhook_payload` rather than
 * imported from the guard: a test that signs with the code under test would
 * agree with it no matter what either of them did.
 */
function sign(rawBody: Buffer, timestamp: number, secret = SECRET): string {
  const msg = Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), rawBody]);
  return `sha256=${createHmac('sha256', secret).update(msg).digest('hex')}`;
}

function contextFor(
  rawBody: Buffer | undefined,
  headers: Record<string, string | undefined>,
): ExecutionContext {
  const req = { rawBody, headers };
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

/**
 * The signed-callback gate. Everything this guard admits goes on to write a
 * voucher code and a terminal state onto an order, so the only question it
 * answers is whether the body in front of it was signed, byte for byte, by
 * something holding our webhook secret.
 */
describe('WebhookSignatureGuard', () => {
  const now = 1_765_000_000; // fixed; the guard takes its clock as a dependency
  let guard: WebhookSignatureGuard;

  beforeEach(() => {
    guard = new WebhookSignatureGuard(SECRET, () => now * 1000);
  });

  it('admits a correctly signed body', () => {
    const body = Buffer.from('{"order_id":"ORD_AB12","status":"COMPLETED"}');
    const ctx = contextFor(body, {
      'x-webhook-timestamp': String(now),
      'x-webhook-signature': sign(body, now),
    });

    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('refuses a body whose whitespace changed after signing', () => {
    // Review Focus 3. The same JSON object, re-serialized: a proxy that
    // parses and re-emits the body, or a guard reading Nest's parsed copy
    // and stringifying it again, produces exactly this. The signature is
    // over bytes, so it must fail — and that failing is the only proof the
    // guard reads `rawBody` and not `req.body`.
    const signed = Buffer.from('{"a":1}');
    const presented = Buffer.from('{"a": 1}');
    const ctx = contextFor(presented, {
      'x-webhook-timestamp': String(now),
      'x-webhook-signature': sign(signed, now),
    });

    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('refuses a timestamp 301 seconds old', () => {
    // Review Focus 2. The far side of the replay window, not its middle.
    const ts = now - 301;
    const body = Buffer.from('{"a":1}');
    const ctx = contextFor(body, {
      'x-webhook-timestamp': String(ts),
      'x-webhook-signature': sign(body, ts),
    });

    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('admits one 299 seconds old', () => {
    const ts = now - 299;
    const body = Buffer.from('{"a":1}');
    const ctx = contextFor(body, {
      'x-webhook-timestamp': String(ts),
      'x-webhook-signature': sign(body, ts),
    });

    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('refuses a timestamp 301 seconds in the future', () => {
    // The engine compares `abs(now - ts)`, so a clock that has run ahead is
    // refused at the same distance. Matching it keeps the two halves
    // agreeing about what is inside the window.
    const ts = now + 301;
    const body = Buffer.from('{"a":1}');
    const ctx = contextFor(body, {
      'x-webhook-timestamp': String(ts),
      'x-webhook-signature': sign(body, ts),
    });

    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('refuses a timestamp that is not a number', () => {
    const body = Buffer.from('{"a":1}');
    const ctx = contextFor(body, {
      'x-webhook-timestamp': 'yesterday',
      'x-webhook-signature': sign(body, now),
    });

    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('refuses a missing signature header', () => {
    const body = Buffer.from('{"a":1}');
    const ctx = contextFor(body, { 'x-webhook-timestamp': String(now) });

    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('refuses a missing timestamp header', () => {
    const body = Buffer.from('{"a":1}');
    const ctx = contextFor(body, { 'x-webhook-signature': sign(body, now) });

    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('refuses a request with no raw body at all', () => {
    // `rawBody: true` not set on the application would land here. Failing
    // closed means a misconfigured bootstrap loses webhooks, which the sweep
    // covers; failing open would admit anything.
    const ctx = contextFor(undefined, {
      'x-webhook-timestamp': String(now),
      'x-webhook-signature': sign(Buffer.from('{"a":1}'), now),
    });

    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('refuses when the secret is not configured', () => {
    const unconfigured = new WebhookSignatureGuard(null, () => now * 1000);
    const body = Buffer.from('{"a":1}');
    const ctx = contextFor(body, {
      'x-webhook-timestamp': String(now),
      'x-webhook-signature': sign(body, now),
    });

    expect(() => unconfigured.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('refuses a signature that is the right length but the wrong secret', () => {
    const body = Buffer.from('{"a":1}');
    const ctx = contextFor(body, {
      'x-webhook-timestamp': String(now),
      'x-webhook-signature': sign(body, now, 'a-different-secret'),
    });

    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('ignores an X-Admin-Secret header entirely', () => {
    // The engine sends its own headers alongside the signature, and a
    // request is admitted on the signature and on nothing else. A correct
    // signature needs no secret header; a wrong one is not rescued by the
    // most privileged header in either system.
    const body = Buffer.from('{"a":1}');
    const signedNoHeaders = contextFor(body, {
      'x-webhook-timestamp': String(now),
      'x-webhook-signature': sign(body, now),
    });
    expect(guard.canActivate(signedNoHeaders)).toBe(true);

    const wrongSignatureRightSecret = contextFor(body, {
      'x-webhook-timestamp': String(now),
      'x-webhook-signature': sign(body, now, 'a-different-secret'),
      'x-admin-secret': SECRET,
      'x-api-secret': SECRET,
    });
    expect(() => guard.canActivate(wrongSignatureRightSecret)).toThrow(
      UnauthorizedException,
    );
  });

  it('never puts the body in the message it throws', () => {
    // The body carries a decrypted voucher code. A 401 whose message quoted
    // it would write a bearer instrument into the access log of whatever
    // sent the bad request.
    const body = Buffer.from('{"code":"GIFT-CARD-CODE-1234"}');
    const ctx = contextFor(body, {
      'x-webhook-timestamp': String(now),
      'x-webhook-signature': 'sha256=deadbeef',
    });

    try {
      guard.canActivate(ctx);
      throw new Error('expected the guard to refuse');
    } catch (err) {
      expect((err as Error).message).not.toMatch(/GIFT-CARD-CODE/);
    }
  });
});
