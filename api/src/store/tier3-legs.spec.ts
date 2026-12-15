import { usdt } from '../money/money';
import type { PostingLine } from '../ledger/ledger.types';
import {
  bondLegs,
  bondReleaseLegs,
  cancelLegs,
  complaintRefundLegs,
  deliveryLegs,
} from './tier3-legs';

const CUSTOMER = 'cust-account';
const MERCHANT = 'desk-account';

/** A journal that does not sum to zero is not a journal. */
function balance(lines: PostingLine[]): string {
  return lines
    .reduce(
      (acc, l) =>
        l.direction === 'DEBIT'
          ? acc.minus(usdt(l.amount))
          : acc.plus(usdt(l.amount)),
      usdt('0'),
    )
    .toFixed();
}

describe('bondLegs', () => {
  it('moves the desk’s own money from AVAILABLE into BONDED', () => {
    const lines = bondLegs(MERCHANT, '4.8');

    expect(balance(lines)).toBe('0');
    expect(lines.map((l) => [l.accountType, l.direction])).toEqual([
      ['AVAILABLE', 'DEBIT'],
      ['BONDED', 'CREDIT'],
    ]);
  });
});

describe('deliveryLegs', () => {
  it('pays the desk out of the customer’s locked funds', () => {
    const lines = deliveryLegs({
      customerAccountId: CUSTOMER,
      merchantAccountId: MERCHANT,
      lockedUsdt: '4.8',
      payoutUsdt: '4.32',
    });

    expect(balance(lines)).toBe('0');
    // What the payout does not take is the platform's, by subtraction.
    expect(lines.find((l) => l.accountType === 'REVENUE')?.amount).toBe(
      '0.480000000000000000',
    );
  });

  it('emits no revenue leg at all while the commission is zero', () => {
    const lines = deliveryLegs({
      customerAccountId: CUSTOMER,
      merchantAccountId: MERCHANT,
      lockedUsdt: '4.8',
      payoutUsdt: '4.8',
    });

    expect(lines.some((l) => l.accountType === 'REVENUE')).toBe(false);
    expect(balance(lines)).toBe('0');
  });

  it('leaves the bond alone, unlike a P2P settlement', () => {
    // The complaint window is the whole reason: release the bond here and a
    // dead code reported tomorrow has nothing behind it.
    const lines = deliveryLegs({
      customerAccountId: CUSTOMER,
      merchantAccountId: MERCHANT,
      lockedUsdt: '4.8',
      payoutUsdt: '4.8',
    });

    expect(lines.some((l) => l.accountType === 'BONDED')).toBe(false);
  });
});

describe('bondReleaseLegs', () => {
  it('gives the desk its bond back untouched', () => {
    const lines = bondReleaseLegs(MERCHANT, '4.8');

    expect(balance(lines)).toBe('0');
    expect(lines.map((l) => l.accountType)).toEqual(['BONDED', 'AVAILABLE']);
  });
});

describe('cancelLegs', () => {
  it('refunds the customer when no desk ever took it', () => {
    const lines = cancelLegs({
      customerAccountId: CUSTOMER,
      lockedUsdt: '4.8',
      merchantAccountId: null,
      bondUsdt: null,
    });

    expect(balance(lines)).toBe('0');
    expect(lines).toHaveLength(2);
    expect(lines.every((l) => l.accountId === CUSTOMER)).toBe(true);
  });

  it('refunds the customer and returns the bond in one journal', () => {
    const lines = cancelLegs({
      customerAccountId: CUSTOMER,
      lockedUsdt: '4.8',
      merchantAccountId: MERCHANT,
      bondUsdt: '4.8',
    });

    expect(balance(lines)).toBe('0');
    // PRD §6.9: a clock returns funds to where they started and advances
    // nothing to anybody. Nothing here reaches REVENUE.
    expect(lines.some((l) => l.accountType === 'REVENUE')).toBe(false);
  });
});

describe('complaintRefundLegs', () => {
  it('makes the customer whole out of the desk’s bond', () => {
    const lines = complaintRefundLegs({
      customerAccountId: CUSTOMER,
      merchantAccountId: MERCHANT,
      bondUsdt: '4.8',
    });

    expect(balance(lines)).toBe('0');
    expect(lines.map((l) => [l.accountId, l.accountType])).toEqual([
      [MERCHANT, 'BONDED'],
      [CUSTOMER, 'AVAILABLE'],
    ]);
  });
});
