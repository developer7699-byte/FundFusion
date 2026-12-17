# Grilling — FundFusion / PandaPay (Crypto-to-UPI, P2P USDT, Digital Store)

**Idea (grill-me/IDEA.md):** a crypto platform where users deposit/withdraw USDT on
BEP-20, trade P2P, and pay utilities and gift cards. Roles: user, merchant, super admin.

**Reference documents (reference only, not requirements):**

| Document | Status |
|---|---|
| `PandaPay SOW & Engineering Master Blueprint V2.0` (23 pp) | The real spec. Supersedes SOW V1.0 and Draft v0.2. Staking permanently removed. |
| `Crypto_UPI_Settlement_SOW V1.0` (22 pp, scanned) | Superseded by V2.0. Earlier agency proposal, same skeleton, less detail. |
| `grill-me/IDEA.md` (FASTXP2P Blueprint v1.0) | Earlier self-authored plan. Mock-first, Next.js. Conflicts with the repo as built. |

**Repo as found (16 Nov 2026):**

- `web/` — Vite + React 19 + Tailwind 4, ~21,900 LOC. Covers far more than scope
  (Launchpad, Copy Trade, Earn, Virtual Card, Leaderboard, Rewards, Cardless Cash).
- `api/` — NestJS 11, ~2,500 LOC, **in-memory store that resets on restart**.
- `api/prisma/schema.prisma` — 536 lines, 30+ models, sound double-entry shape, **unused**.
- Four competing product names: FundFusion, NEXORA PAY, PandaPay, FASTXP2P.

**Status:** COMPLETE — 47 decisions, 9 rounds, frontier empty. All rounds closed on the questions page 2026-11-27. See `PRD.md`. Branch: `feat/v1-rebuild`.

---

## Round 1 — Scope lock: what is in v1, what is out

| # | Question | Your answer | Your comment |
|---|----------|-------------|--------------|
| q1 | The v1 spine | **A — Wallet (USDT BEP-20) + P2P buy/sell with merchant escrow. Nothing else.** *(rec)* | — |
| q2 | Does the platform hold INR | **A — Never. INR moves merchant↔customer by UPI; platform records the UTR and moves USDT only.** *(rec)* | — |
| q3 | Chains and assets | **A — USDT on BEP-20 only.** *(rec)* | — |
| q4 | Custody model | **A — Fully custodial, self-managed HD wallet, isolated signer interface.** *(rec)* | — |
| q5 | Real chain or mock | **A — Real BEP-20 on BSC testnet, mainnet behind a flag.** *(rec)* | — |
| q6 | Client surfaces | **B — Responsive web, PWA-installable.** *(rec)* | Web application only. No contract for Android/iOS apps. |
| q7 | Identity verification | **A — Phone OTP, flat limits, limit engine built for later tiers.** *(rec)* · **CHANGED (R7, 2026-11-21): identity moved to email + authenticator; phone dropped.** | Onboarding via OAuth, email **and** phone — but verification is phone OTP only. |
| q8 | Fate of existing code | **A — Keep repo + design system, delete out-of-scope screens, rebuild backend on PostgreSQL.** *(rec)* | **Re-evaluate the tech stack on both sides.** Cut a branch off `main`, then change. |
| q9 | Commercial engine | **A — Configurable versioned fee engine + 3%/3.75% postings. Weekly bonus pool deferred.** *(rec)* | — |

**Summary.** v1 is deliberately narrow: a custodial USDT BEP-20 wallet on a real
double-entry ledger, plus a P2P buy/sell market with merchant escrow — on BSC
testnet, as one responsive web app, with phone-OTP verification and a
configurable fee engine. UPI QR pay, gift cards, game top-ups, utilities,
verification tiers, native apps and the weekly merchant bonus pool are all **out
of v1**.

Two answers opened new ground rather than closing it. **q2=A** means the platform
has no INR to seize, so merchant INR liquidity is self-declared and
unenforceable — Round 2 q11 closes that hole. **q8** reopened the tech stack on
both sides — Round 2 q14 and q15.

Working branch: `feat/v1-rebuild`, cut from `main`. `main` stays as the last
known state of the prototype.

---

## Round 2 — The P2P engine, the INR problem, and the stack

| # | Question | Your answer | Your comment |
|---|----------|-------------|--------------|
| q10 | Shape of the P2P market | **B — Quote-and-broadcast, first-accept-wins. Platform sets the rate.** *(rec)* | — |
| q11 | Proving merchant INR capacity | **A — USDT collateral locked at accept; the bond IS the INR guarantee.** *(rec)* | Asked how Binance handles this. Answered; re-confirming as q11b. |
| q12 | Who confirms the INR arrived | **A — The receiver confirms. Payer uploads UTR. No confirmation → admin dispute.** *(rec)* | — |
| q13 | Rate source and spread | **PENDING** — worked example provided, re-asked as q13b | "Explain this with example then I'll answer in the next round." |
| q14 | Frontend stack | **A — Keep Vite + React SPA + vite-plugin-pwa.** *(rec)* | — |
| q15 | Backend stack | **A — NestJS + Drizzle + PostgreSQL + Redis/BullMQ.** *(rec)* | — |
| q16 | Product name | **C — FundFusion** | Name not confirmed; use what the UI says. → `PLATFORM_NAME` config key, default = current UI string; package stays `fundfusion`. |
| q17 | Team and deadline | **A — You + me, no fixed external deadline. Ledger → P2P engine → surfaces.** *(rec)* | — |

**Summary.** The engine is settled: the platform quotes a price, broadcasts to
eligible merchants, and the first to accept wins atomically. Merchants bond USDT
against their INR obligations, because the platform has no INR to seize. The INR
recipient is the oracle on settlement, with UTR evidence and an admin dispute
queue behind it — which makes **disputes a core operational surface, not an edge
case**. Stack: NestJS + Drizzle + PostgreSQL + Redis/BullMQ behind the existing
Vite + React SPA. Two of us, no external deadline, correctness first.

**Open from this round:** q13 (rate engine) deferred for a worked example —
re-asked as q13b. q11 re-confirmed as q11b now that the Binance precedent is on
the table.

### On the Binance question (q11)

Binance does not custody fiat either. Their protection is **structural**: crypto
is escrowed first, so the fiat payer never pays out of someone else's locked
funds. If the fiat buyer ghosts, the trade times out and the crypto returns —
nothing was at risk. Policing is reputational: cancellation-rate metrics,
temporary bans, an appeal desk working from bank statements, plus a standing
security deposit for merchant-tier accounts only.

Mapped onto us, the customer also loses only time, so a Binance-style model
genuinely loses no money. The case for collateral is that **our customer is a
payer, not a trader** (their quote dies and the rate may have moved), that phase-2
UPI QR pay puts someone at a shop counter, and that broadcast-to-eligible means
*we* chose the merchant. Correction to Round 2: the capital objection was
overstated — per-order locking and a standing deposit are economically
near-identical. The real cost of collateral is **merchant supply**, not capital.

---

## Round 3 — Rate engine re-ask, money movement, operational policy

| # | Question | Your answer | Your comment |
|---|----------|-------------|--------------|
| q13b | Rate engine (re-asked with worked example) | **A — Pluggable provider: feed + admin markup + bounded manual override + immutable snapshot, 90s TTL.** *(rec)* | — |
| q11b | Collateral vs reputation | **A — Keep USDT collateral per order.** *(rec)* | Confirmed after seeing the Binance precedent. |
| q18 | Pre-verification limits | **A — Phone OTP is the financial gate. One phone = one account.** *(rec)* · **CHANGED (R7): authenticator is the gate; one-phone-one-account replaced by merchant manual review.** | — |
| q19 | Deposit confirmations | **CHANGED 2026-11-16 → credit on `finalized` block tag, ~1–2s.** Originally A (15 confirmations, ~45s). | Premise was stale: BSC block time is ~0.45s since Fermi (Jan 2026), and BEP-126 gives deterministic finality. Counting confirmations is now slower *and* weaker than reading the finalized head. Reorg-reversal path still built. |
| q20 | Custody of swept funds | **A — Threshold sweep → hot wallet (days of withdrawals) → cold. Funded gas wallet with alerts.** *(rec)* | — |
| q21 | Withdrawal approval | **A — Auto below a threshold with velocity caps; manual above or on risk flag.** *(rec)* | — |
| q22 | Timeout windows | **A — 120s / 15min / 15min. Receiver timeout → DISPUTE, never auto-release.** *(rec)* | — |
| q23 | Merchant broadcast | **A — WebSocket gateway over Redis pub/sub, single publish instant.** *(rec)* | — |
| q24 | Admin roles | **A — Two roles: SUPPORT (read, no money) and SUPER_ADMIN (MFA + reason code).** *(rec)* | **Super admin must control permissions at role level AND user level, as service/feature capabilities** — e.g. block gift cards for one user, block self-withdrawal for another. |

**Summary.** Money movement is fully specified. Deposits credit at 15
confirmations with a reorg-reversal journal; funds sweep to a bounded hot wallet
with cold storage behind it and a monitored gas wallet (BEP-20 sweeps need BNB
*in* each deposit address — two transactions, recurring dust cost). Withdrawals
auto-approve under a threshold but always sit behind an address allowlist, a 24h
cooldown on new addresses, and a fresh OTP. Phone OTP gates everything
financial, one phone to one account. Timeouts may return funds, **never advance
them** — receiver silence escalates to dispute. Merchants get orders over
WebSocket from a single publish instant, with broadcast and accept timestamps
logged for fairness.

Your q24 comment adds an **entitlement layer** over RBAC: capabilities
controllable per role *and* per user. Shapes Round 4 q25.

---

## Round 4 — Entitlements, disputes, and everything around the code

| # | Question | Your answer | Your comment |
|---|----------|-------------|--------------|
| q25 | Per-user capability model | **A — Capability registry. Roles grant; per-user GRANT/DENY overrides; DENY wins; actor + reason + optional expiry.** *(rec)* | — |
| q26 | Defaulting merchant's bond | **A — Proportionate penalty: customer refunded in full, configurable compensation from bond, rest released, repeat defaults auto-pause.** *(rec)* | — |
| q27 | Notifications and OTP | **A — In-app centre as durable record + web push + email + SMS for OTP only. India-capable DLT vendor.** *(rec)* | — |
| q28 | Environments | **A — Local Compose + ONE always-on staging on BSC testnet. Production decided later.** *(rec)* | — |
| q29 | Backup and reconciliation | **A — Managed Postgres + PITR + restore drill, plus automated ledger-vs-on-chain reconciliation with drift alerts.** *(rec)* | — |
| q30 | Observability | **A — Structured logs with request id + idempotency key, error tracking, money metrics, five named alerts.** *(rec)* | — |
| q31 | Testing | **A — Decimal unit tests, real-Postgres integration tests, N-way concurrency test, invariant test. Thin E2E.** *(rec)* | — |
| q32 | Milestones and DoD | **A — M0–M7, with a thin end-to-end spine proven on testnet after M4 before surfaces are polished.** *(rec)* | — |

**Summary.** Everything around the code is now decided. Capabilities are a
registry with per-user overrides where DENY wins and holds can expire. A
defaulting merchant refunds the customer in full and pays a proportionate
penalty from the bond — never full forfeiture, because merchant supply is the
scarce resource. One always-on staging environment on BSC testnet, managed
Postgres with PITR, and a reconciliation job comparing the ledger against
on-chain custody — the only check whose two sides come from independent systems.
Alerts focus on the silent failures: gas wallet floor and deposit watcher lag.
Tests run against real Postgres, never a mock, with an invariant test over
random operation sequences. **v1 is done when the SOW acceptance tests pass on
testnet and reconciliation is clean for seven consecutive days.**

**Launch gates identified (not engineering tasks):** FIU-IND registration and
KYC/AML before mainnet money moves; TRAI DLT registration before transactional
SMS works at all.

---

## Round 5 — The buy-side revenue hole, money representation, order denomination

Working through q26 exposed a gap that q9 had papered over. Sell-side revenue is
clean because the platform cuts from an asset it custodies. Buy-side has no such
asset: the customer pays INR straight into the merchant's bank and the merchant
releases USDT, so **the platform earns nothing**. The SOW's "3.75% direct merchant
reward" is not a platform payment at all — it is the merchant's own spread,
realised in INR, outside the system. That is also why open-register item D-01
cannot settle on a calculation basis: there is no platform-visible money to
compute a basis from.

| # | Question | Your answer | Your comment |
|---|----------|-------------|--------------|
| q33 | Buy-side platform revenue | **A — Charge the MERCHANT a platform fee in USDT, debited from available balance on completion.** *(rec)* | — |
| q34 | Money storage and rounding | **A — NUMERIC(38,18) USDT / NUMERIC(20,2) INR, decimal strings, conservative rounding, residue to a ROUNDING ledger account.** *(rec)* | — |
| q35 | Order denomination | **A — Both directions, snapshot both figures plus an authoritative-side flag.** *(rec)* | — |
| q36 | Buy-order abandonment | **A — Concurrent-order cap, abandonment rate, escalating cooldown. Merchant never penalised.** *(rec)* | — |

**Summary.** The buy-side hole is closed: the platform earns in the asset it
custodies, by debiting the merchant a configurable USDT fee inside the same
settlement journal. The customer's quote stays honest — they ask for 97 USDT and
receive exactly 97. Money is fixed-point throughout, never a float, and every
rounding residue lands in a dedicated `ROUNDING` account so journals balance to
the last unit. Orders may be denominated in either USDT or INR, which is what
phase-2 UPI QR pay will require. Customer abandonment is controlled by limits
rather than bonds, because a first-time buyer has an empty wallet by definition.

---

## Round 6 — M4: two clocks over one order (`engine-r1`)

| # | Question | Your answer | Your comment |
|---|----------|-------------|--------------|
| q37 | Which clock binds at accept — the quote's 90s TTL or the order's 120s search window | **A — The search window binds at accept; the TTL only bounds the customer's decision to confirm.** *(rec)* | Accepted the recommendation — this is what is built. |

**Summary.** A code review flagged that PRD §6.7's "accept asserts the quote
has not expired" is unimplementable against a 90s TTL under a 120s search
window — literally read, every order dies at 90s. Resolved: the two clocks
guard different risks. The TTL stops a customer sitting on a favourable price
and confirming only when the market moves their way — that risk ends at
confirmation, when their USDT locks. The merchant-side risk is bounded by the
search window. The settings registry already refuses a window shorter than the
TTL, so the gap cannot be configured open.

---

## Round 7 — Email-only identity: what replaces one-phone-one-account (`identity-r1`)

| # | Question | Your answer | Your comment |
|---|----------|-------------|--------------|
| q38 | With phone verification gone, what stops one person running many accounts and self-trading | **B — Manual review of merchants only; self-dealing needs both sides, so gating the bonded side breaks it.** *(rec, with C as honest fallback)* | Gate the bonded side; self-dealing needs both sides. |

**Summary.** Identity moved to email + authenticator on 2026-11-21, which takes
TRAI DLT registration off the critical path — a real win — but email is near-free
to create, so PRD §9.1's "one verified phone = one account" anti-self-dealing
property is gone. Resolution: self-dealing needs a merchant on one side, and
merchants already bond USDT and already need approval, so gating the merchant
side breaks the loop at its narrowest point for no new cost. v1 has no incentive
programme, so the honest fallback (C) — accept it, since self-trading only burns
fees — holds until any referral/rewards scheme lands.

**Supersedes:** q7 and q18 (phone OTP as the financial gate, one-phone-one-account)
— both marked **Changed** above.

---

## Round 8 — UI rebuild: porting main's design onto the real v1 API (`ui-r1`)

| # | Question | Your answer | Your comment |
|---|----------|-------------|--------------|
| ui-r1-q1 | What does "use exact main UI" cover | **main's visual design/layout/components, but only the v1-legal screens.** *(rec)* | Banned scope dropped. |
| ui-r1-q2 | What do we build on | **CHANGED from rec — drop current UI, port main's screens, rip out the prototype API, rewire to v1.** | Chose option 1 over the reskin recommendation. |
| ui-r1-q3 | First slice | **Auth + wallet (deposit/withdraw) + buy + sell + payment-methods + order detail.** *(rec)* | The smallest set where money round-trips. |
| ui-r1-q4 | Out-of-scope screens — delete or hide | **CHANGED from rec — keep components in the tree but unreachable (no route/nav).** | Chose hide over delete. |
| ui-r1-q5 | main's BTC/ETH wallet vs v1 USDT+INR | **Drop multi-asset; wallet shows USDT + INR estimate only.** *(rec)* | Matches the ledger. |

**Summary.** The UI is rebuilt from main's visual language but scoped to v1-legal
screens only. Two answers departed from the recommendation: you chose to port
main's screens and rewire from scratch rather than reskin the already-tested
v1-wired spine (q2), and to keep out-of-scope components parked-but-unreachable
rather than delete them (q4). The q4 choice sits in tension with CLAUDE.md §3
("do not leave routes or tables lying around") — tolerable only while the parked
components carry no route and no nav; revisit if any become reachable.

---

## Round 9 — UI rebuild: gaps the builder check surfaced (`ui-r2`)

| # | Question | Your answer | Your comment |
|---|----------|-------------|--------------|
| ui-r2-q1 | Who accepts a buy/sell order so it completes on testnet this slice | **Seed/operator merchant stands in as counterparty; no merchant UI this slice.** *(rec)* | — |
| ui-r2-q2 | MFA enrollment screen main never designed | **Design a new MFA-enrollment screen in main's visual language.** *(rec)* | Documented deviation. |
| ui-r2-q3 | main's four wallet tiles vs v1's two operations | **Send = inert ParkedAction; Withdraw = real external send; Deposit/Receive = address screen.** *(rec)* | — |
| ui-r2-q4 | Where the INR estimate comes from | **USDT only this slice; raise a backend finding for a server-computed INR estimate.** *(rec)* | — |

**Summary.** The first UI slice is made buildable on testnet: a seed/operator
merchant stands in as the order counterparty so buy/sell complete without a
merchant UI; a new MFA-enrollment screen is drawn in main's visual language
(logged as a deliberate deviation since main never designed one); the four
main wallet tiles collapse onto v1's two real operations with Send parked; and
the INR estimate is deferred to a server-computed value (§5 forbids a
client-side figure) with a backend finding raised, USDT-only until it lands.

---

# Grilling complete

**47 decisions across 9 rounds (36 in the scope rounds R1–R5, 11 in the build
rounds R6–R9). Frontier empty.** Specification written to `PRD.md`. The four
build rounds moved from scope to construction: the order-clock ambiguity (R6),
the loss of the phone anti-self-dealing property under email identity (R7), and
the UI rebuild onto the real v1 API (R8–R9).

## How the answers shaped the idea

The idea arrived as a four-subsystem platform and leaves as **one spine built
properly**. Gift cards, game top-ups, the Rooter Playwright worker, utilities,
UPI QR pay, verification tiers, native apps and the weekly merchant bonus pool
are all out of v1 — not abandoned, but sequenced behind a ledger that has to be
correct first.

Three answers did most of the reshaping:

1. **q2 — the platform never touches INR.** This kept the project out of RBI
   payment-aggregator territory, and it broke the SOW's merchant eligibility
   rule in the same move, since a self-declared INR balance is unenforceable.
   The replacement is a **USDT bond**: the merchant's own custodied crypto is
   the guarantee behind their INR promise.

2. **q10 — quote-and-broadcast, not an ad board.** The platform owns the price,
   and therefore the spread risk. That made the rate engine, the quote TTL and
   the immutable snapshot load-bearing rather than incidental.

3. **q33 — the buy-side revenue hole.** Following the bond mechanics through
   showed the platform earned nothing on buy-side orders, and that the SOW's
   "3.75% merchant reward" was never a platform payment at all. Revenue now
   arrives as a merchant-side USDT fee, in the asset the platform controls,
   inside the settlement journal.

The recurring principle underneath all three: **the platform can only enforce
what it custodies.** Every control in this design reduces to that sentence.

---

# Phase 2 grilling — the store and recharge

The v1 grilling above is closed. This section begins a separate session, on a
feature that was deliberately left out of v1 and whose door PRD §18 designed.

## Round 10 — Gift cards and recharge: the client APIs arrived (`giftcard-recharge-r1-2026-12-05`)

| Question | Chosen answer | Comment |
|---|---|---|
| Q1 Re-entry vs the mock-only rule | **New decision doc amending 2026-11-28; §3 unchanged** | "One normal feature, built in phase 2." |
| Q2 Pricing and cost data | **Strip cost/margin in the backend, charge `customer_price`, delete the fake cashback badges** | Not certain. Hit every relevant endpoint on both providers, read the real responses, shape them to our use case. Client: `/api/v1/admin/*` is their control plane — the website uses the non-admin endpoints with the `web_live_…` key, not `x-admin-secret`. |
| Q3 What the wallet is debited in | **USDT at a rate locked on the order row; INR is metadata** | ₹100 card at ₹102.34/USDT → `0.97149` USDT. |
| Q4 The journal shape | **Mirror the withdrawal journal; `MANUAL_REVIEW` money stays `LOCKED`** | — |
| Q5 Catalog storage | **Cached backend proxy, no catalog tables, pack snapshotted onto the order** | — |
| Q6 Webhook or polling | **Changed from the recommendation — webhook *and* polling** | Webhook configuration to be confirmed with the client; polling stays the safety net. |
| Q7 Mock compatibility | **One provider port, mock adapter chosen by env** | — |
| Q8 The admin screen | **Provider-facing; own-inventory and Simulator stay Demo** | — |
| Q9 Provider floats | **Convert and validate at the adapter boundary; refuse anything lossy** | "Be cautious — this is related to real money." |
| Q10 Recharge documentation | **Hold lifted; provider-agnostic port stands** | The screenshot identifies **A1Topup**, not Rooter: token auth, one recharge URL, whitelisted-IP check. A credential, not a contract. |
| Q11 Capability grants | *Unanswered* | Carried into round 11. |

## How the answers shaped the feature

The feature arrived looking like two integrations and leaves as **one port with
three adapters** — Rooter, A1Topup and a mock chosen by env. Everything else
follows from two sentences.

**"The UI screen is the source of truth."** The backend is built to the
confirmed screens, which settles the admin question before it is asked: the
gift-card screen's provider-facing half goes live, its own-inventory half stays
Demo, and nothing is deleted to make the backend's life easier.

**"The platform can only enforce what it custodies"** — the same principle that
shaped v1 — decides the money. The wallet holds USDT, so USDT is what is
debited, at a rate locked on the order row; an INR wallet would mean a new
bucket, a new deposit path and new reconciliation for one feature. The journal
is the withdrawal journal, which makes the client's never-auto-refund rule
structural rather than a comment someone can delete.

The one answer that moved against the recommendation was **Q6**: build the
webhook as well, rather than polling alone. That is a larger claim than it
looks — an unverified endpoint that can mark an order `COMPLETED` mints free
vouchers — so it is accepted on the condition the client supplies the signing
secret and signature scheme first, with polling kept as the safety net either
way.

Round 10 also moved the frontier rather than closing it: **what arrived from
A1Topup was a credential, not a contract.** Round 11 asks for the operator and
circle lists, a status endpoint and the error vocabulary, and asks for that
token to be rotated — it has been through a chat window.

## Round 11 — INT-6 close-out, phase-2 follow-ups, and M6 notifications (2026-12-06)

Four rounds answered in one pass, every one on the recommendation. Four older
rounds (`int3b-1`, `int4-1`, `int5-1`, `int-merchant-dashboard-2026-12-03`)
were **closed rather than answered**: their slices shipped while the questions
sat open, and the decisions are recorded in each slice's plan close-out.
Inventing picks for them would have put answers nobody gave into the record.

### INT-6 close-out (`int6-closeout-2026-12-05`)

| Question | Chosen answer | Comment |
|---|---|---|
| Q1 The route gate asked for a role the engine never issues | **Keep the gate mirroring `StaffGuard` in `web/src/lib/auth.ts`** | — |
| Q2 A refused user's destination | **Their own dashboard, not the landing page** | — |
| Q3 Admin settings screen | **Stays mock; prune the unused adapter calls in INT-7** | — |
| Q4 Admin balance correction | **Demo-flagged until an admin-correction route exists** | — |

### Phase 2 follow-ups (`giftcard-recharge-r2`, `phase2-probe`)

| Question | Chosen answer | Comment |
|---|---|---|
| Capability grants | **`GIFT_CARD` to CUSTOMER and MERCHANT; `UTILITY` in the enum, granted to nobody** | — |
| A1Topup contract | **Gift cards first; recharge as the second adapter** | "I have provided the docs — do not ask in chat again what you need." |
| Rotate the A1Topup token | **Rotate now, secret manager, confirm the IP whitelist** | "I have provided the docs." |
| A real Player UID | **Ask the client for one they control** | "Tell me what to ask, in chat, with everything else." |
| Provider label and denomination | **Render our own from `face_value` + `customer_price`** | — |
| The public catalog | **Report it; ask them to require the secret on catalog and prices** | "Okay." |
| Recharge sequencing | **Second adapter, built against the A1Topup sandbox** | — |
| Rotate both secrets | **Before Rooter goes `DRY_RUN=false`** | — |
| Next phase-1 item | **The sweep hazard** | — |

**The A1Topup "ask" is void and the question was already stale when answered.**
Round 2 Q2 was written before the published documentation was read. It is
complete: live and sandbox base URLs, six endpoints, token auth with an IP
whitelist on live only, operator and circle tables, the
`Success | Failure | Pending` vocabulary, five named errors and a callback
format. Nothing further is needed from the client for recharge. What remains
outstanding is Rooter's — a Player UID — and that is a different provider.

### M6 notifications (`notifications-r1-2026-12-06`)

| Question | Chosen answer | Comment |
|---|---|---|
| Where the row is written | **Transactional outbox — commits with the journal** | — |
| What delivers it | **A `JobsService` target over a Postgres outbox, `FOR UPDATE SKIP LOCKED`** | — |
| How the browser finds out | **Poll, like every other live screen already does** | "How do Binance and other big players handle this?" |

## How the answers shaped the work

Nothing was contested, so the shaping is in what the three groups have in
common: **each answer refused to add a second source of truth.**

The admin round kept every mock control mock rather than wiring a screen to a
model that does not fit it — a balance correction that uses a JavaScript
number and writes no journal cannot be made live by connecting it to
something, so it stays visibly demo until a real admin-correction route
exists.

The phase-2 round moved the same way. One margin, owned by the provider; no
catalog tables, because stock is the field most likely to be wrong in a copy;
and the adapter builds its own display strings rather than passing through
the provider's, now that those strings are known to carry our cost.

The notification round is the clearest case. The row commits inside the money
transaction, so there is exactly one place that decides a notification
happened, and every channel is a copy of it. The push carries no content; the
client refetches the authorised read. That is why polling was acceptable as
the first transport — under this design the transport cannot be a source of
truth, so choosing the cheapest one costs nothing and can be upgraded in one
file.

The sweep hazard, chosen as the next phase-1 item, was fixed the same day
(`b431955`): the sweep now refuses to move what the watcher has not credited,
and the watcher refuses to open at the finalized head on a database already
holding funds.

## Round 12 — Where the sign-in OTP lives (`otp-storage-2026-12-06`)

Asked after a request to move the OTP challenge into Redis "for fast
retrievals". All four answered on the recommendation.

| Question | Chosen answer | Comment |
|---|---|---|
| Q1 Redis or Postgres | **Keep it in Postgres** | — |
| Q2 The missing index | **A partial index on the open challenges** | — |
| Q3 Unbounded growth | **A `JobsService` purge past a 30-day window** | — |
| Q4 `OTP_STATIC_DEV` | **Refuse to start in production** | — |

## How the answers shaped the work

The premise was measured rather than argued. In `consume()` the challenge
lookup takes **0.077 ms** and the `bcrypt.compare` beside it takes **61.8 ms**
— the retrieval is a thousandth of the operation, and the other 99.9% is slow
on purpose, because that slowness is what makes a leaked hash useless. Redis
would have made the thousandth faster while putting a second datastore on the
sign-in path: if it were down, nobody could sign in, including an admin
resolving a dispute. It would also have discarded the `otp_challenge` row,
which is the only record of who requested codes and how many attempts failed —
a brute-force signal, and evidence in any account-access dispute.

What the measurement *did* find is that the table had **no index at all**
beyond its primary key. That was the real performance defect, and it is the
thing Redis was being asked to provide. The index is partial on
`consumed_at IS NULL`: against 50,000 spent rows and one open one, the planner
moves from a sequential scan to `otp_challenge_open_idx`, and the index is
**16 kB against a 5,720 kB table**, because it holds only the work in flight.

The one genuine advantage Redis had — TTL, so expired entries disappear —
became Q3. Nothing deleted from this table, and it grows by a row per sign-in.

Two things were fixed alongside, both on the same path and both independent of
where the row lives: the code now comes from `crypto.randomInt` rather than
`Math.random`, whose state is recoverable from outputs anyone can collect for
free; and `OTP_STATIC_DEV`, which fixes every sign-in code to one value, now
refuses to boot under `NODE_ENV=production` instead of warning into a log
nobody reads.

The shape of the answer is the same one that settled the notification queue a
round earlier: **do not add a datastore to a money path to solve a problem
that was not measured.**

## Round 13 — Wiring the arbitration desk (`int7-dispute-resolution-2026-12-06`)

Asked while wiring `POST admin/disputes/:id/resolve` into the admin screen,
the last unwired money control in the operator console. All four answered on
the recommendation.

| Question | Chosen answer | Comment |
|---|---|---|
| Q1 The buttons name the wrong party on a SELL | **Derive the named party from the order side** | — |
| Q2 SPLIT and REFUND_WITH_PENALTY have no control | **Ship the two that exist; ask for a split/penalty screen as its own slice** | — |
| Q3 SUPPORT would see a button that only 403s | **Hide the ruling controls; say resolution is SUPER_ADMIN only** | — |
| Q4 The card headings call the customer the buyer | **Leave them for a copy pass** | — |

## How the answers shaped the work

The question that mattered was Q1, and it was a reading defect rather than a
styling one. The screen's controls read "Force Release … to Buyer" and
"Refund Escrow to Merchant", which is what a BUY looks like. The engine's
`RELEASE` runs the settlement that would have happened, so it pays the
**counterparty** — the merchant on a SELL — and `REFUND` returns the escrow to
whoever escrowed it. On a SELL both labels therefore named the opposite party,
on the one screen in the product where a person decides who gets the money.
The dispute row already carries `side`, so the party is now derived and the
layout is untouched.

Q2 and Q4 drew the same line in two places: fix what can cause a wrong
payment, raise what cannot. A split needs an amount, its validation and a
preview of what each party receives — a screen, not a button — so it is asked
for rather than invented inside a wiring slice. The read-only card headings
are wrong in the same way the buttons were, but no money hangs off them, and
the wording is the client's to settle across several admin screens at once.

Q3 mirrors the server instead of guessing at it: SUPPORT reads the queue and
sees a line telling them to escalate, which is the answer a support agent
needs, rather than a button that collects a 403 and reads as a broken system.

**Found while building.** The screen's own test file had
`beforeEach(() => mockApi.mockReset())`. `mockReset()` returns the mock, and
vitest treats a value returned from `beforeEach` as a cleanup hook — so the
mocked `api()` was being called with no arguments after every test. It was
invisible while the mock resolved and failed two tests the moment it rejected.

## Round 14 — The fulfilment engine comes in-house (`rooter-selfhost-r1-2026-12-13`)

Asked when the Rooter engine stopped being a third party's deployment and
became ours, sitting beside FundFusion on disk. Six of seven answered on the
recommendation; Q3 went the other way.

| Question | Chosen answer | Comment |
|---|---|---|
| Q1 Where the engine lives, and what deploys it | **Vendor it into the monorepo as a second service** | — |
| Q2 Two margins now exist and they compound | **Rooter owns the margin; `giftcard.markupBps` goes to zero** | — |
| Q3 The engine can push a signed webhook carrying the code | **The webhook is the primary path; polling is the slow safety net** | *"webhook primary, polling kept as the slow safety net"* — **against the recommendation** |
| Q4 How much admin surface lands in our panel | **The operable minimum plus the operational half, stopping at the credential line** | — |
| Q5 Pasting a Rooter login into our panel | **It goes in our panel, SUPER_ADMIN, typed reason, forwarded and forgotten** | — |
| Q6 Whether the engine shares our PostgreSQL | **It keeps its own store on its own volume; only HTTP crosses** | *"Go with the plan which is better with this system based on performance and CPU load."* |
| Q7 Where this work sits against the build order | **A slice of its own, before slice 2** | — |

## How the answers shaped the work

Q1 and Q7 together set the shape: one repository, one CI pipeline proving both
halves against each other, and this work landing *before* game top-ups rather
than folded into them. That ordering earned itself immediately — the adapter
was posting a create-order body the engine answers **422** to, which slice 2's
whole verification story (one real UID order reaching `COMPLETED`) would have
been blocked on.

Q3 is the one decision taken against the recommendation, and it is the one
that cost the most care. The recommendation was to let the webhook do nothing
but trigger an immediate poll, so that exactly one code path could ever write
a voucher code and a terminal state. Choosing the webhook as the primary path
means two paths that must both be perfect about replay, ordering and
idempotency. What makes it hold: the signature is verified in a guard over the
request's **raw bytes**, the timestamp is refused outside 300 seconds in either
direction, and both paths converge on one function that will not re-settle a
terminal order. A callback for an order we hold no row for answers 200 and does
nothing, and the poll sweep stays on because the one failure it covers — a
signing secret that does not match — is silent on both sides.

Q2 and Q5 are both about keeping a number or a secret on the right side of a
wire that is now internal. The margin moved wholly to the engine because its
per-product override is a control our settings table does not have, and
proxying the write through our API gets the audit row anyway. Q5 settled that
cookie import *will* reach the panel but, with Q4, not in this slice: the split
at the credential line let the read-mostly operational half ship now and left
the one control that can spend real money on `shop.rooter.gg` for its own
design pass.

Q6 was answered on performance grounds and lands where the port already drew
the boundary. It also keeps a process whose job is to drive a headless browser
against a third-party website out of the ledger's blast radius.

## Round `store-slice2-topups-r1-2026-12-13` — game top-ups

| Question | Chosen answer | My comment |
|---|---|---|
| Q1 An uncertain top-up: refund it, or hold it for a human | **Hold it. `STRICT_TOPUP_MANUAL_REVIEW` on, money stays LOCKED, an admin resolves it from the held queue** | — |
| Q2 Whether the player ID is stored, and encrypted | **A plain `gaming_uid` column on `gift_card_order`, readable by support and on the held queue** | — |
| Q3 Remembering the last player ID per game | **Derived on the server from the customer's own completed top-up orders** | — |
| Q4 Shipping before a real ID has verified a top-up | **Build it all, keep the two products behind a setting until one real top-up verifies, then flip it** | — |

## Round `store-slice2-topups-r2-2026-12-13` — the supplied player ID

| Question | Chosen answer | My comment |
|---|---|---|
| Q1 Which game the ID belongs to | **Free Fire — a Player UID, so the verification order buys diamonds** | ID supplied in chat; kept out of the repository per `DEPENDENCIES.md` §5.4.2 |
| Q2 Spending real money on one verification order | **Yes, alongside a real voucher purchase in the same sitting** | Closes the client's "one voucher and one top-up" gate in one go |

## How the answers shaped the work

Q1 is the decision that separates a top-up from a voucher. A refused voucher
refunds safely because nothing was delivered; diamonds credited to a game
account cannot be pulled back, so an uncertain top-up must never auto-refund.
The engine already had the switch for this, so the cost is one environment
variable plus tests proving a top-up **holds** where a voucher **refunds** —
and the held queue and its resolve action, built in the previous slice, are
what an operator uses to settle it either way.

Q2 and Q3 compound into one piece of work rather than two. Storing the player
ID on the order is what lets support answer "where did my diamonds go", lets an
admin resolving a held top-up see which account to check, and — because the
most recent ID per product can be read straight off the customer's own order
history — removes the need for any saved-IDs table or screen. A dedicated
table stays possible later, and nothing has asked for two accounts per game
yet.

Q4 keeps the slice shippable while dependency 5.4.2 is open. Everything gets
built and reviewed now; the two products stay hidden behind a single setting an
operator can see, which turns a blocked dependency into one visible step.

Round 2 narrowed the verification target to **Free Fire diamonds** (cheapest
pack ₹80, `free-fire-diamonds`), to be bought in the same sitting as a real
voucher once release gate 5.4.4 clears — the Rooter shop account sessions must
be re-established from a fresh login first, because a dry run cannot verify a
player ID at all: `DRY_RUN=true` returns `COMPLETED` one step before the Pay
click and never contacts the game account.

## Round `store-slice2-topups-r3-2026-12-13` — what ships with the UI frozen

| Question | Chosen answer | My comment |
|---|---|---|
| Q1 Nothing in the confirmed UI can collect a player ID on the engine path | **API plus the smallest UI addition: a labelled ID field driven by the product's own `uid_label`, and the confirm-twice step, on the existing gift-card screen with nothing else touched** | — |
| Q2 Whether top-up products appear before a screen can buy them | **Keep filtering them out while the setting is off; the setting turns visibility and buying on together** | — |

## How the answers shaped the work

"UI is king" was tested immediately: the only screen that asks for a player ID
today is the **utilities mock** (`BillPaymentModal.tsx`), which the scope line
forbids giving any backend. The engine-backed screen knows about
`requiresUid` and `uidLabel` in its own types and ignores both. So the slice
could have been API-complete and customer-incomplete. Q1 settled that the
field and the confirm step are the missing half of a screen that already
belongs to this feature, not a redesign: they go in, driven by the catalogue's
own label, and nothing else on that screen is touched or restyled.

Q2 keeps one switch rather than two. While `giftcard.topupsEnabled` is off the
products stay filtered out of the catalogue entirely, so it is impossible for a
customer to meet a tile no screen can complete; a developer turns the setting
on locally to see the real products.

## Round `store-slice2-topups-r4-2026-12-13` — correcting round 1 Q1

| Question | Chosen answer | My comment |
|---|---|---|
| Q1 Hold every top-up, or only the ambiguous ones | **Leave `STRICT_TOPUP_MANUAL_REVIEW` off. Ambiguity already holds; a verified top-up completes by itself** | Supersedes round 1 Q1 — **Changed** |

**Round 1 Q1 is Changed, not deleted.** It was answered "turn the switch on" on
my own wrong description of what the switch does. Reading
`rooter_client.py` end to end: with it **off**, an explicit payment failure is
`FAILED / PAYMENT_FAILED` (we refund), an invalid player ID is
`FAILED / INVALID_UID` caught at line 1432 **before** the Pay click (we refund,
and nothing was spent at the provider), a positively verified top-up is
`COMPLETED` with `code: None` and `delivery_type: DIRECT_TOPUP`, and anything
ambiguous falls through unconditionally to `MANUAL_REVIEW` — "Payment clicked
but final voucher/top-up confirmation was ambiguous. Auto-retry disabled."
With it **on**, line 1940 skips the verified path, so *every* top-up waits for
an admin.

So the "delivered and also refunded" loss that round 1 Q1 set out to prevent is
already impossible with the switch off, and turning it on would have put an
operator in front of every routine order — the kind of queue people learn to
click through. The hold stays where the uncertainty is. Nothing else from
rounds 1 to 3 is affected.

## Round `giftcard-tier3-merchants-r1-2026-12-15` — tier 3, the merchant fallback

| Question | Chosen answer | My comment |
|---|---|---|
| Q1 Why now, and what does good look like | **Never lose a sale: a customer who wants to buy should not meet an out-of-stock wall** | "if rooter does not finds it will broadcast the orders to the merchant, if any merchant picks under 3-4 min (admin configured) the meerchant need to get the user same gift card cand and provide the code/pin under 5 min it wasn't able to provide it the order will be cancelled and user money will be refunded." |
| Q2 All merchants race, or one desk handed it | **Broadcast to every eligible merchant, first to accept wins — reuse the P2P race** | — |
| Q3 What the merchant gets paid | **A platform setting: price less a tier-3 commission in bps, the rest our REVENUE** | "will discuss the free and comission in later part you just focus on operation Free & commission is important thing and tricky so will do it later after all the workflow" |
| Q4 Must a merchant bond to accept | **Bond the payout on accept, like P2P. A miss refunds the customer in full and releases the bond untouched** | — |
| Q5 Does the customer agree to wait | **Ask first: Buy anyway or Cancel. Money locks only if they say yes** | — |
| Q6 Where the merchant screens go | **Gift card orders as a second kind of row on the existing merchant feed; paste the code on the order detail screen the desk already uses** | — |

## How the answers shaped the work

**Decision rule 12 is Changed.** `2026-12-10-own-inventory-enters-the-store.md`
says "Two tiers, not three. Forwarding to an OTC merchant desk stays a demo,"
and the design doc of the same date lists tier 3 as a non-goal because "nobody
asked for it." Somebody has now asked. The rule is superseded, not deleted:
tier 3 exists, and the reason it was deferred — that it turns an instant
purchase into a wait on a stranger — is answered by Q5 rather than ignored.
The customer is asked before any money moves.

**Q1's comment is the specification of the clocks.** Two of them, not one:
an **accept** window of 3–4 minutes (admin configured) for any desk to take
the order, and then a **delivery** window of 5 minutes for the desk that took
it to produce the code and PIN. Either clock running out ends the same way —
order cancelled, customer refunded in full. This is tighter than P2P's own
windows and deliberately so: the customer is sitting on a screen waiting.

**Q3 is deferred by instruction, so the operation is built with the split in
place and the number set to zero.** The journal shape and the setting both
go in now; `giftcard.tier3CommissionBps` defaults to `0`, which means the
merchant receives exactly what the customer paid and the platform books no
revenue on tier 3 until the fee is decided. That is my call, not a decision
taken for the client: it keeps the ledger honest today and makes the fee a
one-number change later rather than a re-plumb of the settlement journal.

**Q2 plus Q4 mean this is the P2P race, reused rather than rebuilt.**
`assignment.service.ts` already serialises racing merchants under
`FOR UPDATE`, refuses self-dealing, bonds the winner and is proven by
`concurrency.spec.ts`. Q4 keeps the bond and drops the penalty — the bond caps
how many orders one desk can sit on, and a miss releases it untouched.

## Round `giftcard-tier3-merchants-r2-2026-12-15` — the holes round 1 left open

| Question | Chosen answer | My comment |
|---|---|---|
| Q1 A dead code, after the bond is released | **Hold the bond for a complaint window after delivery (admin-set, 24h to start); a complaint inside it opens a dispute against the bond, silence releases it** | — |
| Q2 Can the customer change their mind while waiting | **Never. Once they tapped Buy anyway, the two clocks are the only way out** | Against my recommendation — **their call** |
| Q3 Which merchants see these orders | **An admin grants it per desk; only those desks see gift card rows in the feed** | — |
| Q4 Top-ups too, or vouchers only | **Vouchers only. A top-up Rooter cannot complete is refused exactly as today** | — |
| Q5 Out-of-stock only, or brands we do not carry | **Out-of-stock only. The product exists and is priced; nobody has stock right now** | — |
| Q6 What the desk sees of the customer | **Nothing identifying: brand, denomination, payout, clock** | "for voucher they give code pin and exipy date if available" |

## How the answers shaped the work

**Q1 adds a third clock.** Accept (3–4 min) and deliver (5 min) were round 1's;
this adds a **complaint window** measured from delivery, admin-set, 24 hours to
start. The merchant's bond stays in `BONDED` for its duration. A complaint
inside the window opens a dispute against that bond through the existing
disputes module; silence releases it. So the bond is not released by the
delivery journal — it is released by a sweep, the same way P2P's clocks are
walked today.

**Q2 was answered against my recommendation, and the consequence is on the
screen.** The customer cannot cancel once they have agreed to wait. That is the
simplest rule and it protects the desk that has already gone out and bought the
card. It also means a customer whose desk goes silent has no way out but to
watch a clock — so the waiting screen must show the clock honestly, name the
refund, and the windows must stay short. Nothing here is a code change; it is a
constraint on the screen the design doc must carry.

**Q6's comment settles the fulfil form.** The desk supplies **code, PIN, and
expiry date if the voucher has one**. The expiry is not decoration: `vault_card`
already has an `expiresAt` column, the claim's floor already reads it, and a
merchant-sourced card that carries its expiry can be checked against the same
floor rather than being handed over with an unknown shelf life.

**Q3, Q4 and Q5 are all scope lines, and all three narrow the build.** One new
capability grant per desk; vouchers only, so `requiresUid` routes past tier 3
exactly as it routes past the vault; and tier 3 is reachable only where a price
already exists, which is what lets the customer's agreed price stand unchanged
through the whole wait.

## Round `store-slice3-close-2026-12-15` — closing the slice

| Question | Chosen answer | My comment |
|---|---|---|
| Q1 Admin vault screens: build or hand over | **Leave it. The UI partner builds them from a contract document** | One rule for all UI, as originally instructed |
| Q2 The 51 pre-existing web test failures | **Fix them as part of slice 3, before this branch merges** | Against my recommendation to triage first — **their call** |

## How the answers shaped the work

**Q1 keeps the rule consistent.** Every screen in this slice is handed over as
a written contract rather than built: `docs/API-TIER3-MERCHANT-SOURCING.md`
for the merchant and customer tier 3 screens, and `docs/API-ADMIN-VAULT.md`
for the admin vault tab. The one screen that *was* touched is the customer
gift card page, and only because the `optionId` change broke it — that was a
repair, not new UI.

**Q2 goes further than I recommended, and that is the client's call.** I
suggested triaging first because I do not know how many of the 51 are stale
fixtures versus real regressions. They want them fixed inside this slice. The
work is therefore: find out what each one is, fix it, and report anything that
turns out to be a real defect rather than a stale test — a red suite cannot
tell anybody when something actually breaks, which is the argument for doing
it now rather than later.
