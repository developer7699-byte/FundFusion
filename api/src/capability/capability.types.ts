import { capabilityKey } from '../db/schema/enums';

// Derived from the Drizzle enum rather than restated: a hand-copied union
// here drifted from `capability_key` the moment that enum gained GIFT_CARD
// and UTILITY without this file being touched, and `npm test` didn't catch it
// (Jest doesn't do a whole-project typecheck) — only `npm run typecheck` did.
export type CapabilityKey = (typeof capabilityKey.enumValues)[number];

export const CAPABILITY_KEYS: CapabilityKey[] = [...capabilityKey.enumValues];

export type RoleName = 'CUSTOMER' | 'MERCHANT' | 'SUPPORT' | 'SUPER_ADMIN';

export interface OverrideMeta {
  actorId: string | null;
  /** PRD §9.3: every override carries a reason. Blank is refused. */
  reason: string;
  /**
   * Optional, and it matters more than it looks: most denies are temporary
   * risk holds, and without an expiry they quietly become permanent.
   */
  expiresAt?: Date | null;
}
