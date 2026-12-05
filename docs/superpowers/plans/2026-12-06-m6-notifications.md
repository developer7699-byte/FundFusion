# M6 — Notifications on the ledger Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A user sees a durable, ledger-truthful record of what happened to their money, in the app and by email, with no fabricated rows.

**Decided in** `questions/data.js` round `notifications-r1-2026-12-06`, recorded in `docs/decisions/grilling.md` round 11:

1. **Transactional outbox** — the notification row commits in the same transaction as the journal.
2. **A `JobsService` target** drains it, claiming rows with `FOR UPDATE SKIP LOCKED`. No BullMQ, no Redis.
3. **The browser polls**, like every other live screen in this app.

**Architecture:** The `notification` table already exists (`db/schema/ops.ts`) and nothing references it. It gains the columns the email leg needs and becomes the outbox itself. `NotificationService.post(…, tx)` is called from inside the transactions that already exist in `SettlementService`, `ResolutionService` and the deposit watcher. A `deliverNotifications` job sends the email leg through the existing `EmailSender`. Two read routes serve the bell; `web/src/lib/notifications.ts` keeps its hook signature and swaps its body for a polled query, so its three call sites do not change.

**Tech Stack:** NestJS 11, Drizzle, `@nestjs/schedule`, React 19, TanStack Query v5, jest, vitest.

**Spec:** [`docs/PRD.md`](../../PRD.md) §10 (notifications), §5 (money rules), §14 M6.

## Global Constraints

- **The in-app centre is the durable record of everything** (PRD §10). Every other channel is a copy of a row that is already committed.
- **A notification about money commits with the money.** It is never posted from a second transaction, never from a `.then()`, never from the web client.
- **Money crosses the boundary as strings** (PRD §5.1). A notification body renders a server string; nothing in it is computed.
- **A read returns only the caller's own rows** (PRD §13.5). Marking read is scoped the same way.
- **No fabricated rows.** The mock's "Amazon Voucher Delivered" advertises an out-of-PRD feature (§3) and goes.
- **No new dependency.** Not BullMQ, not Redis, not a socket client.
- Commits: one line, conventional-commit shaped, no attribution trailer.

## Review Focus

1. **A notification that survives a rolled-back journal**, or a journal with no notification. Both mean the outbox was not actually in the transaction. Owned by Task 2.
2. **Double delivery** — two workers, or one worker retrying a row it already sent. Owned by Task 3.
3. **A list endpoint that returns another user's notifications**, or a read-marking route that accepts someone else's id. Owned by Task 4.
4. **A poll that hammers the API** — an interval short enough to cost more than it delivers. Owned by Task 5.
5. **A delivery failure that silently stops the queue**, the way the gas wallet could once stop sweeping. Owned by Task 3.

---

### Task 1: The outbox columns

**Files:** Modify `api/src/db/schema/ops.ts`; generate a migration into `api/drizzle/`.

The in-app channel needs no delivery record — the insert *is* the delivery. Only email does, so the email leg lives in columns on `notification` rather than in a second table. **Tradeoff:** a third channel would want a `notification_delivery` table instead. Web push and SMS are both out of v1 (PRD §18), so columns are the narrower correct choice today.

- `emailState` — `NONE | PENDING | SENT | FAILED`, default `NONE`
- `attempts` integer default 0, `nextAttemptAt` timestamptz default now, `deliveredAt` timestamptz
- Index on `(emailState, nextAttemptAt)` for the claim query

- [x] **Step 1: Schema + `npm run db:generate --workspace api`**
- [x] **Step 2: Commit** — `feat(notifications): outbox columns on the notification table`

---

### Task 2: Writing the notification inside the money transaction

**Files:** Create `api/src/notifications/notification.service.ts` + spec; modify `settlement.service.ts`, `disputes/resolution.service.ts`, `chain/deposit-watcher.service.ts`.

**Interfaces:** `NotificationService.post(input: { userId; type; title; body; email?: boolean }, tx?: Db): Promise<void>` — mirrors `PostingService.post(req, tx?)`, which already takes a caller's transaction handle.

`SettlementService` and `ResolutionService` already run inside `this.db.transaction`; the call goes in there. The deposit watcher does not, so its credit and its notification are wrapped in one.

- [x] **Step 1: Write the failing tests**

```ts
it('writes the notification in the caller transaction, so a rollback takes both', ...)   // Review Focus #1
it('posts one notification to each side of a completed order', ...)
it('posts to the depositor when a deposit is credited', ...)
it('posts to both parties when a dispute is resolved', ...)
it('renders the amount as the string the ledger holds', ...)                              // PRD §5.1
```

- [x] **Step 2–4: RED, implement, GREEN**
- [x] **Step 5: Commit** — `feat(notifications): post the record inside the money transaction`

---

### Task 3: Draining the outbox

**Files:** Create `api/src/notifications/delivery.service.ts` + spec; modify `jobs.service.ts` (+ spec), `jobs.module.ts`.

Claim with `SELECT … FOR UPDATE SKIP LOCKED LIMIT n` — worth nothing on one instance and the difference between one email and two on the day there are two. A send failure increments `attempts`, pushes `nextAttemptAt` out, and leaves every other row claimable; it never stops the queue.

- [x] **Step 1: Write the failing tests**

```ts
it('sends a PENDING row and marks it SENT', ...)
it('never sends a row twice', ...)                                   // Review Focus #2
it('leaves NONE rows alone', ...)
it('backs off a failed send and retries it later', ...)
it('gives up after the attempt limit and marks it FAILED', ...)
it('keeps draining after one row fails', ...)                        // Review Focus #5
it('claims with SKIP LOCKED so a second worker takes different rows', ...)
```

- [x] **Step 2–4: RED, implement, GREEN**
- [x] **Step 5: Commit** — `feat(notifications): drain the outbox from a jobs target`

---

### Task 4: The read surface

**Files:** Create `api/src/notifications/notification.controller.ts` + spec; modify `app.module.ts`.

- `GET v1/notifications` → `{ rows: […], unreadCount }`, newest first, page size capped
- `POST v1/notifications/:id/read`
- `POST v1/notifications/read-all`

Behind `V1AuthGuard`, **not** `MoneyGateGuard`: a user who has not finished enrolling an authenticator must still be able to read a security alert.

- [x] **Step 1: Write the failing tests**

```ts
it('lists only my notifications, newest first', ...)                 // Review Focus #3
it('counts only my unread ones', ...)
it('refuses to mark another user\'s notification read', ...)         // Review Focus #3
it('caps the page size', ...)
it('is reachable before the authenticator is enrolled', ...)
```

- [x] **Step 2–4: RED, implement, GREEN**
- [x] **Step 5: Commit** — `feat(notifications): the read surface`

---

### Task 5: The bell, on real data

**Files:** Modify `web/src/lib/notifications.ts` + test.

`useNotifications()` keeps returning `{ notifications, unreadCount, markAllAsRead, markAsRead }`, so `ops-pages.tsx`, `FullServicesMenu.tsx` and `MobileSimulatorLayout.tsx` are untouched. The body becomes a `useQuery` with a poll interval in the 20–30s range — slower than the order screens on purpose, because a bell is not a countdown.

`DEFAULT_NOTIFICATIONS` goes, including the gift-card row that advertises a feature PRD §3 excludes.

- [x] **Step 1: Write the failing tests**

```ts
it('renders what the server returned, not a seeded array', ...)
it('shows the server unread count on the badge', ...)
it('marks one read and refetches', ...)
it('shows an empty centre rather than invented rows', ...)           // Review Focus #4
```

- [x] **Step 2–4: RED, implement, GREEN**
- [x] **Step 5: Commit** — `feat(web): the notification centre on v1`

---

### Task 6: Gate and record

- [x] `npm run lint && npm run typecheck && npm test && npm test --workspace web`
- [x] Record in `docs/DEMO.md` what the centre shows live and what no longer exists
- [x] Commit — `docs(demo): the notification centre`

## Out of scope

Web push and SMS (both dropped from v1, PRD §18), a per-user preference matrix, templating, digests, and support messaging. Support is its own M6 slice.

## Done when

A deposit credit, a completed order and a resolved dispute each produce a notification that commits with its journal, the email leg is delivered exactly once per row, the bell shows the caller's own rows and nothing invented, and the full gate is green.

---

## Close-out (2026-12-06)

Built in order, test-first, each task committed on green.

| Task | Commit |
|---|---|
| 1 Outbox columns + migration `0017` | `fbfff9c` |
| 2 Settlement receipt in the money transaction | `8df71ff` |
| 2 Deposit and dispute receipts | `b9a3e91` |
| 3 The drain job | `042e7ed` |
| 4 The read surface | (with task 4) |
| 5 The bell on v1 | `682103a` |

**Found while building.** Three things worth recording:

1. **`wallet_account` holds no user id.** The deposit path reaches the owner
   through `wallet_account -> wallet -> user`.
2. **The deposit credit had no outer transaction.** `PostingService.post`
   opened its own, so the credit, the `deposit` row and the notification are
   now wrapped in one transaction together — and the notification is skipped
   when the posting replays, so a re-scan does not notify twice.
3. **`ResolutionService` and `DepositWatcherService` take the service
   optionally**, so existing construction sites kept compiling; every
   production wiring passes one.

**Deliberately left:** `toggleRead` in the web hook now marks read rather than
toggling. The server has no un-read, and inventing a local toggle would put a
state the engine does not hold back on the screen.

**Dependency, not a defect:** the bound `EmailSender` is `LoggingEmailSender`.
The outbox drains correctly but no mail leaves until a Resend key exists
(`docs/DEPENDENCIES.md` §1.3). The in-app channel does not depend on it.
