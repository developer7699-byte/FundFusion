import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The replay window, matching the engine's own default
 * (`security.py:verify_webhook_signature`, `max_age_seconds=300`). Compared
 * as an absolute difference, again matching the engine: a timestamp from a
 * clock that has run ahead is as unusable as one that has fallen behind, and
 * the two halves must agree about what is inside the window or a correctly
 * signed callback would be refused by one of them.
 */
const MAX_AGE_SECONDS = 300;

/**
 * The webhook secret, as a provider token.
 *
 * A token rather than a reflected constructor parameter because a `string |
 * null` has no runtime type for Nest to resolve: `@UseGuards` instantiates a
 * guard through the injector, and a primitive parameter leaves it with
 * nothing to inject. Naming it here also puts the one place the environment
 * is read — `internal.module.ts` — next to the one place it is consumed.
 */
export const ROOTER_WEBHOOK_SECRET = Symbol('ROOTER_WEBHOOK_SECRET');

const TIMESTAMP_HEADER = 'x-webhook-timestamp';
const SIGNATURE_HEADER = 'x-webhook-signature';

/** The prefix the engine puts on its hex digest: `sha256=<hex>`. */
const SIGNATURE_PREFIX = 'sha256=';

interface SignedRequest {
  /** Present only because `main.ts` bootstraps with `{ rawBody: true }`. */
  rawBody?: Buffer;
  headers: Record<string, string | string[] | undefined>;
}

function headerValue(req: SignedRequest, name: string): string | null {
  const raw = req.headers[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Admits a request only if its **bytes** were signed by something holding our
 * webhook secret.
 *
 * Everything this guard lets through goes on to write a voucher code and a
 * terminal state onto a gift card order, so it is the whole of the trust
 * boundary for that path. Three properties carry that weight:
 *
 * 1. **The raw body, never the parsed one.** The signature covers bytes.
 *    Re-serializing a parsed body produces a different byte string for the
 *    same JSON — `{"a":1}` and `{"a": 1}` are one object and two messages —
 *    so a guard that stringified `req.body` would reject every genuine
 *    callback and, worse, would be verifying something the handler never saw.
 * 2. **A constant-time comparison.** `timingSafeEqual`, on buffers of equal
 *    length, because `===` on a hex digest leaks how much of a forged
 *    signature was right.
 * 3. **It fails closed.** No secret, no raw body, no headers, an unparseable
 *    timestamp: all refused. A misconfigured deployment loses callbacks and
 *    settles by the sweep instead — slower, never wrong. Failing open would
 *    let anyone who can reach the port mark an order COMPLETED.
 *
 * A refusal is `401`, not `403`: the caller has not identified itself, which
 * is a different thing from being known and not allowed.
 *
 * Nothing from the body ever reaches a log or an exception message. The body
 * is a decrypted gift card code — a bearer instrument — and a 401 that quoted
 * it would hand it to whoever sent the bad request.
 */
@Injectable()
export class WebhookSignatureGuard implements CanActivate {
  private readonly log = new Logger(WebhookSignatureGuard.name);

  constructor(
    /**
     * `ROOTER_WEBHOOK_SECRET`, which must equal the engine's
     * `WEBHOOK_SIGNING_SECRET` — or its `WEBSITE_API_SECRET`, which the
     * engine falls back to when the signing secret is blank
     * (`config.effective_webhook_secret`). `null` when unconfigured, and
     * every request is then refused.
     */
    @Inject(ROOTER_WEBHOOK_SECRET)
    private readonly secret: string | null,
    /**
     * Injected so a test can hold the replay window still. `@Optional()`
     * because Nest resolves constructor parameters by their reflected type
     * and a function has none to resolve — left unresolved, the default
     * below applies, which is what every non-test caller wants.
     */
    @Optional()
    private readonly now: () => number = Date.now,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<SignedRequest>();

    if (!this.secret) {
      // Deliberately specific in the log and vague to the caller: an operator
      // reading this needs to know the deployment is misconfigured, and the
      // caller is told nothing it could use.
      this.log.error(
        'A fulfilment callback arrived but ROOTER_WEBHOOK_SECRET is not set. ' +
          'Every callback will be refused until it is; orders will settle by ' +
          'the slower polling sweep in the meantime.',
      );
      throw new UnauthorizedException('Unsigned requests are not accepted.');
    }

    if (!req.rawBody) {
      this.log.error(
        'A fulfilment callback arrived with no raw body. The application was ' +
          'not bootstrapped with { rawBody: true }, so no signature can be verified.',
      );
      throw new UnauthorizedException('Unsigned requests are not accepted.');
    }

    const timestamp = headerValue(req, TIMESTAMP_HEADER);
    const signature = headerValue(req, SIGNATURE_HEADER);
    if (!timestamp || !signature) {
      this.refuse('a signature or timestamp header was missing');
    }

    const seconds = Number(timestamp);
    if (!Number.isInteger(seconds)) {
      this.refuse('the timestamp header was not an integer');
    }

    const ageSeconds = Math.abs(Math.floor(this.now() / 1000) - seconds);
    if (ageSeconds > MAX_AGE_SECONDS) {
      this.refuse(`the timestamp was ${ageSeconds}s outside the replay window`);
    }

    const expected = `${SIGNATURE_PREFIX}${createHmac('sha256', this.secret)
      .update(Buffer.concat([Buffer.from(`${seconds}.`, 'utf8'), req.rawBody]))
      .digest('hex')}`;

    const given = Buffer.from(signature, 'utf8');
    const want = Buffer.from(expected, 'utf8');
    // Length is checked first because `timingSafeEqual` throws on a mismatch
    // rather than returning false. The length of a signature is not a secret
    // — it is fixed by the algorithm — so leaking it costs nothing.
    if (given.length !== want.length || !timingSafeEqual(given, want)) {
      this.refuse('the signature did not match');
    }

    return true;
  }

  /** Never carries anything derived from the body. */
  private refuse(reason: string): never {
    this.log.warn(`Refused a fulfilment callback: ${reason}.`);
    throw new UnauthorizedException('Unsigned requests are not accepted.');
  }
}
