# INT-0 — Engine into the main UI: integration branch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up `feat/v1-integration` off `main` with our Drizzle engine merged in (replacing the Prisma prototype), our guardrails and CI present, `admin/seed` gated, and a green build — the confirmed `main` UI untouched and ready to wire in later milestones.

**Architecture:** Branch from `main` (the confirmed UI is the home). Merge the engine branch `feat/v1-rebuild` so the engine's history is preserved; resolve the `web/` conflicts to `main`'s version and drop our own web screens (a donor tag keeps them for later milestones). Reconcile root identity/scripts to ours, archive the prototype's docs, close the one open backend route, and get CI green. No UI wiring in this milestone.

**Tech Stack:** NestJS + Drizzle (api), Vite + React (web), npm workspaces, Jest e2e (api), Postgres via docker, git.

**Spec:** `docs/superpowers/specs/2026-11-28-engine-into-main-ui-design.md` (Stage INT-0; security finding; approaches).

## Global Constraints

- **Commits:** one-line conventional-commit messages (`feat(scope): …`, `chore(scope): …`). **Never** a `Co-Authored-By` or any attribution trailer (CLAUDE.md). No body unless unavoidable.
- **Money rules (PRD §5):** ledger is the only truth; money is a string + decimal lib; USDT `NUMERIC(38,18)`, INR `NUMERIC(20,2)`; money mutations carry an `Idempotency-Key`. (No money code changes this milestone, but nothing here may weaken them.)
- **Scope (PRD §3):** no backend routes or tables for out-of-scope features. Client-side mock is UI, allowed.
- **Data layer:** Drizzle, not Prisma (PRD §16). The Prisma prototype `api/` does not survive this milestone.
- **Platform name:** `PLATFORM_NAME` stays config-driven (`api/src/config/platform.config.ts`, default `FundFusion`).
- **api jest:** run with `--watchman=false` (project memory `fundfusion-jest-watchman`).

## Review Focus

- **`POST /api/v1/admin/seed` reachable unauthenticated or in production** — an unauthenticated caller, or any caller once this is on a shared/prod branch, must be refused. → Task 4.
- **The confirmed UI is silently lost in the merge** — resolving `web/` the wrong way would replace `main`'s screens with ours. The home UI must be exactly `main`'s. → Task 2 done-check.
- **web workspace lacks `typecheck`/`test` scripts** — `main`'s `web/package.json` defines only `dev/build/lint/preview`; root CI and `api/src/config/scripts.spec.ts` expect both workspaces to define `lint/typecheck/test/build`, so root `test`/`typecheck` would fail. → Task 3.
- **Prisma prototype leftovers** — a stray `api/prisma/`, Prisma dep, or prototype controller left after the merge breaks the build or re-introduces a non-Drizzle data path. → Task 2.
- **Guardrail docs out of sync** — CLAUDE.md / AGENTS.md / global CLAUDE.md must agree after docs land (AGENTS.md sync rule). → Task 5.

---

### Task 1: Integration branch + donor tag

**Files:** none (git refs only).

**Interfaces:**
- Produces: branch `feat/v1-integration` (at `main`), tag `ui-donor` (at `feat/v1-rebuild` tip) for later milestones to copy MFA/OTP pages, `web/src/lib/api.ts`, `web/src/spine/*`, vitest harness and tests.

- [ ] **Step 1: Confirm clean tree and branch tips**

Run: `git status --porcelain` (expect empty) and `git log -1 --oneline main feat/v1-rebuild`
Expected: working tree clean; both branches resolve.

- [ ] **Step 2: Tag the donor**

```bash
git tag ui-donor feat/v1-rebuild
```

- [ ] **Step 3: Create and switch to the integration branch**

```bash
git switch -c feat/v1-integration main
```

- [ ] **Step 4: Verify**

Run: `git rev-parse --abbrev-ref HEAD` → `feat/v1-integration`; `git rev-parse ui-donor feat/v1-rebuild` → identical SHAs; `git diff --stat main HEAD` → empty.

---

### Task 2: Merge the engine, keep main's UI

**Files:**
- Merge brings: `api/` (engine, Drizzle), root `package.json`/`package-lock.json`, `docker/`, `docs/`, `.github/`, `questions/`, `AGENTS.md`, `CLAUDE.md` from `feat/v1-rebuild`.
- Resolve to `main`: everything under `web/`.
- Remove: `web/` files that exist only on our side (e.g. `web/src/spine/*`, `web/src/**/*.test.tsx`, `web/vitest.config.ts`, `web/src/test/*`) — preserved by `ui-donor`.
- Remove: the Prisma prototype remnants if any survive (`api/prisma/`, Prisma deps in `api/package.json`).

**Interfaces:**
- Consumes: Task 1 branch + donor tag.
- Produces: a tree where `web/ = main`, `api/ = engine`, root = engine's.

- [ ] **Step 1: Merge the engine branch (no auto-commit, to resolve first)**

```bash
git merge --no-commit --no-ff feat/v1-rebuild || true
```
Expected: conflicts reported; `git diff --name-only --diff-filter=U` lists conflicts under `web/` only (verify no `api/` or root conflicts; if any appear, stop and resolve engine-side to `feat/v1-rebuild`).

- [ ] **Step 2: Resolve every `web/` path to main's confirmed UI**

```bash
git checkout --ours -- web/    # "ours" == feat/v1-integration == main's web
git add web/
```
Then remove our-only web files that the merge introduced from the engine side (spine, tests, vitest config) so `web/` equals `main`'s tree:
```bash
git rm -r --ignore-unmatch web/src/spine web/src/test web/vitest.config.ts
git rm --ignore-unmatch web/src/**/*.test.tsx web/src/*.test.tsx
```

- [ ] **Step 3: Confirm no Prisma prototype survives**

Run: `ls api/prisma 2>/dev/null; grep -n "prisma" api/package.json`
Expected: no `api/prisma/`; no `prisma`/`@prisma/client` in `api/package.json`. If present, `git rm -r api/prisma` and drop the deps (they came from main's side of a root/api conflict — resolve api to engine).

- [ ] **Step 4: Commit the merge**

```bash
git commit -m "chore(integration): merge v1 engine onto the confirmed main UI"
```

- [ ] **Step 5: Done-check — the UI is exactly main's, api is the engine**

Run: `git diff --stat main HEAD -- web/`
Expected: shows **only removals** of our-only web files (spine/tests), no changes to `main`'s screen/component files.
Run: `git diff --stat main HEAD -- api/ package.json | head`
Expected: `api/` is the Drizzle engine (NestJS modules: ledger, wallet, p2p, …); root `name` is `fundfusion`.

---

### Task 3: Reconcile root + web scripts, archive prototype docs

**Files:**
- Modify: `web/package.json` (add `typecheck`, `test` scripts).
- Verify/Modify: root `package.json` (ours — `fundfusion`, Drizzle `db:*` scripts, `workspaces: [web, api]`).
- Create: `docs/archive/nexora-prototype/` and move `API.md ARCHITECTURE.md BLUEPRINT.md DATABASE.md PROJECT_STATE.md SECURITY.md TESTING.md` there (they arrived from `main` at repo root).
- Test: `api/src/config/scripts.spec.ts` (existing — must pass).

**Interfaces:**
- Consumes: Task 2 tree.
- Produces: both workspaces define `lint/typecheck/test/build`; prototype docs archived.

- [ ] **Step 1: Add the missing web scripts**

In `web/package.json` `scripts`, add:
```json
"typecheck": "tsc -b --noEmit",
"test": "vitest run"
```
(`main`'s web has no tests yet; `vitest run` on zero test files exits 0. If vitest is not a web dependency after the merge, add it as a devDependency — a reasonable choice left to the implementer, matching the donor's version.)

- [ ] **Step 2: Archive the prototype's root docs**

```bash
mkdir -p docs/archive/nexora-prototype
git mv API.md ARCHITECTURE.md BLUEPRINT.md DATABASE.md PROJECT_STATE.md SECURITY.md TESTING.md docs/archive/nexora-prototype/
```
(If any of these names does not exist at root, skip that one — the set came from `main`.)

- [ ] **Step 3: Run the scripts contract test**

Run: `npm run test --workspace api -- --watchman=false -t "scripts"`
Expected: PASS — api and root define `lint/typecheck/test/build`.

- [ ] **Step 4: Commit**

```bash
git add web/package.json docs/archive/nexora-prototype
git commit -m "chore(integration): reconcile workspace scripts and archive prototype docs"
```

---

### Task 4: Gate `admin/seed`

**Files:**
- Modify: `api/src/v1/v1.controller.ts:45` (the `seed()` route).
- Test: `api/test/admin-seed.e2e-spec.ts` (new; follow the pattern in `api/test/removed-routes.e2e-spec.ts`).

**Interfaces:**
- Consumes: `V1AuthGuard`, `AdminGuard`, `RequiresAdmin` (already imported in `v1.controller.ts`).
- Produces: `POST /api/v1/admin/seed` requires an authenticated admin **and** a non-production environment.

- [ ] **Step 1: Write the failing e2e test**

```ts
// api/test/admin-seed.e2e-spec.ts — boot the app like app.e2e-spec.ts, supertest `request(app.getHttpServer())`
it('rejects unauthenticated POST /api/v1/admin/seed', async () => {
  const res = await request(server).post('/api/v1/admin/seed');
  expect([401, 403]).toContain(res.status);
});

it('refuses seed when NODE_ENV=production even for an admin', async () => {
  process.env.NODE_ENV = 'production';
  const res = await request(server)
    .post('/api/v1/admin/seed')
    .set('Authorization', `Bearer ${adminToken}`); // mint an admin token the way v1-flow.e2e-spec.ts does
  expect([403, 404]).toContain(res.status);
});
```
(Reuse the app-boot + admin-token helpers from `api/test/v1-flow.e2e-spec.ts`.)

- [ ] **Step 2: Run it, verify it fails**

Run: `npm run test:e2e --workspace api -- --watchman=false -t "admin/seed"`
Expected: FAIL — the unauth call currently returns 2xx (route is open).

- [ ] **Step 3: Guard the route**

In `api/src/v1/v1.controller.ts`, change the seed route to:
```ts
@Post('admin/seed')
@RequiresAdmin()
@UseGuards(V1AuthGuard, AdminGuard)
seed() {
  if (process.env.NODE_ENV === 'production') {
    throw new ForbiddenException('seed is disabled in production');
  }
  return this.v1.seed().then(ok);
}
```
(Import `ForbiddenException` from `@nestjs/common`.)

- [ ] **Step 4: Run it, verify it passes**

Run: `npm run test:e2e --workspace api -- --watchman=false -t "admin/seed"`
Expected: PASS. Then restore `NODE_ENV` in test teardown so other suites are unaffected.

- [ ] **Step 5: Commit**

```bash
git add api/src/v1/v1.controller.ts api/test/admin-seed.e2e-spec.ts
git commit -m "fix(api): gate admin/seed behind admin auth and non-prod env"
```

---

### Task 5: Record the PRD / CLAUDE.md scope override

**Files:**
- Create: `docs/decisions/2026-11-28-keep-out-of-prd-ui-on-mock.md`.
- Modify: `docs/PRD.md` (§3 and the M0 row — add a one-line pointer to the decision).
- Modify: repo `CLAUDE.md`, repo `AGENTS.md`, and the global `~/.claude/CLAUDE.md`'s shared block — add the scope clarification, kept identical (AGENTS.md sync rule).

**Interfaces:**
- Produces: a written, synced record that out-of-PRD screens may exist as **client-side mock only — no backend routes or tables**.

- [ ] **Step 1: Write the decision note**

`docs/decisions/2026-11-28-keep-out-of-prd-ui-on-mock.md`: the client confirmed `main`'s full UI; its out-of-PRD screens (gift cards, utilities, scan-pay, cards, copy-trade, launchpad, leaderboard, rewards/referral, markets, earn) stay as **flagged client-side mock**. Limit: **UI mock only; no backend route, table or migration**. This relaxes PRD §3 non-goals and PRD M0 "delete out-of-scope screens" for UI presence only; the engine's scope is unchanged. Link the design doc and `int-r1`.

- [ ] **Step 2: Add pointers in the PRD**

In `docs/PRD.md` §3 and the M0 row, add one line each: "UI exception — see `docs/decisions/2026-11-28-keep-out-of-prd-ui-on-mock.md` (client-side mock only; no backend surface)."

- [ ] **Step 3: Add the synced scope clarification**

Add the same sentence to repo `CLAUDE.md`, repo `AGENTS.md`, and the shared block of the global `~/.claude/CLAUDE.md`: "Client-side demo mock of a deferred/out-of-scope feature is permitted in the web app; backend routes or tables for it are not." Tell the user which files changed (AGENTS.md rule).

- [ ] **Step 4: Commit**

```bash
git add docs/decisions docs/PRD.md CLAUDE.md AGENTS.md
git commit -m "docs(scope): record out-of-PRD UI-on-mock exception"
```
(The global `~/.claude/CLAUDE.md` is outside the repo — mention it to the user; it is not committed here.)

---

### Task 6: Green build + milestone done-check

**Files:** none (verification + one commit if a lockfile/config needs a touch).

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces: INT-0 complete — build green, ready for INT-1.

- [ ] **Step 1: Install + bring up the DB**

Run: `npm install` then `npm run db:up` (docker Postgres) and `npm run db:migrate` (+ `npm run db:migrate:test`).
Expected: migrations apply.

- [ ] **Step 2: Lint + typecheck both workspaces**

Run: `npm run lint && npm run typecheck`
Expected: PASS for `api` and `web`. (If `main`'s web does not pass our lint/oxlint cleanly, fix only what blocks green; do not restyle the confirmed UI.)

- [ ] **Step 3: Tests**

Run: `npm run test --workspace api -- --watchman=false` and `npm run test --workspace web`
Expected: api engine tests PASS (real Postgres); web PASS (zero or existing tests).

- [ ] **Step 4: Build**

Run: `npm run build`
Expected: both workspaces build.

- [ ] **Step 5: Final done-check**

Run: `git diff --stat main HEAD -- web/`
Expected: only our-only web-file removals; `main`'s confirmed screens unchanged. `POST /api/v1/admin/seed` gated (Task 4). Record completion; INT-1 (auth wiring) is the next plan.

---

## Self-review notes

- **Spec coverage:** INT-0 bullets map to Tasks 1–6; security finding → Task 4; override recording → Task 5. Later stages (INT-1…7) are separate plans.
- **Proportion:** infra-heavy milestone; only Task 4 is TDD code, which carries a real test. The rest are verification-gated git/doc steps, as the work itself is mechanical.
- **Review Focus:** each listed failure mode is owned (seed→T4, UI-loss→T2, web-scripts→T3, Prisma-leftovers→T2, doc-sync→T5).
