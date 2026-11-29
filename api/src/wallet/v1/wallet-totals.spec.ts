import { walletTotals } from './wallet-totals';

describe('walletTotals', () => {
  it('sums AVAILABLE + LOCKED + PENDING and excludes BONDED', () => {
    const r = walletTotals(
      { AVAILABLE: '1.5', LOCKED: '2', BONDED: '99', PENDING: '0.5' },
      '90',
    );
    expect(r.total).toBe('4.000000000000000000');
    expect(r.totalInr).toBe('360.00');
  });

  it('returns a null totalInr when the rate feed is down', () => {
    const r = walletTotals(
      { AVAILABLE: '1', LOCKED: '0', BONDED: '0', PENDING: '0' },
      null,
    );
    expect(r.total).toBe('1.000000000000000000');
    expect(r.totalInr).toBeNull();
  });
});
