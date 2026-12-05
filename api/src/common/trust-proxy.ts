/**
 * How many proxies sit in front of this instance (PRD §13.5).
 *
 * The rate limiter buckets by client IP, and Express only derives one from
 * `X-Forwarded-For` when it is told how far to trust that header. Both
 * defaults are wrong in opposite ways:
 *
 * - trusting nothing behind a load balancer makes every request look like
 *   the balancer, so one bucket is shared by the whole platform and ten bad
 *   sign-in attempts lock everybody out;
 * - trusting everything lets a caller prepend any address they like and have
 *   a fresh bucket per request, which is no limit at all.
 *
 * So it is an explicit hop count: 0 on a machine with no proxy, 1 behind one
 * load balancer. A value that is not a non-negative integer is refused
 * rather than guessed, because guessing picks one of the two failures above.
 */
export function trustProxyHops(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env.TRUST_PROXY_HOPS?.trim();
  if (!raw) return 0;

  const hops = Number(raw);
  if (!Number.isInteger(hops) || hops < 0) {
    throw new Error(
      `TRUST_PROXY_HOPS must be a non-negative integer (0 for no proxy, 1 behind one load balancer). Got "${raw}".`,
    );
  }
  return hops;
}
