# Decision — Keep the confirmed UI's out-of-PRD screens as client-side mock

Date: 2026-11-28
Status: accepted (client)
Context: `docs/superpowers/specs/2026-11-28-engine-into-main-ui-design.md`,
decisions round `questions/data.js` `int-r1`.

## Decision

The client confirmed the `main` branch UI as the finished product design. It
includes screens beyond PRD v1 scope: gift cards, utilities / bill payment,
scan-and-pay / UPI, virtual cards, cardless cash, copy-trade, launchpad,
leaderboard, rewards / referral, markets / trading, and earn / staking.

These out-of-PRD screens **stay in the application as client-side demo mock**,
clearly flagged, served by the existing `localStorage` stores
(`admin-store`, `merchant-store`, `payment-methods`, `notifications`) and
inline data — **with no backend behind them**.

## The hard limit

This is a **UI-presence** exception only:

- **No backend route, controller, table, column or migration** may exist for
  an out-of-PRD feature. The CLAUDE.md / PRD §3 backend scope line is unchanged.
- The exception is acceptable because this is a pre-ship, testnet-only,
  internal build and the full design is the client's reference artifact.
- Re-entry for a real feature is still PRD §9.3 / §18: register a capability
  against a client-supplied API, later.

## What it relaxes

- **PRD §3 non-goals** and **PRD M0 "Delete out-of-scope screens"** — relaxed
  for UI presence only; the screens remain, as mock. The engine's scope, the
  money rules (PRD §5) and the no-out-of-scope-backend rule are untouched.

## How to tell mock from live

Data provenance comes from which adapter served a screen's data (live engine
vs client mock), not from the engine's `meta.simulated` testnet flag. The
testnet "simulated" banner stays (it is true). Out-of-PRD mock screens carry a
distinct **Demo** marker so the three states — engine-live, client-mock,
testnet-simulated — never blur.
