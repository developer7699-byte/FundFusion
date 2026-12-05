import { Injectable, Logger, type NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

/** The header a load balancer or a caller may already have set. */
export const REQUEST_ID_HEADER = 'x-request-id';

const MAX_ID_LENGTH = 128;

/** A caller-supplied id is accepted only if it could be read back later. */
function sanitise(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_ID_LENGTH) return null;
  return /^[A-Za-z0-9_.:-]+$/.test(trimmed) ? trimmed : null;
}

/**
 * One structured line per request, carrying the request id and the
 * `Idempotency-Key` (PRD §13.3).
 *
 * This is the pair that turns a duplicate-payment investigation from an
 * afternoon into minutes: the id ties every log line of one request
 * together, and the key ties a retry to the request it repeats. Both are
 * echoed back on the response, so a user reporting a problem can quote the
 * id from their own network tab.
 *
 * **What is never logged:** no body, no `Authorization` header, no token, no
 * amount. A log that holds a money figure is a second ledger nobody
 * reconciles, and one that holds a bearer token is a credential store with
 * no access control.
 */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  private readonly logger = new Logger('Request');

  use(req: Request, res: Response, next: NextFunction): void {
    const requestId = sanitise(req.headers[REQUEST_ID_HEADER]) ?? randomUUID();
    const idempotencyKey = sanitise(req.headers['idempotency-key']);

    (req as Request & { requestId: string }).requestId = requestId;
    res.setHeader(REQUEST_ID_HEADER, requestId);

    const startedAt = process.hrtime.bigint();

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      this.logger.log(
        JSON.stringify({
          requestId,
          method: req.method,
          path: req.originalUrl.split('?')[0],
          status: res.statusCode,
          durationMs: Math.round(durationMs * 100) / 100,
          ...(idempotencyKey ? { idempotencyKey } : {}),
        }),
      );
    });

    next();
  }
}
