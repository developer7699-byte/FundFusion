/** Postgres unique-violation. A replayed idempotency key or a duplicate code surfaces as this. */
export const UNIQUE_VIOLATION = '23505';

/**
 * Drizzle wraps driver errors, so the SQLSTATE sits on `cause` rather than on
 * the error itself. Walk the chain rather than trusting the top-level shape.
 *
 * Lifted out of `posting.service.ts` and `purchase.service.ts`, which each
 * carried an identical copy, when `vault.service.ts` needed a third — one
 * definition rather than three copies that can drift apart.
 */
export function isUniqueViolation(err: unknown): boolean {
  let cur: unknown = err;
  for (let depth = 0; cur && depth < 5; depth++) {
    if ((cur as { code?: string }).code === UNIQUE_VIOLATION) return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}
