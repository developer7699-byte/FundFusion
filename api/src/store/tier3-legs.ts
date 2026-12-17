import type { PostingLine } from '../ledger/ledger.types';
import { Decimal, usdt, usdtString } from '../money/money';

/**
 * Tier 3's settlement journals, as pure functions — the same shape and the
 * same reasoning as `api/src/p2p/settlement-legs.ts`, which is the file this
 * one is modelled on.
 *
 * They are pure because the interesting part of a journal is which legs it
 * has, and that is worth being able to read and test without a database in
 * the way. Posting them, and deciding *when*, is `SourcingService`'s job.
 *
 * Five journals exist and no more:
 *
 * 1. the lock, at broadcast — reused from the ordinary purchase, not here
 * 2. `bondLegs`, when a desk accepts
 * 3. `deliveryLegs`, when it hands over a code
 * 4. `bondReleaseLegs`, when the complaint window passes in silence
 * 5. `cancelLegs`, when either clock runs out
 *
 * plus `complaintRefundLegs`, which is the one an admin reaches for when a
 * delivered code turns out to be dead.
 */

/** The ledger refuses a zero leg, and rightly: a movement that did not happen. */
function nonZero(lines: PostingLine[]): PostingLine[] {
  return lines.filter((line) => usdt(line.amount).gt(0));
}

function leg(
  accountId: string,
  accountType: PostingLine['accountType'],
  direction: PostingLine['direction'],
  amount: Decimal,
): PostingLine {
  return {
    accountId,
    accountType,
    direction,
    amount: usdtString(usdt(amount.toFixed())),
    assetSymbol: 'USDT',
  };
}

/** REVENUE belongs to no user wallet, so it carries no accountId. */
function platformLeg(
  accountType: PostingLine['accountType'],
  direction: PostingLine['direction'],
  amount: Decimal,
): PostingLine {
  return {
    accountType,
    direction,
    amount: usdtString(usdt(amount.toFixed())),
    assetSymbol: 'USDT',
  };
}

/**
 * A desk takes an order and puts its own money behind the promise.
 *
 * The bond is not a penalty and nothing is ever taken from it for missing a
 * clock (round `giftcard-tier3-merchants-r1` Q4). It exists so that a desk
 * can only hold as many orders at once as it can actually fund — which is
 * the real defence against one desk accepting the whole queue and delivering
 * none of it.
 */
export function bondLegs(
  merchantAccountId: string,
  bondUsdt: string,
): PostingLine[] {
  const bond = usdt(bondUsdt);
  return nonZero([
    leg(merchantAccountId, 'AVAILABLE', 'DEBIT', bond),
    leg(merchantAccountId, 'BONDED', 'CREDIT', bond),
  ]);
}

/**
 * The code changes hands and the desk is paid.
 *
 * `sellLegs` in P2P returns the bond in this same journal. This one
 * deliberately does not: the bond stays in `BONDED` through the complaint
 * window, because a voucher code cannot be checked and the customer may
 * come back tomorrow saying it was dead. Releasing it here would leave
 * nothing to reach when that happens (round `-r2` Q1).
 *
 * The platform's share is whatever the payout does not take, computed by
 * subtraction rather than a second percentage — the same reason
 * `PurchaseService.usdtFor` gives: two independent roundings leave a
 * sub-unit residue and the journal stops summing to zero. At the current
 * zero commission the payout is the whole locked amount and `nonZero` drops
 * the revenue leg entirely.
 */
export function deliveryLegs(p: {
  customerAccountId: string;
  merchantAccountId: string;
  lockedUsdt: string;
  payoutUsdt: string;
}): PostingLine[] {
  const locked = usdt(p.lockedUsdt);
  const payout = usdt(p.payoutUsdt);
  return nonZero([
    leg(p.customerAccountId, 'LOCKED', 'DEBIT', locked),
    leg(p.merchantAccountId, 'AVAILABLE', 'CREDIT', payout),
    platformLeg('REVENUE', 'CREDIT', locked.minus(payout)),
  ]);
}

/** The complaint window passed in silence. The desk keeps what it earned. */
export function bondReleaseLegs(
  merchantAccountId: string,
  bondUsdt: string,
): PostingLine[] {
  const bond = usdt(bondUsdt);
  return nonZero([
    leg(merchantAccountId, 'BONDED', 'DEBIT', bond),
    leg(merchantAccountId, 'AVAILABLE', 'CREDIT', bond),
  ]);
}

/**
 * A clock ran out, or the desk gave the order up.
 *
 * PRD §6.9: a timeout may return funds to where they started and may never
 * advance them to anyone's benefit. Both halves of that are here — the
 * customer gets back exactly what was locked, and the desk gets back exactly
 * what it bonded. Nothing is kept and nothing is taken.
 *
 * The merchant is optional because the accept clock can run out before any
 * desk bonded at all, in which case there is only the refund.
 */
export function cancelLegs(p: {
  customerAccountId: string;
  lockedUsdt: string;
  merchantAccountId: string | null;
  bondUsdt: string | null;
}): PostingLine[] {
  const locked = usdt(p.lockedUsdt);
  const refund = [
    leg(p.customerAccountId, 'LOCKED', 'DEBIT', locked),
    leg(p.customerAccountId, 'AVAILABLE', 'CREDIT', locked),
  ];
  if (!p.merchantAccountId || !p.bondUsdt) return nonZero(refund);
  return nonZero([
    ...refund,
    ...bondReleaseLegs(p.merchantAccountId, p.bondUsdt),
  ]);
}

/**
 * A delivered code was dead, and an admin agreed with the customer.
 *
 * The customer is made whole out of the desk's bond, which is the one thing
 * the bond is actually for. This is a movement between two user accounts and
 * touches no platform leg: the platform took no revenue at zero commission,
 * and even when it does, the desk supplied the bad card.
 */
export function complaintRefundLegs(p: {
  customerAccountId: string;
  merchantAccountId: string;
  bondUsdt: string;
}): PostingLine[] {
  const bond = usdt(p.bondUsdt);
  return nonZero([
    leg(p.merchantAccountId, 'BONDED', 'DEBIT', bond),
    leg(p.customerAccountId, 'AVAILABLE', 'CREDIT', bond),
  ]);
}
