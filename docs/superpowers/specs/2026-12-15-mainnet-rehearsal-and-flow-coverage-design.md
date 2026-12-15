# The testnet proof, production deployment, and the sell-to-withdraw gap

**Date:** 2026-12-15
**Rounds:** `mainnet-and-flow-coverage-r1-2026-12-15`, `mainnet-rehearsal-approach-r2-2026-12-15`
**Size:** a project. Three strands plus a testnet proof, each shippable alone.

---

## 1. Intent, and why now

> **Revised 2026-12-15, by the client.** The first draft of this document put
> a mainnet rehearsal at the centre. The client asked the right question: a
> test USDT deposit from MetaMask has already worked on testnet, so why can the
> withdrawal back to that same MetaMask wallet not be tested the same way?
>
> **It can.** The withdrawal path is chain-agnostic — the same
> `PayoutService`, the same allowlist, the same TOTP, the same journal, with
> only the RPC endpoint and the token contract differing. Testnet proves
> nearly the whole money path for free, and mainnet shrinks to a thin last
> step. The order below reflects that correction.

Four things are wanted:

1. **Close the sell and withdrawal coverage gap.** A withdrawal has never
   succeeded over HTTP in any test, and nothing crosses from a settled sell
   into a withdrawal of the proceeds.
2. **Prove the real flows on testnet, through the browser** — a customer sell
   to a merchant, then a customer withdrawal and a merchant withdrawal of test
   USDT back out to MetaMask.
3. **Deploy.** Nothing in the repository deploys anywhere today.
4. **Then confirm on mainnet**, from the deployed API, with about $25 of real
   value.

### 1.1 What testnet proves, and what mainnet adds

Worth being precise about, because it decides how much of this costs money.

**Testnet proves, with no real value at risk:** HD derivation · crediting on
`finalized` · the two-transaction sweep and the BEP-20 gas trap · the allowlist
· the 24-hour cooldown · the fresh-OTP requirement · the velocity caps · the
auto-approve threshold · the payout broadcast to an external wallet · the
payout journal · reconciliation against on-chain custody · and every sell and
settlement posting.

**Mainnet adds only:** that the chain-56 configuration path actually resolves
end to end · real gas economics, which are a cost question rather than a
correctness one · and the real Binance-Peg contract, which is a standard
BEP-20 that the stand-in token already mimics.

So mainnet is a **confirmation**, not where the money paths get proved. Nothing
about the design depends on reaching it, and strands A and B below are complete
and valuable on testnet alone.

---

## 2. Goals

- A successful withdrawal through `POST /v1/wallet/withdrawals`, asserted end
  to end against real PostgreSQL.
- One test that walks **sell → settled balance → withdraw**, so the seam
  between settlement and the withdrawal path is crossed by something.
- **A customer withdrawal and a merchant withdrawal of test USDT, driven in
  the browser, arriving in the client's own MetaMask wallet on testnet.** This
  is the goal that answers the original request.
- A customer sell to a merchant, driven in the browser through to settlement.
  **This requires building the merchant's sell-side UTR control, which does not
  exist today** (§7.2.1).
- The API able to run on BSC mainnet (chain 56) **when, and only when, two
  independent environment values agree.**
- A mainnet deposit → sweep → withdrawal round trip from a local API, then the
  same from the deployed API.
- API, engine, web and PostgreSQL deployed, with the deposit watcher running
  and reconciliation scheduled.

## 3. Non-goals

- FIU-IND registration, KYC, and blockchain analytics. Decided out of scope by
  the client (§9).
- Public user signups on mainnet. The mainnet step has no users but the operator.
- Cold storage (PRD §8.3). The mainnet float does not justify it.
- Alert transport. `RUNBOOK.md` §5 records that every signal is a log line;
  routing them to a pager stays out.
- A hot wallet ceiling threshold. Still absent, still named in the runbook.
- Playwright in CI. See §7.4 for the call and the upgrade path.
- The seven clean reconciliation days (PRD §15.7). This work *starts* that
  clock; it does not wait for it.

## 4. Anti-goals — what would make this a failure even if it ships

- **Mainnet reachable by a single pasted environment value.** The guard in
  `chain.config.ts` exists precisely to stop that, and replacing it with a
  plain `BSC_CHAIN_ID` read would be a regression dressed as a feature.
- **A withdrawal test that passes against a mock chain and proves nothing.**
  The HTTP success path must assert the ledger journal, not just a 201.
- **Reaching mainnet before the same path has worked on testnet through the
  browser.** Mainnet confirms; it does not discover.
- **A deployed API that silently stops crediting deposits.** Watcher lag and
  gas wallet floor both fail with every dashboard green (PRD §13.3).
- **Mainnet custody keys in `api/.env`.** Fine for a throwaway testnet seed,
  wrong the moment an address holds real value.

---

## 5. Constraints

| Constraint | Source |
|---|---|
| The ledger is the only truth; no code writes a balance | PRD §5, `CLAUDE.md` |
| Money crosses boundaries as strings, `NUMERIC(38,18)` for USDT | PRD §5.1 |
| Never mock PostgreSQL in a ledger or matching test | PRD §13.4 |
| Managed PostgreSQL with PITR, not self-hosted. No Kubernetes | PRD §12 |
| Deposits credit on `finalized`, never the chain head | PRD §8.2 |
| Withdrawals need allowlist + 24h cooldown + a fresh OTP | PRD §8.4 |
| Custody material lives in the environment or a secret manager, never in `system_setting` and never behind a screen | DEPENDENCIES §2.5 |
| `OTP_STATIC_DEV` must be absent under `NODE_ENV=production` — self-enforcing | `RUNBOOK.md` gate 3 |
| The engine must stay single-process; its Playwright pool and account allocator are in-memory | `engine/Dockerfile` |

---

## 6. Approaches considered

### 6.1 How mainnet opens (round r2, Q1)

| Approach | Trade-off |
|---|---|
| **Chosen — allowlist {97, 56} plus a second, independent env flag, and a startup banner naming the chain** | Keeps the property the guard exists for. Costs one extra variable to set, deliberately. |
| Drive it purely from `BSC_CHAIN_ID` | Simplest, and gives up exactly the protection `chain.config.ts:51` was written to provide. A typo or a copied env file reaches mainnet. |
| A separate rehearsal script that builds mainnet config directly | Matches the existing `chain:roundtrip` shape and touches nothing. But it can never cover the second half of the ask — the *deployed API* has to run on mainnet, and a script does not. |

### 6.2 Shape of the coverage work (round r2, Q2)

| Approach | Trade-off |
|---|---|
| **Chosen — extend `wallet-v1.e2e-spec.ts` with the success path, add a separate sell-to-withdraw journey spec, then a recorded browser run** | Each spec keeps one subject. The journey spec is the only thing that crosses the settlement/withdrawal seam. |
| One combined spec | Shorter to write, and a failure in it says "something in the money path broke" rather than naming which half. |

### 6.3 Where it runs (round r1, Q4)

Priced in December 2026, against this application's actual shape: a low-RSS
Node process that idles, plus a Python process holding a warm Chromium.

| Approach | Monthly | Trade-off |
|---|---|---|
| **Chosen — Railway for API + engine, Neon for PostgreSQL, Cloudflare Pages for web** | ~$15 | Railway bills memory *actually held* at $10/GB-mo. The API holds ~350 MB and idles, so usage billing wins. The engine already ships a `Dockerfile` and a `Procfile` Railway reads. |
| Fly.io + Neon + Cloudflare Pages | ~$20, flat | Bills *allocated* RAM at $6/GB-mo, so the engine must be provisioned for its peak and paid for at peak all month. More predictable, more expensive here. |
| Hetzner VPS + Neon | ~$18–22 | Stopped being the cheap answer in 2026: CPX22 went €5.99 → €19.49 → €16.49 across the year. Adds patching and a box to own for no saving. |
| Render + Neon | ~$32+ | The $7 starter is 512 MB. Chromium does not fit. The engine needs Standard. |

**Redis is not deployed.** Nothing in `api/src` reads `REDIS_URL` —
`p2p.gateway.ts:51` and `catalogue.service.ts:80` both say so in as many
words. It stays in `docker-compose.yml` for local parity and is not a
production service.

### 6.4 Engine deployment (round r2, Q3)

The recommendation was to leave the engine local-only until the Rooter
account sessions are rotated. **The client chose to deploy it with the API at
`DRY_RUN=false`.** Recorded as an accepted risk in §9.

---

## 7. The design

### 7.1 Strand A — testnet is hardcoded in three layers, not one

This is the finding that sizes the mainnet work. Opening chain 56 is not one
edit:

**Layer 1 — the chain-id guard.** `api/src/chain/chain.config.ts:51` throws on
anything but 97.

**Layer 2 — the network code.** The string `'BSC_TESTNET'` is hardcoded in
nine production sites:

| File | Line |
|---|---|
| `chain/hd-wallet.service.ts` | 11 — the exported constant, and the default on line 44 |
| `chain/chain.module.ts` | 132, 166, 221 — watcher, sweep, reconciliation |
| `chain/reconciliation.service.ts` | 54 — a second default |
| `wallet/v1/wallet-v1.controller.ts` | 110, 137 — the network name returned to the browser |
| `wallet/v1/allowlist.service.ts` | 47 — a default constructor parameter |
| `v1/v1.service.ts` | 117 |

It is a foreign key into `blockchain_network.code`, and
`hd-wallet.service.ts:147` refuses to derive an address without a matching
row. **No migration seeds that row** — only scripts and specs insert it. A
mainnet environment therefore needs a `BSC_MAINNET` row before it can hand out
a single deposit address.

**Layer 3 — the viem chain object.** `bscTestnet` from `viem/chains` is
imported and passed in seven production sites: `viem-chain.client.ts:11,35`
and `viem-signer.ts:15,60,83,104,121,163`. A signer holding `bscTestnet` while
the RPC points at mainnet is a chain-id mismatch at broadcast time.

**The design:** all three become one derived value. `ChainConfig` gains the
network code and the viem chain object, both derived from the validated chain
id in `chain.config.ts`, and every site above reads them from config instead
of a literal. `BSC_TESTNET_NETWORK` stops being a constant other modules
import.

The guard becomes: chain 56 is permitted **only** when `BSC_CHAIN_ID=56` *and*
a separate `BSC_ALLOW_MAINNET=true` are both present. Either alone throws, with
a message naming the other. The API logs the resolved chain and network code
once at startup, at warn level for mainnet.

The scripts (`m3-roundtrip`, `m45-spine`, `deploy-test-token`, `demo-seed`,
`fund-accounts`) hardcode `bscTestnet` too. `m3-roundtrip` is the one the
rehearsal runs, so it reads the chain from config; the rest stay as they are,
because deploying a stand-in token or seeding a demo is a testnet-only act by
definition.

### 7.2 Strand B — the coverage gap

**What already exists, so that none of it is rebuilt:**

- `api/test/p2p.e2e-spec.ts:380` completes a sell over HTTP against real
  PostgreSQL, and asserts the settlement journal.
- `withdrawal.service.spec.ts` covers all three PRD §8.4 controls, both
  velocity caps, the fee, review, and idempotency.
- `payout.service.spec.ts` covers broadcast, the journal, a failed broadcast
  left needing a human, and the gas top-up.
- `chain:roundtrip` ran a real testnet deposit → sweep → withdrawal on
  2026-11-21.

**What is missing, and is the whole of this strand:**

1. **The HTTP success path.** `wallet-v1.e2e-spec.ts` exercises only the five
   refusals of `POST /v1/wallet/withdrawals`. A new case funds a wallet by
   journal, allowlists an address, fast-forwards its cooldown the way
   `m3-roundtrip` does, submits a real TOTP code, and asserts both the 201 and
   the resulting `LOCKED` balance and journal.
2. **A `sell-to-withdraw.e2e-spec.ts` journey.** A customer sells 100 USDT at
   ₹97, a merchant accepts and pays, the customer confirms, and the customer
   then withdraws the 97 USDT that settled. It asserts the PRD §15.1 split
   exactly — 97.00 USDT to the merchant, 3.00 to platform revenue — and then
   that the withdrawal draws on a balance that arrived through settlement
   rather than a fixture.

   **The ₹9,700 is asserted on the payment instruction, not on a journal.** The
   platform holds no rupees, so PRD §6.3 posts *no ledger movement* for the
   merchant's bank transfer. A builder looking for an INR journal will not find
   one, and should not add one.

**Strand B needs no chain configuration.** `wallet-v1.controller.ts:158` calls
`withdrawals.request(...)` directly; only the deposit-address routes go through
the `wallets()` guard that 503s without a chain. Requesting a withdrawal locks
funds in the ledger and is pure database work — the broadcast is
`PayoutService`, a separate step. So both specs run exactly as CI runs today,
with no RPC endpoint and no seed.
3. **The merchant's sell-side UTR control** (§7.2.1) — missing, and blocking
   the browser pass.
4. **A recorded browser pass** over both flows (§7.3).

### 7.2.1 The sell flow dead-ends in the UI — found 2026-12-15

**The merchant cannot submit a UTR on a sell order.**
`MerchantOrderDetailPage.tsx:324` renders a notice in place of the control:

> "You are the payer on this SELL order. Paying and submitting the UTR is not
> available on this screen yet."

Step 5 of 7 is therefore missing, and it is the step that produces
`PAYMENT_SUBMITTED`:

| # | Step | Where | State |
|---|---|---|---|
| 1 | Customer gets a sell quote | `wallet-flows.tsx:896`, with payee selection | ✅ |
| 2 | Customer confirms the order | `orders-adapter.ts:68` | ✅ |
| 3 | Merchant sees it in the feed | `MerchantAvailablePage.tsx` | ✅ |
| 4 | Merchant accepts | `merchant-orders-adapter.ts:37` | ✅ |
| 5 | **Merchant pays ₹, submits UTR** | **a stub notice** | ❌ |
| 6 | Customer confirms receipt | `ops-pages.tsx:292` | ⚠️ built, unreachable |
| 7 | Settlement posts | server-side | ✅ |

Step 6 is written and gated correctly on `PAYMENT_SUBMITTED && SELL`, but no
browser path can reach that state. A sell driven through the UI parks in
`ACCEPTED` — the customer's USDT locked, the merchant's bonded — until
`timeout.service.ts:104` expires it and returns the funds. **The buy direction
is complete**; only the sell payer control is missing.

**This is build work, not test work,** and it blocks the §7.3 browser pass. It
joins strand B, ahead of that pass.

Nothing needs designing from scratch:

- `submitUtr()` exists at `orders-adapter.ts:83` and is role-agnostic.
- `merchantAction()` already returns `'SUBMIT_UTR'` (`merchant-actions.ts:19`).
- `MerchantDashboardPage.tsx:419` already labels the button and routes to the
  detail page; only the destination is a stub.
- The customer's BUY-side UTR mutation (`ops-pages.tsx:280–289`) is the pattern
  to follow, and `MerchantModals.tsx` holds the modal precedent.

The API side is complete and proven — `p2p.e2e-spec.ts:380` runs exactly this
path, merchant paying and customer confirming, against real PostgreSQL. So the
server contract is settled and only the screen is owed.

### 7.2.2 Who can withdraw — and who cannot

`withdrawal.service.ts:80` gates on the `WITHDRAW` capability.
`v1.service.ts:60,65` grant it to **CUSTOMER and MERCHANT**. So a merchant
withdrawal needs nothing built: it is the same route, the same controls and the
same journal as a customer's, and the testnet pass below exercises both.

**There is no admin or platform withdrawal, and this document does not add
one.** `WITHDRAW` is not granted to any admin role, the `capability_key` enum
has no platform-level equivalent, and no route moves money out of a `REVENUE`
account. Platform revenue accumulates in the ledger, is readable at
`admin-read.service.ts:140`, and currently has no on-chain exit. That is a gap
to decide on, not a flow to test — raised in §11.

### 7.3 The testnet proof through the browser

This is where the flows the client named actually get proved, and it costs
nothing but faucet tBNB.

**Prerequisite — the hot wallet must hold the test USDT.** Payouts broadcast
from the hot wallet, not from a deposit address, so a deposit has to sweep
first. A sweep fires once an address holds `wallet.sweepThresholdUsdt`. Deposit
above that threshold, or lower the setting, before expecting a withdrawal to
have anything to send.

**The cooldown does not need a SQL hack.**
`withdrawal.addressCooldownHours` is admin-configurable with **`min: 0`**, so
it is set to 0 through `PUT /v1/admin/settings/:key` for the pass and restored
to 24 afterwards. That route is bounded and audited, which a direct `UPDATE`
is not. The 24-hour behaviour itself stays proven by
`allowlist.service.spec.ts`.

The pass, recorded as `docs/MANUAL-TESTING-MAINNET.md`:

1. Deposit test USDT from MetaMask. Already done once by the client; repeated
   here so the run is self-contained.
2. A customer sells to a merchant, both sides driven in the browser, through
   to the customer confirming receipt and the settlement posting.
3. **The customer withdraws to their own MetaMask address** — allowlist it,
   cooldown at 0, fresh TOTP, and the test USDT arrives back in MetaMask.
4. **The merchant withdraws their settled proceeds the same way**, which also
   demonstrates that the 97.00 USDT they earned in step 2 is real and movable.
5. Reconcile. Drift must be zero within tolerance.

Every transaction hash goes in the document, as the M3, M4.5 and M5 records
already do.

### 7.4 Whether the browser run is scripted — my call

`web` runs `vitest` and has no Playwright. Two ways to get a browser run:

- **Chosen: a recorded manual pass**, documented as
  `docs/MANUAL-TESTING-MAINNET.md`, in the same shape as the existing
  `MANUAL-TESTING-M3/M45/M5` documents — which each record a dated run with
  transaction hashes. It reuses the repository's established pattern and adds
  no dependency.
- Playwright in CI. Real value, real maintenance, and new infrastructure for
  two flows. Named here as the upgrade path if the client later wants these
  guarded on every push.

### 7.5 Strand C — deployment

| Piece | Where | Notes |
|---|---|---|
| API | Railway | Always on. `JOBS_ENABLED=true`, which starts the PRD §15.7 reconciliation clock. |
| Engine | Railway | Own service, own volume for its SQLite. **Never scaled past one replica** — the Playwright pool and account allocator are in-memory. |
| Web | Cloudflare Pages | `vite build` is a static bundle. Paying compute for it is waste. |
| PostgreSQL | Neon, free plan to start | 6h PITR capped at 1 GB of change history. **Move to Launch ($19/mo, 7-day PITR) the day real customer money lands** — not before, and not later. |
| Secrets | Railway's secret manager | `BSC_HD_SEED`, `BSC_GAS_WALLET_KEY`, `GIFTCARD_ENCRYPTION_KEYS`, `GIFTCARD_FINGERPRINT_KEY`, `ROOTER_WEBHOOK_SECRET`. Never in the repository, never in `system_setting`. |

An API `Dockerfile` does not exist and is part of this strand. The engine's
does.

**Six-month budget**

| | Months 1–3 | Months 4–6 |
|---|---|---|
| Railway (API + engine) | ~$15 | ~$15 |
| Neon | free | $19 |
| Cloudflare Pages, Sentry, NodeReal | free | free, or ~$0–30 if the mainnet watcher outgrows the free tier |
| Domain | ~$1 | ~$1 |
| **Monthly** | **~$16** | **~$35–65** |

**Roughly $160–$230 over six months.** Excludes the $25 rehearsal float and
all compliance.

### 7.6 The mainnet confirmation

Custody: **a fresh throwaway mainnet seed**, generated for the rehearsal, never
reused for customer funds (round r1, Q2). The real custody policy —
DEPENDENCIES §2.5's three unanswered questions — is decided before customer
money, not before this.

Float: ~$20 USDT, ~$5 BNB (round r1, Q5). USDT returns to an address the
operator controls; the BNB is spent on gas.

Two runs, in order:

1. **Local API against mainnet.** `npm run chain:roundtrip` with
   `BSC_CHAIN_ID=56` and `BSC_ALLOW_MAINNET=true`: derive, deposit, credit on
   finality, sweep, withdraw through the allowlist and a real TOTP, reconcile.
   Must exit zero.
2. **The deployed API against mainnet.** The same round trip driven over HTTP
   against Railway, plus the browser pass from §7.3.

Mainnet USDT is `0x55d398326f99059fF775485246999027B3197955` — listed on
BscScan as *Binance-Peg BSC-USD*, **18 decimals**, verified 2026-12-15. That is
the same width the ledger already uses, so no money-math change. The real
contract replaces the stand-in token, and `chain:deploy-token` is never run
against mainnet.

The cooldown is fast-forwarded the same way `m3-roundtrip.ts:208` already does
it — `UPDATE withdrawal_address SET usable_from = now() - interval '1 minute'`
— and the script says so in its own output, because waiting out 24 hours
proves nothing `allowlist.service.spec.ts` does not already prove.

---

## 8. What is left to the builder

- Whether `BSC_ALLOW_MAINNET` is read in `chain.config.ts` or in
  `isChainConfigured()`. Either satisfies the invariant; the first keeps chain
  decisions in one file and is the likely answer.
- Whether the viem chain object is a field on `ChainConfig` or a small
  `chainFor(chainId)` helper beside it.
- How the journey spec seeds its merchant — `p2p.e2e-spec.ts` already has the
  fixtures and they should be reused rather than rewritten.
- Test ordering and naming inside each spec.
- Railway service names and the exact Cloudflare Pages build command.

## 9. Accepted risks — recorded, not relitigated

**FIU-IND.** PRD §17 and DEPENDENCIES §5.2.2 require FIU-IND registration
before mainnet operation, with a live demo of KYC, transaction monitoring and
blockchain analytics (~$10k/yr). **The client has decided to defer all of it
until the application is proven, on cost grounds** (round r1, Q1). The
rehearsal designed here uses only the operator's own wallets and has no public
users, so it is not the regulated activity. The line this crosses is the first
mainnet transaction involving a customer's money — that is where the gate
bites, and nothing in this document advances past it.

**Engine at `DRY_RUN=false`** (round r2, Q3). `RUNBOOK.md` release gate 2 holds
the engine at `DRY_RUN=true` until the Rooter shop account sessions are
re-established from a fresh login, the A1Topup token is in a secret manager,
and the server IP is whitelisted. The client has chosen to deploy with
`DRY_RUN=false`. Two practical consequences, which are facts rather than
objections: the sessions that arrived through a chat window are both
compromised and probably stale, so the first real order will most likely fail
on expired cookies; and until they are rotated, that account can be driven by
anyone else who holds them. The deployment provisions for `DRY_RUN=false`; the
sessions must be re-imported from a fresh login for it to do anything but
fail.

**Mainnet seed in Railway's secret manager, not a hardware wallet.**
Proportionate to a $25 float, and explicitly not the answer for customer
funds.

---

## 10. Order of work

Reordered after the client's correction in §1: the testnet proof moves ahead of
all mainnet work, because it is where the flows actually get proved and it
costs nothing.

1. **Strand B** — the coverage gap, **plus the merchant's sell-side UTR
   control** (§7.2.1). No chain, no deployment, no money. It is also the honest
   precondition for everything after it: a withdrawal that has never succeeded
   in a test should not first succeed against a real chain, and a sell flow
   that cannot complete in a browser cannot be proved in one.
2. **The testnet browser proof** (§7.3) — sell, customer withdrawal to
   MetaMask, merchant withdrawal, reconcile. **This is the milestone that
   answers what the client asked for.** It needs no new code beyond strand B,
   no deployment and no real money — only faucet tBNB and the cooldown setting
   at 0.
3. **Strand C** — deploy. The seven-day reconciliation clock (PRD §15.7) starts
   here, so it starts as early as possible.
4. **Strand A** — the three hardcoded layers, then the mainnet confirmation
   (§7.6), local first and then from the deployed API.

Each step ends green and committable on its own. Steps 1 and 2 together deliver
the whole of the client's original request on testnet; 3 and 4 are what turn it
into a running product.

---

## 11. Raised, not designed — platform revenue has no exit

Found while checking who holds `WITHDRAW` (§7.2.2). The platform's 3% sell-side
cut and its buy-side fee post to a `REVENUE` ledger account correctly, and
`admin-read.service.ts:140` totals them for the admin dashboard. **Nothing can
move that money on chain.** There is no admin `WITHDRAW` grant, no
platform-level capability in the `capability_key` enum, and no route.

Mechanically the funds are safe — they are in the hot wallet, inside custody,
and reconciliation counts them. But the business cannot take its own revenue
out without a developer and a shell.

This is deliberate ground, not an oversight: `RUNBOOK.md` §5 already records
that there is no admin balance-correction route, for the same reason — moving
platform money needs its own design pass covering who may authorise it, what
approval it needs, and what audit it leaves. **It is out of scope here and
wants its own round.**
