/**
 * Whether the API documentation is mounted (PRD §13.5).
 *
 * A separate, testable decision rather than an inline condition in
 * `bootstrap()`, which cannot be imported without starting a server. The
 * document enumerates every admin route and every money header; production
 * does not need it, and an unauthenticated reader should not have it.
 */
export function shouldMountDocs(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.NODE_ENV !== 'production';
}
