import { MockRechargeAdapter } from './mock-recharge.adapter';
import { RechargeRejection } from './recharge.port';

/**
 * The mock exists to reproduce A1Topup's **sandbox digit rules**, not to
 * invent its own fixture — so the same test describes the mock and the real
 * sandbox. When a working token arrives these cases can be pointed at the
 * live sandbox unchanged, and anything the mock gets wrong surfaces at once.
 *
 * | Last digit | place() | settles to | when |
 * |---|---|---|---|
 * | 0–6 | Success | — | at once |
 * | 7 | Pending | Failure | ~1 min |
 * | 8 | Pending | Success | ~1 min |
 * | 9 | Failure | — | at once |
 */

let clock = 1_000_000;
const now = () => clock;

function adapter() {
  clock = 1_000_000;
  return new MockRechargeAdapter({ now, pendingResolvesAfterMs: 60_000 });
}

const base = {
  operatorCode: 'A',
  circleCode: '0',
  amountInr: '100',
};

const place = (number: string, orderId: string) => ({
  ...base,
  number,
  externalOrderId: orderId,
});

describe('the sandbox digit rules', () => {
  it.each(['0', '1', '5', '6'])(
    'settles a number ending %s immediately as Success',
    async (digit) => {
      const res = await adapter().place(
        place(`98765432${digit}`, `o-${digit}`),
      );
      expect(res.state).toBe('SUCCESS');
      // The commission block only comes back on a resolved recharge.
      expect(res.costInr).toBe('98.00');
    },
  );

  it('fails a number ending 9 immediately', async () => {
    const res = await adapter().place(place('9876543219', 'o9'));
    expect(res.state).toBe('FAILURE');
    expect(res.costInr).toBeNull();
  });

  it('holds a number ending 8 Pending, then settles it Success', async () => {
    const a = adapter();
    const first = await a.place(place('9876543218', 'o8'));
    expect(first.state).toBe('PENDING');
    expect(first.costInr).toBeNull();

    // Still inside the window: the money must stay locked.
    clock += 30_000;
    expect((await a.read('o8')).state).toBe('PENDING');

    clock += 31_000;
    const settled = await a.read('o8');
    expect(settled.state).toBe('SUCCESS');
    expect(settled.costInr).toBe('98.00');
  });

  it('holds a number ending 7 Pending, then settles it Failure', async () => {
    // The pair that matters most: 7 and 8 are the only way to exercise the
    // path where a customer's USDT sits in LOCKED and the poller and the
    // callback race for it.
    const a = adapter();
    expect((await a.place(place('9876543217', 'o7'))).state).toBe('PENDING');
    clock += 61_000;
    expect((await a.read('o7')).state).toBe('FAILURE');
  });

  it('stamps sandbox transaction ids with the 9000 prefix', async () => {
    const res = await adapter().place(place('9876543210', 'o-id'));
    expect(res.providerTxId).toMatch(/^9000/);
  });
});

describe('what the vendor refuses', () => {
  it('refuses a repeated orderid, as the vendor does', async () => {
    // The second of the two idempotency guards the design leans on: our own
    // unique key, and theirs.
    const a = adapter();
    await a.place(place('9876543210', 'same'));
    await expect(a.place(place('9876543210', 'same'))).rejects.toMatchObject({
      reason: 'DUPLICATE_ORDERID',
    });
  });

  it('refuses anything under ₹10', async () => {
    await expect(
      adapter().place({ ...place('9876543210', 'cheap'), amountInr: '9' }),
    ).rejects.toBeInstanceOf(RechargeRejection);
  });

  it('answers an unknown orderid as a rejection, so settlement refunds', async () => {
    // "The vendor has no record of it" is a real answer: the recharge never
    // happened, and holding the money against it would help nobody.
    await expect(adapter().read('never-placed')).rejects.toMatchObject({
      reason: 'UNKNOWN_ORDERID',
    });
  });

  it('refuses a number that does not end in a digit rather than defaulting', async () => {
    await expect(
      adapter().place(place('98765432ab', 'bad')),
    ).rejects.toMatchObject({ reason: 'BAD_NUMBER' });
  });
});

it('answers the sandbox balance', async () => {
  expect(await adapter().balanceInr()).toBe('10000.00');
});
