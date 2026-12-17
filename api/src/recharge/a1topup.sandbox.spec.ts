import {
  A1TopupAdapter,
  LIVE_BASE_URL,
  SANDBOX_BASE_URL,
} from './a1topup.adapter';

/**
 * The adapter against the **real A1Topup sandbox**.
 *
 * Everything else in this directory tests the adapter against stubbed bodies
 * transcribed from the vendor's guide. A transcribed contract is not an
 * observed one: the 2026-12-15 slice shipped tested entirely against a mock
 * and the first probe of the real host found a divergence that would have
 * locked every customer's funds forever (no commission block, ever — see
 * `docs/vendor/a1topup/OBSERVED-API.md`). This file exists so that never
 * again depends on somebody remembering to run a shell script.
 *
 * **Skipped without `A1TOPUP_TOKEN`**, so CI with no credential stays green
 * and a developer with one gets real coverage. The sandbox needs no IP
 * whitelist, its balance is permanently `10000.00`, and it spends nothing.
 *
 * Run it with:
 *
 *   cd api && A1TOPUP_TOKEN=$(grep -E '^A1TOPUP_TOKEN=' .env | cut -d= -f2-) \
 *     npx jest src/recharge/a1topup.sandbox.spec.ts
 */

const token = process.env.A1TOPUP_TOKEN?.trim();
const describeWithToken = token ? describe : describe.skip;

/** Each `orderid` is accepted exactly once, ever — so every one is unique. */
const stamp = Date.now();
const orderId = (suffix: string) => `jest-${stamp}-${suffix}`;

/**
 * The sandbox keys its outcome off the **last digit of the number**:
 * `0`–`6` immediate Success, `7` Pending then Failure, `8` Pending then
 * Success, `9` immediate Failure.
 */
const SUCCESS_NUMBER = '9876543211';
const FAILURE_NUMBER = '9876543219';
const PENDING_NUMBER = '9876543218';

describeWithToken('A1TopupAdapter against the real sandbox', () => {
  // Never the live prefix. `/recharge` is real money against an
  // un-whitelisted IP, and release gate 5.4.4 holds it shut; a stray
  // A1TOPUP_BASE_URL in a developer's environment must not be able to point
  // this suite at it.
  const baseUrl = SANDBOX_BASE_URL;

  beforeAll(() => {
    expect(baseUrl).not.toBe(LIVE_BASE_URL);
  });

  const adapter = () => new A1TopupAdapter({ baseUrl, token: token! });

  const request = (number: string, suffix: string) => ({
    operatorCode: 'A',
    circleCode: '0',
    number,
    amountInr: '10',
    externalOrderId: orderId(suffix),
  });

  it('reads our float', async () => {
    expect(await adapter().balanceInr()).toBe('10000.00');
  });

  it('places a recharge that succeeds at once', async () => {
    const res = await adapter().place(request(SUCCESS_NUMBER, 'ok'));

    expect(res.state).toBe('SUCCESS');
    expect(res.operatorRef).toMatch(/^SBX/);

    // Observed 2026-12-17 and the reason `complete()` settles at zero
    // commission: `commission=1` was sent and the sandbox returned no
    // commission block at all. If this ever stops being null, the sandbox has
    // started modelling a float and the published contract is live again.
    expect(res.costInr).toBeNull();
  });

  it('reports a rejected recharge as a failure', async () => {
    const res = await adapter().place(request(FAILURE_NUMBER, 'fail'));
    expect(res.state).toBe('FAILURE');
  });

  /**
   * Placement only. Digits 7 and 8 do settle — both were confirmed by hand on
   * 2026-12-17, `7` to Failure and `8` to Success — but they took **more than
   * four minutes**, against the guide's claim of about one. Asserting the
   * settlement inside a Jest timeout would flake, so the pending→terminal
   * transition stays a manual check with `docs/vendor/a1topup/probe.sh`.
   */
  it('reports a pending recharge as pending, without guessing at its outcome', async () => {
    const res = await adapter().place(request(PENDING_NUMBER, 'pending'));
    expect(res.state).toBe('PENDING');
    expect(res.costInr).toBeNull();
  });

  it('raises a fault for an order it has never seen', async () => {
    // Not a rejection: this is what a submission still in flight looks like,
    // and refunding on it would pay a customer whose phone then gets credited.
    await expect(adapter().read(orderId('never-placed'))).rejects.toMatchObject(
      { name: 'RechargeFault', reason: 'NOT_FOUND' },
    );
  });

  /**
   * Observed 2026-12-17, and not what the plan for this work assumed: a
   * repeated `orderid` is **not** a `RechargeRejection`. It comes back as an
   * ordinary `Failure` with `txid` `"0"` and the reason in `opid`, exactly
   * like a recharge the operator turned down.
   *
   * The outcome is the same either way — both paths refund — so nothing is
   * mis-settled. It is pinned here because the distinction is invisible from
   * the body and a future reader would otherwise assume the rejection list
   * covers it.
   *
   * Reaching this in production would mean `place` ran twice for one row,
   * which `submitted_at` exists to prevent. It is a bug to find, not a state
   * to handle, which is why it gets no grace window.
   */
  it('reports a repeated orderid as a failure carrying its reason', async () => {
    const req = request(SUCCESS_NUMBER, 'duplicate');
    await adapter().place(req);

    const res = await adapter().place(req);
    expect(res.state).toBe('FAILURE');
    expect(res.operatorRef).toBe('Duplicate orderid');
    expect(res.providerTxId).toBe('0');
  });

  it('reports an amount below the vendor floor as a failure', async () => {
    // Unreachable in production: `RechargeService.resolveAmount` refuses
    // anything under MIN_RECHARGE_INR before a rupee is locked, let alone
    // before the vendor is called. Pinned so the vendor's own floor is on
    // record as observed rather than assumed.
    const res = await adapter().place({
      ...request(SUCCESS_NUMBER, 'tiny'),
      amountInr: '5',
    });
    expect(res.state).toBe('FAILURE');
    expect(res.operatorRef).toBe('Invalid Amount');
  });
});
