import { BadRequestException } from '@nestjs/common';

export function ok<T>(data: T, extra?: Record<string, unknown>) {
  return {
    success: true as const,
    data,
    meta: { simulated: true, ...extra },
  };
}

/**
 * A page size from a query string, bounded. Every list route needs the same
 * three answers — absent means the route's own default, a figure above the
 * ceiling is capped rather than refused (asking for too much is not an
 * error, serving it is), and anything that is not a whole number above zero
 * is a 400 rather than a silent `NaN` that Postgres would reject later with
 * a driver error nobody can read.
 */
export function pageSize(
  raw: string | undefined,
  fallback: number,
  max: number,
): number {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (raw.trim() === '' || !Number.isInteger(n) || n < 1) {
    throw new BadRequestException('limit must be a positive whole number.');
  }
  return Math.min(n, max);
}

/** The same, for where a page starts. Zero is a valid offset; -1 is not. */
export function pageOffset(raw: string | undefined): number {
  if (raw === undefined) return 0;
  const n = Number(raw);
  if (raw.trim() === '' || !Number.isInteger(n) || n < 0) {
    throw new BadRequestException(
      'offset must be a whole number, zero or more.',
    );
  }
  return n;
}
