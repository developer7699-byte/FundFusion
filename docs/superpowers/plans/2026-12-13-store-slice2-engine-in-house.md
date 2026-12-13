# The fulfilment engine comes in-house Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Rooter fulfilment engine runs as a second service in this repository, our adapter speaks its real schema, a customer's order settles from a signature-verified webhook, and an admin operates the engine from our own panel.

**Architecture:** The engine is vendored at `engine/` and reached over HTTP through the `FulfilmentProvider` port that already exists — no rewrite, no shared database. Settlement gains a second entry point: a signed callback hands `StoreSettlementService` the provider's view instead of polling for it, and both paths converge on one function that refuses to re-settle a terminal order. A new admin proxy on our API forwards the engine's operational endpoints with our `SUPER_ADMIN` guard and an audit row per mutation; the admin secret never leaves the server.

**Tech Stack:** NestJS 11, Drizzle ORM, PostgreSQL, `decimal.js` via `src/money/money.ts`, jest + supertest, React 19, TanStack Query v5, Vitest + Testing Library. The engine is Python 3.12, FastAPI, SQLAlchemy, Playwright — vendored as-is and not modified by this plan.

**Spec:** [`../specs/2026-12-13-rooter-self-hosted-integration-design.md`](../specs/2026-12-13-rooter-self-hosted-integration-design.md)

## Global Constraints

- **The ledger is the only truth** (PRD §5.1). No code writes a balance column. Every correction is a compensating journal.
- **A JavaScript `number` never holds money.** USDT is `NUMERIC(38,18)`, INR is `NUMERIC(20,2)`, both cross the boundary as strings, computed with `Decimal` from `src/money/money.ts`.
- **Never mock PostgreSQL** in a ledger or settlement test. Use `makeTestDb()` from `src/ledger/test-db.ts`.
- **A provider object is never spread into one of ours.** Every field lands by explicit assignment, so a cost field cannot survive onto a browser-facing type.
- **Cost never reaches a customer.** `provider_cost_inr` and the engine's `rooter_payable_price`, `margin_percent` and `net_profit` may reach an admin and must not reach `publicGiftCardOrder`.
- **Log an error's name, never its message.** A Drizzle error's message embeds its bound parameters, `provider_cost_inr` among them.
- **Commits are one line, conventional-commit shaped, with no `Co-Authored-By` trailer** (CLAUDE.md).
- `DRY_RUN=true` stays set on the engine for the whole of this slice.
- The engine's own Python source is vendored unmodified. If a task appears to need an engine code change, stop and raise it.

## Review Focus

Five conditions the spec implies that no task's happy path exercises. Each one's test is assigned to the task that owns the code.

1. **A callback for an `external_order_id` we have no row for.** Answers 200 and does nothing. A 404 or a throw makes the engine retry four times and alert. — Task 7
2. **A callback whose timestamp is 301 seconds old.** Rejected 401. The replay window's far side must be tested, not just its middle. — Task 6
3. **A callback whose body was re-serialized in transit** (a byte-identical JSON object with different whitespace). Signature fails, nothing settles. This is what proves the guard reads the raw body and not Nest's parsed copy. — Task 6
4. **An engine status our union has never seen** (a future engine version adds one). The poll logs and leaves the order alone; it does not crash the sweep for every other order behind it. — Task 4
5. **A `400` from create that will never succeed** — a drifted price or an unknown keyword. The order fails and the customer is refunded, rather than retrying every fifteen seconds forever with the money held. — Task 5

---

## File Structure

**The engine (vendored, unmodified):**
- Create: `engine/**` — the Python service, excluding `.venv/`, `.pytest_cache/`, `__pycache__/`, `data/`, `.env`, `.github/`
- Create: `docs/vendor/rooter/API_CURL_COOKBOOK.md` and the two handover PDFs
- Modify: `.gitignore`, `docker-compose.yml`, `.github/workflows/ci.yml`

**The port and adapters:**
- Modify: `api/src/store/fulfilment.port.ts` — `CreateOrderRequest`, `PackForOrder`
- Modify: `api/src/store/rooter.adapter.ts` — create envelope, required fields, status mapping, rejection-vs-fault
- Modify: `api/src/store/mock-fulfilment.adapter.ts` — the same new fields
- Modify: `api/src/db/schema/store.ts` + a generated migration — `product_keyword`
- Modify: `api/src/store/purchase.service.ts` — write the keyword
- Modify: `api/src/store/settlement.service.ts` — `submit` sends the new fields; `settleFrom`; rejection handling

**The callback surface:**
- Create: `api/src/internal/webhook-signature.guard.ts`, `api/src/internal/internal.controller.ts`, `api/src/internal/internal.module.ts`
- Modify: `api/src/main.ts` — `rawBody`
- Modify: `api/src/app.module.ts`, `api/src/jobs/jobs.module.ts`

**The admin proxy:**
- Create: `api/src/store/engine-admin.client.ts`
- Modify: `api/src/store/store.controller.ts`, `api/src/store/store.dto.ts`, `api/src/store/store.module.ts`

**The screens:**
- Modify: `web/src/features/admin/admin-adapter.ts`, `web/src/features/admin/AdminGiftCardsPage.tsx`

## Out of scope

- The accounts list and the cookie import box. Q4 scoped this slice to controls that touch no account credential; Q5 settled how they will be built when they are. Until then an account is logged in by whoever can reach the engine.
- Game top-up UID entry (next slice) and the vault (slice 3).
- Repairing the 16 pre-existing web test failures in `auth-pages.test.tsx`, `quote-v1.test.tsx` and `merchant-wallet.test.tsx`. **Baseline: 254 pass / 16 fail across those 3 files.** Every web task's bar is that baseline plus its own new tests, and no new failures.
- The out-of-PRD admin copy fixes tracked separately for the UI partner.

---

## Part A — the engine in the repository

### Task 1: Vendor the engine, with CI and compose

**Files:**
- Create: `engine/**` (copied from `/Users/amaan7733/Dev/on-going/Rooter-app/rooter-giftcard-bot-2-fulfillment`)
- Create: `docs/vendor/rooter/API_CURL_COOKBOOK.md`, `docs/vendor/rooter/*.pdf`
- Modify: `.gitignore`, `docker-compose.yml`, `.github/workflows/ci.yml`, `README.md`

**Interfaces:**
- Consumes: nothing.
- Produces: a running engine at `http://localhost:8001` whose `/api/v1/health` answers, and `engine/` as a pytest target.

- [ ] **Step 1: Copy the source, excluding what must not be committed**

Copy the tree, then delete from the copy: `.venv/`, `.pytest_cache/`, every `__pycache__/`, `data/`, `.env`, `.github/`. Move the cookbook and the two PDFs to `docs/vendor/rooter/`.

Verify before staging anything: `grep -rl "web_live_\|BEGIN PRIVATE KEY" engine/ | head` must print nothing, and `ls engine/.env engine/data 2>&1` must say no such file. A committed `.env` here leaks a live provider secret and Rooter account material.

- [ ] **Step 2: Add the ignores**

`.gitignore` gains `engine/.venv/`, `engine/data/`, `engine/.env`, `engine/**/__pycache__/`, `engine/.pytest_cache/`.

- [ ] **Step 3: Run the engine's own suite locally**

Run: `cd engine && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/python -m pytest tests/ -q`
Expected: PASS. Record the count in the commit body if it is not obvious. If it needs Chromium, note which tests and skip them in CI rather than installing the browser.

- [ ] **Step 4: Add the CI job**

`.github/workflows/ci.yml` gains a second job `engine`, parallel to `check`, with no services: `actions/setup-python@v5` pinned to `3.12`, `pip install -r engine/requirements.txt`, then `python -m pytest engine/tests -q`. Do **not** run `playwright install` — it adds minutes to every push and the suite stubs the browser.

- [ ] **Step 5: Add the compose service**

`docker-compose.yml` gains `engine`, built from `./engine`, published `8001:8000`, with a named volume `fundfusion_engine:/app/data` and `env_file: engine/.env`. No `depends_on`. Keep the file's existing comment convention explaining the shifted port.

- [ ] **Step 6: Prove it runs**

Run: `docker compose up -d --build engine && sleep 20 && curl -s localhost:8001/api/v1/health`
Expected: JSON with `"status":"ok"` and `"mode":"DRY_RUN"`.

- [ ] **Step 7: Commit**

```bash
git add engine .gitignore docker-compose.yml .github/workflows/ci.yml docs/vendor README.md
git commit -m "feat(engine): vendor the rooter fulfilment engine"
```

---

## Part B — the adapter speaks the real schema

### Task 2: The port, the keyword column, and the mock

**Files:**
- Modify: `api/src/store/fulfilment.port.ts:60-65`
- Modify: `api/src/db/schema/store.ts` (after `productName`)
- Create: `api/drizzle/<generated>.sql`
- Modify: `api/src/store/purchase.service.ts`, `api/src/store/mock-fulfilment.adapter.ts`
- Test: `api/src/store/purchase.service.spec.ts`, `api/src/store/mock-fulfilment.adapter.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  interface CreateOrderRequest {
    packId: number;
    productKeyword: string;
    amountInr: string;      // the provider's payable price — our cost
    externalOrderId: string;
    idempotencyKey: string;
    gamingUid?: string;
    callbackUrl?: string;
  }
  interface PackForOrder extends Pack {
    productId: number;
    productName: string;
    keyword: string;        // new
    costInr: string;
    requiresUid: boolean;
  }
  ```
  and `schema.giftCardOrder.productKeyword` (`text('product_keyword').notNull()`).

- [ ] **Step 1: Write the failing tests**

In `purchase.service.spec.ts`: `it('freezes the product keyword onto the order')` — buy a pack, assert the row's `productKeyword` equals the keyword the mock catalogue reports for that product.

In `mock-fulfilment.adapter.spec.ts`: `it('reports a keyword on a pack for order')` — assert `(await adapter.packForOrder(id))!.keyword` is the product's keyword.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx jest src/store/purchase.service.spec.ts src/store/mock-fulfilment.adapter.spec.ts -t keyword`
Expected: FAIL — property does not exist.

- [ ] **Step 3: Add the fields and generate the migration**

Add `productKeyword` to the schema beside `productName`, add the two port fields, return `keyword` from both adapters' `packForOrder`, and write the keyword in `PurchaseService.buy` from the priced pack.

`notNull()` with no default on a table that may already hold rows: generate with `npm run db:generate` and read the SQL before applying. If it would fail on existing rows, add it nullable, backfill from `product_name`'s pack, then set `NOT NULL` — in that one file, as three statements.

- [ ] **Step 4: Apply and run**

Run: `npm run db:migrate && npm run db:migrate:test && npx jest src/store`
Expected: PASS, including the two new tests.

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(store): freeze the product keyword onto an order"
```

### Task 3: The Rooter adapter against the real schema

**Files:**
- Modify: `api/src/store/rooter.adapter.ts:80-86, 265-300`
- Test: `api/src/store/rooter.adapter.spec.ts`

**Interfaces:**
- Consumes: Task 2's `CreateOrderRequest`, `PackForOrder`.
- Produces: `RooterAdapter` mapping the engine's real create envelope; a `ProviderRejection` error class exported from this file, carrying `status: number` and `errorCode: string | null`, thrown on a `4xx` other than `429`.

- [ ] **Step 1: Write the failing tests**

Against a stubbed `fetch`, as the existing spec does. Bodies copied from the engine's own serializer (`monitor_bot/core/order_engine.py:855-888`) and route (`api_server.py:155-191`):

- `it('sends the keyword, the cost and the pack id on create')` — assert the posted JSON has `product_keyword`, `amount: "735.00"`, `pack_id`, `external_order_id`, `payment_verified: true`, and the `Idempotency-Key` header.
- `it('sends callback_url only when one is given')` — absent from the body when `callbackUrl` is undefined.
- `it('reads the order out of the create envelope')` — given `{"accepted":true,"duplicate":false,"order":{"order_id":"ORD_AB12","status":"PENDING","code":null,"pin":null,"error_code":null}}`, returns `providerOrderId: 'ORD_AB12'`, `state: 'PENDING'`.
- `it('maps a replayed create the same way')` — same shape with `"duplicate":true`; same result.
- `it('maps ALLOCATED to PROCESSING and QUEUED_PAUSED to PENDING')`.
- `it('throws ProviderRejection with the error code on a 400')` — body `{"detail":"..."}`, status 400; assert `status` and that it is a `ProviderRejection`.
- `it('throws an ordinary error on a 503')` — assert it is **not** a `ProviderRejection`.
- `it('throws an ordinary error on a 429')` — a rate limit is a fault, not a refusal.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx jest src/store/rooter.adapter.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Unwrap `body.order` on create. Extend `toProviderOrderState` with the two new mappings, keeping the throw for an unknown string. In `postJson`/`getJson`, classify a non-2xx: `4xx` other than `429` → `ProviderRejection` with the parsed `detail`; anything else → the existing error. Parse `error_code` off the body when present.

- [ ] **Step 4: Run and verify**

Run: `npx jest src/store && npm run lint && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Delete the stale assumption list**

`.superpowers/sdd/2026-12-10-store-slice1-provider-path/task-4-report.md`'s `RECONCILE-WITH-LIVE-API` section is now answered. Replace it with a one-line pointer to this plan and the design doc rather than leaving nine "unconfirmed" items that are confirmed. Update `api/src/store/rooter.adapter.ts`'s class doc, which still says the shapes are unverified.

- [ ] **Step 6: Commit**

```bash
git commit -m "fix(store): map the engine's real create envelope and states"
```

### Task 4: An unknown status does not break the sweep

**Files:**
- Modify: `api/src/jobs/jobs.module.ts:37-57`
- Test: `api/src/jobs/jobs.module.spec.ts` (or the existing sweep spec)

**Interfaces:**
- Consumes: `sweepStoreOrders(settlement, logger)`.
- Produces: no signature change.

Review Focus item 4 lives here. The sweep already try/catches per order, so the behaviour may well be correct as written — this task proves it rather than assuming it.

- [ ] **Step 1: Write the failing test**

`it('advances the orders behind one whose status it cannot read')` — a stub settlement whose `pending` returns three orders and whose `advance` throws for the middle one; assert the first and third were advanced and the logger saw one error.

- [ ] **Step 2: Run it**

Run: `npx jest src/jobs -t "behind one"`
Expected: PASS if the isolation already holds, FAIL if not. If it passes, say so in the commit — a test that pins existing behaviour is still worth having, because Task 6 is about to add a second caller.

- [ ] **Step 3: Commit**

```bash
git commit -m "test(jobs): one unreadable order does not stall the sweep"
```

### Task 5: A refusal refunds; a fault retries

**Files:**
- Modify: `api/src/store/settlement.service.ts:156-200` (`submit`)
- Test: `api/src/store/settlement.service.spec.ts`

**Interfaces:**
- Consumes: `ProviderRejection` from Task 3; `CreateOrderRequest` from Task 2.
- Produces: `submit` sends `productKeyword`, `amountInr`, `callbackUrl`; a `4xx` refusal routes to the existing `fail()`.

Review Focus item 5 lives here. Real PostgreSQL — this posts journals.

- [ ] **Step 1: Write the failing tests**

- `it('submits the keyword and the frozen cost from the row')` — assert the provider saw `productKeyword` and `amountInr` equal to the row's `product_keyword` and `provider_cost_inr`.
- `it('sends the configured callback url')` — set `STORE_CALLBACK_URL`, assert it is passed; unset, assert `callbackUrl` is undefined.
- `it('refunds the customer when the provider refuses the order')` — `createOrder` throws `ProviderRejection(400)`; assert the order is `FAILED`, the journal `giftcard-failed:<id>` posted, and the wallet's `AVAILABLE` balance is back to its pre-purchase figure.
- `it('leaves the order pending when the provider is merely unreachable')` — `createOrder` throws a plain error; assert still `PENDING`, no `providerOrderId`, and no journal.
- `it('records the provider error code on a refusal')`.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx jest src/store/settlement.service.spec.ts`
Expected: FAIL — the refusal case is currently left `PENDING`.

- [ ] **Step 3: Implement**

In `submit`'s catch, branch on `err instanceof ProviderRejection`: route to `fail(tx, row, …)` with the rejection's `errorCode`, otherwise keep today's behaviour of returning the row unchanged. Read the callback URL from config once, not per call.

- [ ] **Step 4: Run and verify**

Run: `npx jest src/store`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git commit -m "fix(store): refund an order the provider refuses outright"
```

---

## Part C — settled by a signed callback

### Task 6: The signature guard

**Files:**
- Create: `api/src/internal/webhook-signature.guard.ts`
- Modify: `api/src/main.ts:16`
- Test: `api/src/internal/webhook-signature.guard.spec.ts`

**Interfaces:**
- Produces: `WebhookSignatureGuard` (a Nest `CanActivate`) reading `X-Webhook-Timestamp` and `X-Webhook-Signature` off a request with `rawBody`, and `ROOTER_WEBHOOK_SECRET` from the environment.

Review Focus items 2 and 3 live here.

- [ ] **Step 1: Write the failing tests**

The scheme is fixed by `engine/monitor_bot/core/security.py:60-70`: `sha256=<hex>` of `HMAC-SHA256(secret, "{ts}." + rawBody)`.

- `it('admits a correctly signed body')`
- `it('refuses a body whose whitespace changed after signing')` — sign `{"a":1}`, present `{"a": 1}`; expect `ForbiddenException`/401. This is the raw-body proof.
- `it('refuses a timestamp 301 seconds old')` and `it('admits one 299 seconds old')`
- `it('refuses a missing signature header')`, `it('refuses a missing timestamp header')`
- `it('refuses when the secret is not configured')` — fail closed, never open.
- `it('ignores an X-Admin-Secret header entirely')` — a correct signature with no such header is admitted; a wrong signature with the right admin secret is refused.

Every refusal throws `UnauthorizedException` (401), not 403: the caller is unidentified, not forbidden.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx jest src/internal`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the guard and turn on raw bodies**

`NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true })` in `main.ts`. Compare with `crypto.timingSafeEqual` on equal-length buffers. On refusal, log the reason and nothing from the body — it carries a voucher code.

- [ ] **Step 4: Run and verify**

Run: `npx jest src/internal && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(api): verify the engine's signed webhooks"
```

### Task 7: Settling from the callback

**Files:**
- Create: `api/src/internal/internal.controller.ts`, `api/src/internal/internal.module.ts`
- Modify: `api/src/store/settlement.service.ts`, `api/src/app.module.ts`, `api/src/jobs/jobs.module.ts`
- Test: `api/src/store/settle-from-callback.spec.ts` (real PostgreSQL), `api/test/internal-callback.e2e-spec.ts`

**Interfaces:**
- Consumes: `WebhookSignatureGuard`; `StoreSettlementService`.
- Produces:
  ```ts
  // on StoreSettlementService
  settleFrom(orderId: string, observed: ProviderOrder): Promise<GiftCardOrder>
  ```
  and `POST /internal/fulfillment/order-callback`, `POST /internal/fulfillment/admin-alert`.

Review Focus item 1 lives here.

- [ ] **Step 1: Write the failing tests**

In `settle-from-callback.spec.ts`, against real PostgreSQL:

- `it('completes an order from the callback body and stores the code sealed')` — assert status `COMPLETED`, the three-leg journal posted, and `secret_ciphertext` present and not equal to the plaintext code.
- `it('ignores a second delivery of the same callback')` — call twice; assert exactly one journal exists for `giftcard-complete:<id>` and the row is unchanged by the second call.
- `it('ignores a callback that contradicts an already-terminal order')` — complete it, then deliver `FAILED`; assert still `COMPLETED` and no refund journal.
- `it('ignores a non-terminal callback')` — a `PROCESSING` body posts no journal and leaves the status for the sweep.
- `it('refunds from a FAILED callback')` — assert `LOCKED → AVAILABLE` and the balance restored.
- `it('holds on a MANUAL_REVIEW callback')` — assert `MANUAL_REVIEW` and no journal.

In `internal-callback.e2e-spec.ts`, over HTTP with a real signature:

- `it('answers 200 and settles')`
- `it('answers 200 for an order id we do not have')` — Review Focus 1: no 404, no throw, nothing in the log that reads as an incident.
- `it('answers 401 for a bad signature')`
- `it('absorbs four deliveries of the same callback in one second')` — the engine retries at 0s, 1s, 3s and 8s, and M7's rate limiter is enforced on every route. A throttled callback is a settlement demoted to the sweep, so `/internal` needs a limit sized for that burst plus an alert storm. Assert all four answer 2xx.
- `it('is absent from the API documentation')` — `/internal` carries no user session and belongs in no public schema.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx jest src/store/settle-from-callback.spec.ts`
Expected: FAIL — `settleFrom` is not a function.

- [ ] **Step 3: Implement `settleFrom`**

Extract the body of `advance`'s switch into a private `apply(tx, row, observed)` and have both entry points call it under the same `FOR UPDATE` read and the same `TERMINAL` short-circuit. `settleFrom` must not call the provider at all — that is the whole point of it. `advance` keeps its submit step; `settleFrom` skips it, because an order with no `providerOrderId` cannot be the subject of a callback.

The engine sends its own order id and ours (`external_order_id`); look the row up by `external_order_id`, which is our own `gift_card_order.id`.

- [ ] **Step 4: Implement the controller and module**

Map the engine's body to a `ProviderOrder` by explicit assignment, the same discipline the adapter uses — `status`, `code`, `pin`, `error_code` and nothing else. An unknown status string is logged and ignored, not thrown: this is a webhook, and a 500 makes the engine retry four times.

`POST /internal/fulfillment/admin-alert` logs the alert's `alert_type`, `severity`, `title` and `order_id` and answers 200. It writes no table — the engine is the store of record and the panel reads it through the proxy.

Register `InternalModule` in `AppModule`, and exclude `/internal` from Swagger.

- [ ] **Step 5: Lengthen the sweep**

In `jobs.module.ts`, the store sweep's batch drops from 50 to 20 and its interval lengthens — it is now a safety net, not the normal path. Leave it **enabled**: a mismatched `ROOTER_WEBHOOK_SECRET` fails silently and the sweep is what keeps that a delay rather than an incident. Keep the comment saying exactly that.

- [ ] **Step 6: Run and verify**

Run: `npx jest src/store src/internal && npm run test:e2e -- internal-callback`
Expected: PASS.

- [ ] **Step 7: Document the configuration**

`.env.example` gains `ROOTER_ADMIN_SECRET`, `ROOTER_WEBHOOK_SECRET` and `STORE_CALLBACK_URL`, each with a line on what breaks without it. `engine/.env.example` gains a note that `ALLOWED_WEBHOOK_HOSTS` must admit the API's host — `host.docker.internal` for an API running on the host against a composed engine — and that `WEBHOOK_SIGNING_SECRET` must equal our `ROOTER_WEBHOOK_SECRET`. Add both to `docs/RUNBOOK.md`.

- [ ] **Step 8: Commit**

```bash
git commit -m "feat(store): settle a gift card order from a signed callback"
```

---

## Part D — the admin proxy

### Task 8: The engine admin client

**Files:**
- Create: `api/src/store/engine-admin.client.ts`
- Modify: `api/src/store/store.module.ts`
- Test: `api/src/store/engine-admin.client.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  class EngineAdminClient {
    health(): Promise<unknown>
    resolveOrder(providerOrderId: string, body: { status: 'COMPLETED' | 'FAILED'; code?: string; pin?: string; note: string }): Promise<unknown>
    pause(reason: string): Promise<unknown>
    resume(): Promise<unknown>
    alerts(unacknowledgedOnly: boolean): Promise<unknown>
    ackAlert(alertId: number): Promise<unknown>
    sync(keyword?: string): Promise<unknown>
    stock(): Promise<unknown>
    setProductActive(keyword: string, isActive: boolean): Promise<unknown>
    margin(): Promise<unknown>
    setMargin(body: { marginPercent: number | null; productKeyword?: string }): Promise<unknown>
  }
  ```
  Constructed from `{ baseUrl, adminSecret, fetch?, timeoutMs? }`, same shape as `RooterAdapterOptions`.

- [ ] **Step 1: Write the failing tests**

- `it('sends the admin secret under x-admin-secret')` — and never `x-api-secret`.
- `it('bounds a call with a timeout')` — the pattern `rooter.adapter.spec.ts` already uses for `AbortSignal.timeout`.
- `it('gives the full sync a longer bound than every other call')` — a full 34-product sync drives Chromium for minutes; assert the no-keyword form gets the long bound and the keyword form the short one.
- `it('throws ServiceUnavailableException when the engine is unreachable')` — so a dead engine answers 503, never 500.
- `it('throws ServiceUnavailableException on a 5xx from the engine')`.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx jest src/store/engine-admin.client.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement, and wire it in the module factory**

Follow `store.module.ts`'s existing factory convention with an explicit `inject` array — the file's own comment explains why a defaulted constructor parameter is not acceptable here. Fail closed at wiring time if `ROOTER_ADMIN_SECRET` is absent while `ROOTER_BASE_URL` is set: an admin proxy with no credential is a screen full of 403s nobody can explain.

- [ ] **Step 4: Run and verify**

Run: `npx jest src/store && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(store): an admin client for the fulfilment engine"
```

### Task 9: The proxy routes

**Files:**
- Modify: `api/src/store/store.controller.ts:140-170`, `api/src/store/store.dto.ts`
- Test: `api/src/store/store.controller.spec.ts`, `api/test/admin-store-proxy.e2e-spec.ts`

**Interfaces:**
- Consumes: `EngineAdminClient`, `AdminGuard`, `@RequiresAdmin()`, `AuditService`.
- Produces: the routes in the design's section 5 table, minus the two struck-out account rows.

- [ ] **Step 1: Write the failing tests**

Controller spec, with a stubbed client:

- `it('writes an audit row before forwarding a resolve')` — assert the audit row exists even when the forward then throws. A privileged action that failed is still a privileged action that was attempted.
- `it('refuses a mutation with no reason code')` — 400; `AuditService` already refuses an entry with no reason, and the route must not get that far.
- `it('does not post our refund journal on a resolve')` — assert no journal; the engine's resolve fires a webhook, and Task 7's path is what moves our money. Posting here would double-post.
- `it('passes the keyword through to a single-product sync')`
- `it('answers 503 when the engine is down')`
- One test per remaining route asserting the engine call it makes.

e2e spec:

- `it('refuses every admin store route without a SUPER_ADMIN session')` — assert 403 for each, in a loop over the route list, so a route added later without a guard fails this test.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx jest src/store/store.controller.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the DTOs and the routes**

DTOs validate what the engine validates — `marginPercent` 0 to 50 or null, `status` one of two words, a `reason` on every mutation. Audit actions: `STORE_ORDER_RESOLVE`, `STORE_ENGINE_PAUSE`, `STORE_ENGINE_RESUME`, `STORE_ALERT_ACK`, `STORE_CATALOGUE_SYNC`, `STORE_PRODUCT_TOGGLE`, `STORE_MARGIN_SET`.

Replace the `held()` doc comment that says resolution is impossible on our side. It documents a constraint that no longer exists, and leaving it would mislead the next reader more than no comment at all.

- [ ] **Step 4: Run and verify**

Run: `npx jest src/store && npm run test:e2e -- admin-store-proxy && npm run lint && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(store): proxy the engine's admin controls behind our guard"
```

### Task 10: One margin

**Files:**
- Modify: `api/src/settings/platform-settings.ts:219-226`
- Test: `api/src/settings/platform-settings.spec.ts`

- [ ] **Step 1: Write the failing test**

`it('defaults the gift card markup to zero')` — assert the default is `0` and the description names the engine as the owner of the margin.

- [ ] **Step 2: Run it and watch it fail**

Run: `npx jest src/settings -t "gift card markup"`

- [ ] **Step 3: Change the default and the description**

Keep the key and keep the multiplication in `catalogue.service.ts`: it is tested, it is identity at zero, and removing it widens the diff for no behaviour change. The description must say the engine owns the margin and that this exists only as an override of last resort.

An environment that already stored a non-zero value keeps it — a default is not a migration. Note in the commit that a deployed environment needs the value set to 0 by hand, and put it in `docs/RUNBOOK.md`.

- [ ] **Step 4: Run and verify**

Run: `npx jest src/settings src/store`
Expected: PASS. Watch for store tests that assumed a non-zero markup.

- [ ] **Step 5: Commit**

```bash
git commit -m "fix(store): the engine owns the gift card margin"
```

---

## Part E — the screens

### Task 11: The engine's state on the admin screen

**Files:**
- Modify: `web/src/features/admin/admin-adapter.ts`, `web/src/features/admin/AdminGiftCardsPage.tsx`
- Test: `web/src/features/admin/admin-engine.test.tsx`

**Interfaces:**
- Produces: `fetchEngineHealth()`, `pauseEngine(reason)`, `resumeEngine(reason)`, and typed rows for each, following the file's existing `fetchHeldStoreOrders` convention.

- [ ] **Step 1: Write the failing tests**

- `it('shows the engine mode, healthy accounts and sync freshness')` — DRY_RUN renders as a visible mode, not a silent default.
- `it('warns that a pause holds customer money before confirming')` — assert the confirm copy mentions money held, then that resume is offered once paused.
- `it('requires a reason to pause')`
- `it('shows a dead engine as unavailable, not as zero accounts')` — a 503 must not render as a healthy engine with nothing in it.

- [ ] **Step 2: Run them and watch them fail**

Run: `cd web && npx vitest run src/features/admin/admin-engine.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement the adapter calls and the tile**

The `ROUTER` tab (`AdminGiftCardsPage.tsx:284`) is where this lands; drop its `isMock: true` and its Demo badge, and rename it to describe the engine rather than an "Automation API Gateway".

- [ ] **Step 4: Run and verify**

Run: `cd web && npx vitest run && npm run typecheck`
Expected: baseline 254 pass / 16 fail plus this task's new tests, no new failures.

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(web): the fulfilment engine's state on the admin screen"
```

### Task 12: Resolving a held order

**Files:**
- Modify: `web/src/features/admin/admin-adapter.ts`, `web/src/features/admin/AdminGiftCardsPage.tsx`
- Test: `web/src/features/admin/admin-giftcards-held.test.tsx`

**Interfaces:**
- Produces: `resolveHeldOrder(orderId, { status, code?, pin?, reason })`.

- [ ] **Step 1: Write the failing tests**

Added to the existing held-queue spec, which must keep passing:

- `it('resolves a held order as delivered with a code')`
- `it('resolves a held order as failed with a reason')`
- `it('will not submit a resolution with no reason')`
- `it('will not submit a delivered resolution with no code')` — resolving as delivered without one leaves the customer a `COMPLETED` order and nothing to show for it.
- `it('tells the admin the customer is refunded by the engine callback, not by this button')` — the screen must not imply the refund is instant; it arrives on the webhook.
- `it('surfaces a 503 as the engine being unreachable')`

- [ ] **Step 2: Run them and watch them fail**

Run: `cd web && npx vitest run src/features/admin/admin-giftcards-held.test.tsx`

- [ ] **Step 3: Implement the action on the HELD tab**

- [ ] **Step 4: Run and verify**

Run: `cd web && npx vitest run`
Expected: baseline plus the new tests.

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(web): resolve a held gift card order from the panel"
```

### Task 13: Alerts, stock, sync, products and margin

**Files:**
- Modify: `web/src/features/admin/admin-adapter.ts`, `web/src/features/admin/AdminGiftCardsPage.tsx`
- Test: `web/src/features/admin/admin-engine-ops.test.tsx`

**Interfaces:**
- Produces: `fetchEngineAlerts()`, `ackEngineAlert(id, reason)`, `fetchEngineStock()`, `syncCatalogue(keyword?, reason)`, `setProductActive(keyword, isActive, reason)`, `fetchMargin()`, `setMargin({ marginPercent, productKeyword? }, reason)`.

- [ ] **Step 1: Write the failing tests**

- `it('lists unacknowledged alerts newest first and acknowledges one')`
- `it('syncs a single product without a confirmation')`
- `it('asks for confirmation before a full sync and says it takes minutes')`
- `it('reads sync progress from the health tile, not from the sync response')`
- `it('sets a global margin and a per-product override')`
- `it('refuses a margin outside 0 to 50')` — the engine's own bound, enforced before the request.
- `it('enables a product and says that this clears an auto-pause')`
- `it('groups the stock report into in-stock and out-of-stock')`

- [ ] **Step 2: Run them and watch them fail**

Run: `cd web && npx vitest run src/features/admin/admin-engine-ops.test.tsx`

- [ ] **Step 3: Implement**

These replace the mock `INVENTORY` and `LOGS` tabs' content for now; leave the vault tab mock and badged, since it is slice 3. Fix the screen's three-tier copy while here — header, pipeline banner and tab labels — per the decision that settled two tiers.

- [ ] **Step 4: Run the whole suite both sides**

Run: `npm run lint && npm run typecheck && npm test && npm run lint:web && npm run typecheck:web && npm run bundle --workspace web`
Expected: api fully green; web at baseline plus every new test.

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(web): the engine's operational controls on the admin screen"
```

### Task 14: The record

**Files:**
- Create: `docs/decisions/2026-12-13-the-engine-comes-in-house.md`
- Modify: `docs/DEPENDENCIES.md:304-318`, `CHANGELOG.md`, `README.md`, `docs/RUNBOOK.md`

- [ ] **Step 1: Write the decision document**

Dated today, status accepted, pointing at round `rooter-selfhost-r1-2026-12-13` and the design doc. It records that rules 22 and 23 are superseded — we hold the admin secret, the held queue resolves in our panel — and that the credential boundary rule 11 drew now falls inside our own deployment.

- [ ] **Step 2: Close the dependencies**

§5.4.1 closes, and its nine wire assumptions with it. §5.4.3 closes: we own the signing secret. §5.4.4 narrows to the Rooter *account* credentials and stays a release gate. §5.4.7's keyword guesses become checkable against our own engine and stay open until checked. Do not delete the closed rows — mark them closed with the date and what closed them.

- [ ] **Step 3: Commit**

```bash
git commit -m "docs(store): record the engine coming in-house"
```

---

## Done when

A purchase from the live catalogue reaches `COMPLETED` through a signature-verified callback — proved with the sweep switched off for that one run, so the callback is demonstrably what settled it — against the engine running in compose on `DRY_RUN=true`; a replay of that callback posts no second journal; a held order resolves from the panel with an audit row; `npm run lint && npm run typecheck && npm test && npm run bundle --workspace web` is green with web at its 16-failure baseline and no new failures; and both CI jobs pass.
