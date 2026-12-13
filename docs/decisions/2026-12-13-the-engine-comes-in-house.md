# Decision — The fulfilment engine comes in-house

Date: 2026-12-13
Status: accepted (client)
Amends: [`2026-12-05-phase-2-store-and-recharge.md`](2026-12-05-phase-2-store-and-recharge.md), rule 11
Supersedes: [`2026-12-10-own-inventory-enters-the-store.md`](2026-12-10-own-inventory-enters-the-store.md), rules 22 and 23
Settled in: `questions/data.js` round `rooter-selfhost-r1-2026-12-13` — 7 decisions
Designed in: [`../superpowers/specs/2026-12-13-rooter-self-hosted-integration-design.md`](../superpowers/specs/2026-12-13-rooter-self-hosted-integration-design.md)

## What changed

The Rooter fulfilment engine was a third party's deployment. It is now ours,
vendored into this repository at `engine/` and deployed with it.

Every rule written while it belonged to somebody else was written around a
boundary that no longer exists.

## What it is

A second service in one repository: Python 3.12, FastAPI, SQLAlchemy and a
headless Chromium that buys from the provider's shop. The API reaches it over
HTTP through the `FulfilmentProvider` port that already existed — no rewrite,
and **no shared database** (round Q6). It keeps its own store on its own
volume; the only thing crossing between them is HTTP.

One repository rather than two (Q1), because the engine is not third-party any
more: every change to its wire shape now breaks our adapter in the same commit
window, and one CI pipeline proves both halves against each other. The cost is
a Python toolchain in CI and a bigger image to build.

## The rules this changes

| # | Was | Is now |
|---|---|---|
| 11 | Website integration uses the provider's **non-admin endpoints only**; `/api/v1/admin/*` belongs to the client's own control plane. | The boundary still exists, but it now falls **inside our own deployment**. We hold `ROOTER_ADMIN_SECRET`, and it stays server-side: the browser never sees it, and every admin call goes through our own API with a `SUPER_ADMIN` guard and an audit row written *before* the request is forwarded. |
| 22 | The provider's endpoint and API key leave the admin screen and become environment configuration. | **Unchanged, and now enforced.** The mock Tier 2 form that invited an admin to type a provider endpoint and secret into a client-side store has been deleted, not left beside the live panel. |
| 23 | We never hold the provider's admin secret. A `MANUAL_REVIEW` queue is read-only on our side; the client resolves on their own Rooter control plane. | **Superseded.** A held order resolves in our own panel — delivered with a code, or failed — and the engine's signed callback posts the completion or refund journal from the resolution. The money an order was holding stops depending on somebody opening a second control plane. |

## The rules this adds

| # | Rule |
|---|---|
| 24 | **The engine never shares the ledger's database.** Its own store, its own volume, HTTP between them. A process whose job is to drive a browser against a third-party website is never inside the ledger's blast radius. |
| 25 | **The engine owns the gift card margin**, global and per product. Our `giftcard.markupBps` defaults to **zero** so the two cannot compound. A deployment that set that key non-zero before this slice has two margins and must be set back by hand — a default is not a migration. |
| 26 | **A callback settles; the sweep is the safety net.** The engine's HMAC-SHA256-signed callback is the primary settlement path, verified against `ROOTER_WEBHOOK_SECRET` with a 300-second replay window on both sides. The 60-second poll sweep stays on, because the one failure it covers — a signing secret that does not match — is silent on both sides. |
| 27 | **Both settlement paths converge on one function** that refuses to re-settle a terminal order. Two ways in, one place where money moves. |
| 28 | **Every engine mutation from our panel writes its audit row before the engine is asked.** A privileged action that then failed is still a privileged action that was attempted. |
| 29 | **A Rooter account credential is not in this slice.** The operational half — alerts, catalogue sync, stock, per-product enable, margin — is proxied now; cookie and token import is not. That control can act as the account where the real money sits, and it gets its own design conversation about who may see it and what is logged (Q5). |

## What is on our panel, and what is not

The split is at the credential line (Q4). Proxied now: the held queue with a
working resolve, pause and resume, the alert list with acknowledge, the
catalogue sync, the stock report, per-product enable, and the margin.

Not proxied: accounts, balance reconcile, cookie import, screenshots. Round Q5
settled that cookie import *will* go in the panel — `SUPER_ADMIN`, a typed
reason, an audit row, and our API forwarding without persisting or logging the
token — but not in the same slice as everything else.

## Decisions taken against the recommendation

Recorded because they will look surprising later.

1. **The webhook is the primary settlement path** (Q3), where the
   recommendation was to let it do nothing but trigger an immediate poll. The
   client chose the faster path with polling kept as the slow safety net. The
   cost is the one the recommendation named: a code path that writes a voucher
   code and a terminal state from a request body, which has to be as careful
   about replay, ordering and idempotency as the poll path is. It is — the
   signature is verified in a guard, over the request's **raw bytes** rather
   than a re-serialisation of the parsed body, so nothing the handler reads is
   trusted until the HMAC matches; the timestamp is refused outside 300
   seconds in *either* direction; and both paths converge on one
   function that will not re-settle a terminal order (rule 27). A callback for
   an order we hold no row for answers 200 and does nothing.

## What this does not change

PRD §3 is untouched: gift cards were never a v1 goal. This is phase 2, and the
two-tier rule from 2026-12-10 still holds — vault first, engine second, and no
third tier. The merchant-forward screen stays a client-side demo
([`2026-11-28-keep-out-of-prd-ui-on-mock.md`](2026-11-28-keep-out-of-prd-ui-on-mock.md)).
