# The fulfilment engine comes in-house — design

Date: 2026-12-13
Status: awaiting approval
Settled in: `questions/data.js` round `rooter-selfhost-r1-2026-12-13` — 7 decisions
Amends: [`../../decisions/2026-12-05-phase-2-store-and-recharge.md`](../../decisions/2026-12-05-phase-2-store-and-recharge.md) rules 11 and 9,
[`../../decisions/2026-12-10-own-inventory-enters-the-store.md`](../../decisions/2026-12-10-own-inventory-enters-the-store.md) rules 22 and 23

## Intent, and why now

Rooter's hosted deployment died over hosting cost: since 2026-12-10 the Railway
app has answered its own `404 Application not found` on every path. We now hold
the engine's source — a Python 3.12 / FastAPI service that drives Playwright
Chromium against `shop.rooter.gg` with imported account cookies, mirrors each
account's wallet balance, applies a margin, and exposes 29 endpoints.

It is not a third-party provider any more. It is a second service of ours. Three
things follow, and all three are improvements:

1. **We hold the admin secret**, because we generate it. The one control that
   releases a customer's held money — `POST /admin/orders/{id}/resolve` — can now
   sit in our own panel behind our capability gate, our MFA and our audit log,
   instead of being a curl command somebody runs with a credential we were right
   to refuse.
2. **We hold the webhook signing secret**, so a pushed settlement can be
   verified rather than trusted. Rule 9's objection — "an unverified public
   endpoint that can mark an order `COMPLETED` is never shipped" — is answerable
   for the first time.
3. **The nine wire-shape assumptions** recorded in slice 1 are no longer
   assumptions. Three of them are wrong, and `POST /api/v1/orders` fails today.

Slice 2 (game top-ups) cannot be verified through an adapter the engine rejects,
so this work goes first, as its own slice.

## Goals

- `RooterAdapter` works against the real engine, every wire shape checked against
  the source rather than inferred.
- A customer's order settles from a signature-verified webhook within a second or
  two, with the fifteen-second poll kept as the safety net behind it.
- The admin panel operates the engine: the held queue resolves, purchasing pauses
  and resumes, alerts are read and acknowledged, the catalogue syncs, stock reads,
  a product enables or disables, and the margin is set — global and per product.
- An account's Rooter login can be imported from the panel by a `SUPER_ADMIN`,
  with a typed reason and an audit row, without our side ever storing it.
- One repository, one CI pipeline, one compose file.
- Exactly one margin applies to a gift card.

## Non-goals

- Porting the engine to NestJS. The port boundary already exists; a rewrite of a
  browser-automation engine buys nothing it does not already give us.
- The vault (slice 3) and UID entry for game top-ups (slice 2).
- Any change to the ledger's journals, to the store's state machine, or to what
  `publicGiftCardOrder` lets out.
- The engine's Telegram bot. It stays `ENABLE_TELEGRAM_BOT=false`; the panel is
  the admin surface, as Q4 decided.
- Switching the customer catalogue read from `/api/v1/catalog` to
  `/api/v1/prices`. Both are served by the same serializer and carry the same
  fields; the adapter's mapping is already tested against the first.

## Anti-goals — this fails even if it works

- The engine reaching the ledger's database. It is the process that scrapes a
  third-party website; no grant list survives a hurried migration.
- A Rooter session token or the admin secret reaching the browser, our database,
  or a log line.
- Two settlement paths that can disagree about one order. This is the live risk
  in the chosen approach, and the design below is mostly about containing it.
- Two margins that compound.
- A callback endpoint that can move money without proving its signature.

## Constraints — verified against both sources, not inferred

Every row below was read out of the code on 2026-12-13.

| # | Fact | Where |
|---|---|---|
| C1 | `POST /api/v1/orders` **requires** `product_keyword` and `amount`, both `Field(...)`. Our `CreateOrderRequest` port carries neither, so the call returns 422 today. | `monitor_bot/api_server.py:22-37`, `api/src/store/fulfilment.port.ts:60-65` |
| C2 | The create response is `{accepted, duplicate, order:{…}}`. Our adapter maps the body as a flat order. | `api_server.py:184-188`, `rooter.adapter.ts:265-269` |
| C3 | The engine has **seven** order statuses, not five: `PENDING`, `QUEUED_PAUSED`, `ALLOCATED`, `PROCESSING`, `COMPLETED`, `FAILED`, `MANUAL_REVIEW`. Our `toProviderOrderState` **throws** on anything outside its five, so a poll that catches an order mid-flight crashes the sweep. | `grep` over `monitor_bot/`, `rooter.adapter.ts:105-113` |
| C4 | `amount` is the **Rooter payable price** (our cost), not the face value and not the customer price. The engine re-resolves pricing itself from `pack_id` and tolerates a `PRICE_TOLERANCE_INR` drift. | `API_CURL_COOKBOOK.md` §7, `order_engine.py:236-242` |
| C5 | Webhook signing: HMAC-SHA256 over `"{ts}." + rawBody`, headers `X-Webhook-Timestamp` and `X-Webhook-Signature: sha256=<hex>`, 300-second replay window, secret defaults to `WEBSITE_API_SECRET`. | `core/security.py:60-88` |
| C6 | The order webhook body is the **full order including the decrypted `code` and `pin`** (`include_secrets=True`), and it fires only on a terminal outcome — `COMPLETED`, `FAILED`, `MANUAL_REVIEW` — plus the queue-timeout `FAILED`, plus every admin resolve. Retries at 0s, 1s, 3s, 8s. | `order_engine.py:528-536, 578-619, 847-850` |
| C7 | `code` and `pin` appear **only** when `status == "COMPLETED"`. | `order_engine.py:885-888` |
| C8 | `GET /api/v1/orders/{id}` flags the order "secrets handed over"; `GET /admin/orders/{id}` does not. | `api_server.py:193-200`, cookbook §2 |
| C9 | The engine dedupes a create on `idempotency_key` **or** `external_order_id`, and answers a replay with `duplicate: true` and the original order. | `order_engine.py:219-227` |
| C10 | `callback_url` is SSRF-guarded against `ALLOWED_WEBHOOK_HOSTS`; the metadata hosts are refused outright. | `core/security.py:91-112` |
| C11 | The alert webhook posts to `ADMIN_ALERT_WEBHOOK_URL` with the same HMAC headers **and an `X-Admin-Secret` header** — the engine sends us its own admin secret. | `core/runtime.py:81-98` |
| C12 | The engine computes `customer_price` from cost plus a global margin with an optional per-product override. Our `catalogue.service.ts` then multiplies by `giftcard.markupBps` on top. | `core/catalog_sync.py:663-676`, `catalogue.service.ts:103, 149` |
| C13 | One process only, enforced in the Dockerfile: the account allocator, browser pool and asyncio queue are in-memory and must stay atomic. | `Dockerfile:19-21` |
| C14 | Our audit `action` is a free string with a mandatory reason code — new actions need no migration. | `api/src/audit/audit.service.ts:10-36` |
| C15 | `AdminGuard` + `@RequiresAdmin()` admits `SUPER_ADMIN` alone and re-reads the role from the database on every call. | `api/src/auth/v1/admin.guard.ts:20-60` |

## Approaches

### How the two apps couple

1. **Separate repository, separate deploy, HTTP between them.** Honest about
   ownership if somebody else runs the Python side; but every wire-shape change
   then breaks our adapter in a commit nobody reviews beside it.
2. **Vendored into this monorepo as a second service — chosen (Q1).** One git
   history, one CI pipeline, one compose file, still HTTP across the port
   boundary. CI proves both halves against each other and a reviewer sees the
   whole change. Costs a Python toolchain in CI and a larger build.
3. **Ported into NestJS.** Months of rewriting Playwright scraping, a five-account
   allocator and a price-sync engine, to delete an HTTP hop. Dropped.

### How an order settles

1. **Polling stays the only truth; the webhook merely triggers a poll.** One
   settlement path, and a forged request costs one extra HTTP call. My
   recommendation.
2. **Webhook primary, polling as the slow safety net — chosen (Q3).** Settlement
   reads the verified body. Fast, and it removes a fifteen-second wait between a
   customer paying and seeing their code.

**What option 2 costs, stated plainly:** two code paths can write a terminal
state and a voucher code for the same order, and both must be equally careful
about replay, ordering and idempotency. A webhook that arrives twice, arrives
late, or arrives after the poll already settled must change nothing. The design
below spends its care there: the callback and the poll converge on **one**
function that is the only thing allowed to write a terminal state, and that
function is written to be safe to call twice with stale input.

## The design

### 1. Repo layout

The engine is vendored at **`engine/`** — not `rooter/`, because the brand is the
upstream shop it drives and the directory is ours.

- Copy the source, excluding `.venv/`, `.pytest_cache/`, `__pycache__/`, `data/`
  (its SQLite file and live sessions), `.env` and its own `.github/`. The live
  `.env` holds a real `WEBSITE_API_SECRET` and account material and must never be
  committed; the vendored `.github/` would otherwise add a second workflow to this
  repository that nobody asked for.
- `engine/` keeps its own `requirements.txt`, `Dockerfile` and `pytest`. It is not
  an npm workspace.
- Its two PDFs and `API_CURL_COOKBOOK.md` move to `docs/vendor/rooter/`. The
  cookbook is the operator reference and is worth keeping current.
- `.gitignore` gains `engine/data/`, `engine/.venv/`, `engine/.env`.

**CI** gains a second job, `engine`, running in parallel with `check`: set up
Python 3.12, install requirements, run `pytest` (the existing
`tests/test_v2_fulfillment.py`). It does **not** install Chromium — the suite
stubs the browser, and `playwright install --with-deps` would add minutes to
every push. The existing `check` job is untouched.

**docker-compose** gains an `engine` service built from `engine/`, with a named
volume at `/app/data`, the published port on **8001** (8000 is a common default
on this machine, and 5433/6380 are already shifted for the same reason), and no
dependency on postgres. The API is not a compose service today — it runs on the
host — so `ALLOWED_WEBHOOK_HOSTS` must admit `host.docker.internal` for a local
callback to survive the SSRF guard, and `STORE_CALLBACK_URL` points the engine
back at the host's `:3001`.

### 2. The port and the adapter

`CreateOrderRequest` gains the two fields C1 requires:

```ts
export interface CreateOrderRequest {
  packId: number;
  productKeyword: string;   // new — the engine requires it
  amountInr: string;        // new — the Rooter payable price, our cost
  externalOrderId: string;
  idempotencyKey: string;
  gamingUid?: string;
}
```

`amountInr` is our cost, already frozen on the order as `provider_cost_inr`.
`PackForOrder` gains `keyword` (the mock adapter supplies one too), and
`gift_card_order` gains a `product_keyword` column, written at purchase from the
pack that was priced.

**Correction to an earlier draft of this document:** the provider is *not* called
from `PurchaseService`. `StoreSettlementService.submit` is the only caller of
`createOrder` — the purchase posts the journal and writes the row, and the clock
submits it, which is what makes a crash between the two recoverable. So the
callback URL and the two new create fields are read off the row inside `submit`,
and the keyword has to be a column rather than a lookup: `packForOrder` fetches
the whole catalogue, and doing that inside a transaction holding the order row
`FOR UPDATE` is exactly the call this service's own comments warn against.

`Pack` — the browser-facing type — gains nothing. Cost stays off it.

`amountInr` goes on the wire as the plain decimal string our INR money type
already produces (`"735.00"`), never a number. The engine re-resolves pricing
from `pack_id` itself and tolerates a `PRICE_TOLERANCE_INR` drift of ₹2; beyond
that it answers `400`.

**A rejection and a fault are not the same thing, and `submit` currently treats
them alike.** It catches every error, logs the name, and leaves the order
`PENDING` for the next sweep — correct for a network blip or a 503, because
failing an order the provider may simply not have seen yet would refund a
customer whose card is on its way. But a `400` is deterministic: a drifted price,
a keyword the engine does not know, a pack that has gone. Retrying it every
fifteen seconds forever holds the customer's USDT in `LOCKED` with nothing but a
log line to show for it — and that is exactly the trap rule 23 was about.

So `submit` splits them: a `4xx` other than `429` is a refusal, and the order
takes the existing `fail()` path, refunding `LOCKED → AVAILABLE` with the
provider's `error_code` recorded. A `429`, a `5xx`, a timeout or a transport
error stays `PENDING` and retries, exactly as today. This is a behaviour change
to code slice 1 shipped, and it is in this slice because self-hosting is what
makes a deterministic `400` likely: the engine validates far more at create time
than the old deployment ever got to.

The create response unwraps the C2 envelope: map `body.order`, and ignore
`accepted`/`duplicate` (C9 repeats the original order on a replay, which is
exactly what we want to map).

`ProviderOrderState` grows to cover C3. The two new engine states are both
in-flight and neither is terminal:

- `ALLOCATED` → our `PROCESSING` (an account is reserved, checkout is about to
  start)
- `QUEUED_PAUSED` → our `PENDING` (purchasing is paused; the order is queued and
  will run on resume)

Mapped rather than added to our union, so our state machine keeps five states and
the settlement switch stays exhaustive. `toProviderOrderState` keeps throwing on a
genuinely unknown string — that behaviour was right, it was the input set that was
incomplete.

Neither new state is terminal, so a customer's USDT stays `LOCKED` while an order
sits in `QUEUED_PAUSED`. An admin pause therefore holds customer money for as long
as the pause lasts, exactly as `MANUAL_REVIEW` does, and the pause control must say
so on the screen.

### 3. The callback surface

A new `InternalModule` owns `/internal/fulfillment/*`. These routes are **not**
under `/v1`, carry no user session, and are excluded from Swagger.

- `POST /internal/fulfillment/order-callback` — one order's terminal state.
- `POST /internal/fulfillment/admin-alert` — an engine alert (C11).

Both are guarded by one `WebhookSignatureGuard`, which:

- reads the **raw body** (the signature is over bytes, so the route needs
  `rawBody: true`; Nest's JSON parser would otherwise re-serialize and break the
  digest),
- recomputes `sha256(secret, "{ts}." + raw)` and compares in constant time,
- rejects a timestamp outside 300 seconds,
- ignores `X-Api-Secret` and `X-Admin-Secret` entirely. A shared secret in a
  header proves nothing a signature does not already prove, and C11 means the
  engine would otherwise be handing us its admin secret on every alert.

A failed verification answers 401 and logs the order id and the reason — never
the body, which holds a voucher code.

**Exposure:** `/internal/*` is reachable only from the compose network in
development and must be blocked at the ingress in production. The guard is the
real defence; the network rule is the belt.

**Rate limiting** applies, as it does to every route since M7, but generously
enough to absorb the engine's own 0s/1s/3s/8s retry burst plus an alert storm —
a throttled callback is a settlement delayed to the sweep.

**The alert route writes nothing.** The engine already persists each alert and
serves them from `GET /admin/alerts`, which the panel reads through the proxy, so
a table of ours would be a second copy that can disagree. The endpoint exists to
log the alert and give the panel something to react to in real time; it is not a
store of record.

### 4. Settlement under a webhook-primary flow

One function writes a terminal state. Today that is
`StoreSettlementService.advance(orderId)`, which fetches the provider's view
itself. It gains a sibling that takes the view as an argument:

```ts
advance(orderId)                       // polls, then calls settle()
settleFrom(orderId, providerView)      // the callback's entry point
```

`settleFrom` holds the same `FOR UPDATE` lock on `gift_card_order`, and obeys
three rules that make a second delivery harmless:

1. **A terminal order is never re-settled.** If the row is already `COMPLETED`,
   `FAILED` or refunded, the call returns the row and posts no journal. This is
   what makes a duplicate webhook, a late webhook, and a webhook that loses a race
   with the poll all the same event.
2. **The code is stored only on the `COMPLETED` transition**, encrypted through
   `SecretBox` in the same transaction that moves the money. C7 guarantees the
   body carries one on that transition and only then.
3. **A state the body claims but the engine would not** — anything that is not
   terminal — is ignored, and the order is left for the sweep. The callback is not
   a general-purpose state setter.

The poll keeps running, at a longer interval and a smaller batch: with the webhook
carrying the normal case, the sweep exists for the order whose four delivery
attempts all failed. This also defuses the parked concern from slice 1, where a
dead provider could stall a 50-order serial sweep for up to 500 seconds.

**The sweep is never switched off in a deployed environment.** A
`ROOTER_WEBHOOK_SECRET` that does not match the engine's makes every callback
401 — a silent failure whose only symptom is slow settlement, and the sweep is
what keeps that a delay instead of an incident.

**On `Idempotency-Key`:** a callback is not a user request and carries none. The
money rule it answers to is satisfied by the row lock plus rule 1 above — a
terminal order is never re-settled — which is what makes four delivery attempts,
a replay, and a race with the sweep all the same event.

**`mark_exchange_received`:** C8 says our poll route flags "secrets handed over"
while the admin route does not. The sweep keeps using the website route, which is
correct — when we poll, we are taking the code.

### 5. The admin proxy

Our API proxies; the browser never talks to the engine (C15 guard, audit row,
and the admin secret stays server-side). Routes land on the existing
`store.controller.ts` namespace, all `@UseGuards(AdminGuard) @RequiresAdmin()`:

| Our route | Engine call | Audit action |
|---|---|---|
| `GET /v1/admin/store/held` | unchanged (our own table) | — |
| `POST /v1/admin/store/orders/:id/resolve` | `POST /admin/orders/{id}/resolve` | `STORE_ORDER_RESOLVE` |
| `GET /v1/admin/store/engine/health` | `GET /health` | — |
| `POST /v1/admin/store/engine/pause` / `resume` | `POST /admin/pause` / `resume` | `STORE_ENGINE_PAUSE` / `_RESUME` |
| `GET /v1/admin/store/alerts` | `GET /admin/alerts` | — |
| `POST /v1/admin/store/alerts/:id/ack` | `POST /admin/alerts/{id}/ack` | `STORE_ALERT_ACK` |
| `POST /v1/admin/store/sync` | `POST /admin/sync[?keyword=]` | `STORE_CATALOGUE_SYNC` |
| `GET /v1/admin/store/stock` | `GET /admin/stock` | — |
| `PATCH /v1/admin/store/products/:keyword` | `PATCH /admin/products/{keyword}` | `STORE_PRODUCT_TOGGLE` |
| `GET` / `POST /v1/admin/store/margin` | `GET` / `POST /admin/margin` | `STORE_MARGIN_SET` |
| ~~`GET /v1/admin/store/accounts`~~ | — | **next slice** |
| ~~`POST /v1/admin/store/accounts/:id/cookie`~~ | — | **next slice** |

The last two rows are struck out because Q4 and Q5 answer different questions and
an earlier draft of this table conflated them. Q4 scoped **this** slice to
"everything that does not touch an account credential". Q5 settled **how** the
cookie import will be built when it is built — SUPER_ADMIN, typed reason, audit
row, forwarded and never stored. So the accounts list and the import box are
designed and deferred, not dropped; until then an account is logged in by whoever
can reach the engine.

Rules the proxy obeys:

- **Every mutation takes a typed reason** and writes its audit row before
  forwarding, so a privileged action that then fails is still on the record.
- **The resolve route is the one that moves our money.** A resolve to `FAILED`
  must also drive our own refund — the engine refunds *its* account's mirrored
  balance (C6 path at `order_engine.py:815`), which is not our ledger. Our
  compensating journal is posted by the webhook the resolve fires, through the
  same `settleFrom`. The route does not post it directly; it would double-post
  against the callback.
- **The cookie import forwards and forgets** (Q5): the token is never written to
  our database, never logged, and the audit row records who, when and why — never
  what. `SUPER_ADMIN` only, which `AdminGuard` already means.
- **Cost figures may cross to an admin** — margin, stock, profit stats are an
  admin's job. They must not cross to a customer, which is what
  `publicGiftCardOrder` already enforces on the other side.
- **A dead engine answers 503**, the same shape the catalogue's grace window
  already uses, never a 500.
- **The full catalogue sync is the one slow call.** It drives Chromium across 34
  products and takes minutes, which no 10-second proxy bound survives. This slice
  exposes the per-keyword form (`?keyword=`), which is fast, and puts the full
  sync behind a confirmation with a ten-minute bound of its own. The panel reads
  progress from `last_sync_at` on the health tile rather than from the call.

The alert endpoint's body is recorded and surfaced on the panel. It is not
wired to notifications in this slice — the notification module's own fan-out is
M6 work and `MANUAL_REVIEW` already appears in the held queue.

### 6. One margin

Per Q2, the engine owns it. `giftcard.markupBps` is set to **0** and stays in the
settings table with its description amended to say where the real margin now
lives. The multiplication in `catalogue.service.ts` stays: it is tested, it is
identity at zero, and deleting it would be a wider diff for no behaviour change.
The admin screen's margin control writes the engine's value through the proxy.

The migration is a settings-value change, not a schema change.

### 7. Configuration and secrets

Ours, in `.env.example` and the hosting secret manager:

- `ROOTER_BASE_URL` — `http://engine:8000` inside compose.
- `ROOTER_WEBSITE_SECRET` — already read by `store.module.ts`.
- `ROOTER_ADMIN_SECRET` — new; the proxy's credential, never sent on a website call.
- `ROOTER_WEBHOOK_SECRET` — new; must equal the engine's `WEBHOOK_SIGNING_SECRET`.
- `STORE_CALLBACK_URL` — new; the absolute URL the engine posts a settlement to,
  because only the engine's side knows what hostname reaches us. Our API listens
  on `PORT ?? 3001`, so in compose that is
  `http://api:3001/internal/fulfillment/order-callback`. Absent, the store falls
  back to the sweep and logs that it is doing so at startup — never silently.

Theirs, in `engine/.env`:

- `ALLOWED_WEBHOOK_HOSTS` must include our API's host, or the SSRF guard (C10)
  refuses our `callback_url` at order creation.
- `ADMIN_ALERT_WEBHOOK_URL` points at `/internal/fulfillment/admin-alert`.
- `WEBHOOK_SIGNING_SECRET` set explicitly, not left to default to the website
  secret: one secret per job.
- `DRY_RUN` **stays true** for this slice. Flipping it is the release gate in
  `DEPENDENCIES.md` §5.4.4 and needs one voucher and one top-up verified first —
  and the top-up is slice 2.

`PurchaseService` must now send `callback_url` on create. It is the only place
that knows the order it is creating.

### 8. Hosting, CPU and the database (Q6 and its comment)

The engine keeps its own store, on its own volume, and shares no database with the
ledger. On the performance question the comment asked about: **SQLite with WAL on
a named volume is the right choice, and the database is not where this service
spends anything.**

- The engine is one process by construction (C13), and its write volume is one
  order row plus a handful of event rows per purchase. SQLite serves that without
  measurable cost; `aiosqlite` is already a dependency.
- Pointing it at PostgreSQL would add an `asyncpg` pool and a shared failure
  domain to buy nothing at this write volume. It is an operations preference, not
  a performance one.
- What actually costs CPU and RAM is **Chromium**: a browser per account action,
  reaped after `BROWSER_IDLE_TIMEOUT_SECONDS=120`, across `MAX_ACCOUNTS=5`.
  Budget roughly 1–1.5 GB for the container and expect spikes during
  `health-check-all` and a full 34-product sync, both of which launch Chromium per
  account or per product. Those two are the knobs to watch —
  `CATALOG_SYNC_INTERVAL_MINUTES=30` and the screenshot TTL of 72 hours — not the
  storage engine.
- Disk: screenshots and sessions, bounded by `SCREENSHOT_TTL_HOURS=72`.

### 9. Documents to amend in the same slice

- A decision doc dated today recording that rules 22 and 23 are superseded: we
  hold the admin secret, the held queue resolves in our panel, and the engine's
  endpoint and key are our own configuration.
- `DEPENDENCIES.md`: §5.4.1 closes (the schema is in-tree and reconciled), §5.4.3
  closes (we own the signing secret), §5.4.4's rotation gate narrows to the Rooter
  *account* credentials, and §5.4.7's keyword guesses are now checkable against
  our own running catalogue.
- `CHANGELOG.md`, and `README.md` for the new service and port.

## What is left to the builder

- Test strategy per layer, following the house rules: real PostgreSQL for
  anything touching the ledger, `nock`-free stubbed `fetch` for the adapter (as
  `rooter.adapter.spec.ts` already does), and at least one end-to-end proof that a
  signed callback settles an order and a replay of the same callback changes
  nothing.
- Whether the `engine` CI job runs on every push or only when `engine/**` changes.
  My call if unstated: every push, since the adapter's contract tests are the
  thing most likely to drift.
- The admin screen's layout. `AdminGiftCardsPage.tsx` exists with mock halves;
  which of its tabs the new controls land in is a design decision for the frontend
  task, taken against the live screens.
- Exact reason-code vocabulary for the new audit actions.
- Whether `/api/v1/prices` is worth adopting later for its `stock_status`
  roll-up. Out of scope here.

## Done when

A purchase placed from the live catalogue reaches `COMPLETED` through a
signature-verified webhook — proved with the sweep switched off for that run
only, so the webhook is demonstrably what settled it — against the engine running
in compose on `DRY_RUN=true`; a replay of that webhook posts no second journal; a
held order resolves from our panel with an audit row; and both CI jobs are green.
