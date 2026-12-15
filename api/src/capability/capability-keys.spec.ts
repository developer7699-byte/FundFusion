import { CAPABILITY_KEYS } from './capability.types';

/**
 * Tier 3 (docs/superpowers/specs/2026-12-15-giftcard-tier3-merchant-sourcing-
 * design.md, round `giftcard-tier3-merchants-r2` Q3).
 */
describe('GIFT_CARD_SOURCE', () => {
  it('is a capability of its own, not a reuse of GIFT_CARD', () => {
    // Buying a gift card and being trusted to go and source one are two
    // different rights. Sourcing hands a stranger's locked funds to a desk
    // on the strength of a code nobody can verify, so it is granted desk by
    // desk — and a desk that may sell USDT must not acquire that by accident.
    expect(CAPABILITY_KEYS).toContain('GIFT_CARD_SOURCE');
    expect(CAPABILITY_KEYS).toContain('GIFT_CARD');
  });
});
