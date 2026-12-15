# A1Topup Recharge API — the contract

Compiled 2026-12-15 from the vendor's published integration guide
(<https://a1topup.com/api/recharge-api-integration>) and checked against the
live host with read-only probes. Closes the documentation gap recorded in
`docs/decisions/2026-12-05-phase-2-store-and-recharge.md`.

Two published sources disagree. **This file follows the integration guide**,
which matches the token screenshot the client supplied and the endpoints that
actually answer. The GitHub sample repository
(<https://github.com/A1topup/a1topup-recharge-api>) is **stale** — see
[Contradictions](#contradictions) before trusting anything in it.

> **No credential is in this file**, and none goes in this repository.
> See [Token status](#token-status): the token supplied on 2026-12-15 does
> not authenticate.

---

## Verified first-hand, 2026-12-15

Read-only probes, no recharge placed, no money moved.

| Probe | Result |
|---|---|
| `GET /sandbox/balance` with no `token` | `Paramenter is missing` (vendor's own spelling) |
| `GET /sandbox/balance?token=a1t_deadbeef` | `Authentication fail! Invalid token` |
| `GET /sandbox/balance?token=<supplied>` | `Authentication fail! Invalid token` |
| `GET /sandbox/status?token=<supplied>&orderid=1&format=json` | `Authentication fail! Invalid token` |
| `GET /recharge/balance?token=<supplied>` | `Authentication fail! Invalid token` |
| `GET /recharge/status?token=<supplied>&orderid=1&format=json` | `Authentication fail! Invalid token` |

Three things are settled by this. The hosts and both path prefixes exist and
answer. The documented error strings are exact, typo included, so they can be
matched as literals. And the supplied token is **parsed and rejected exactly
as a string invented for the test was** — the failure is the credential, not
the request shape.

Everything an adapter needs beyond this is documented below but **not yet
exercised**, because every remaining endpoint needs a token that works.

Errors arrive as **HTTP 200 with a plain-text body**. An adapter that branches
on status code sees success on every failure; it must read the body.

---

## Endpoints

Base host `https://business.a1topup.com`. Two prefixes, same paths:

| | Prefix | IP whitelist |
|---|---|---|
| Live | `/recharge` | **Required** |
| Sandbox | `/sandbox` | Not required — runs from any IP |

| Path | Purpose |
|---|---|
| `/api` | Place a recharge |
| `/status` | Read one order back |
| `/balance` | Our float with the vendor |
| `/api_dispute/raise` | Raise a dispute (live prefix only) |
| `/api_dispute/status` | Read a dispute |

`GET` and `POST` both accepted. The token travels as a **query parameter**,
so it lands in access logs and proxy logs at every hop — one more reason it
is rotated before live (release gate 5.4.4, `docs/RUNBOOK.md`).

### `/api` — place a recharge

| Parameter | Required | Meaning |
|---|---|---|
| `token` | yes | API token |
| `operatorcode` | yes | See [operator codes](#operator-codes) |
| `circlecode` | yes | See [circle codes](#circle-codes). **`0` means unknown** and is accepted |
| `number` | yes | Mobile number, DTH viewing card, or consumer number |
| `amount` | yes | Rupees. **Minimum ₹10** |
| `orderid` | yes | Ours, unique. A repeat returns `Failure` |
| `format` | no | `json`, `xml`, or omitted for comma-separated text |
| `commission` | no | `1` with `format=json` adds the commission block |
| `value1`, `value2` | biller-dependent | Landline STD code, gas bill group, insurance DOB, and similar |

```
GET /recharge/api?token=…&circlecode=2&operatorcode=A&number=9800000000&amount=10&orderid=485668&format=json&commission=1
```

```json
{
  "txid": "5804",
  "status": "Success",
  "opid": "RJ0317161622000269New",
  "number": "9800000000",
  "amount": "10",
  "orderid": "485668",
  "commission": "0.10",
  "debited": "9.90",
  "balance": "1532.60"
}
```

`commission=1` is the only way to learn our own cost. **`debited` is the
cost** — what the vendor took from our float — and `amount` is what the
customer's phone received. The gap is our margin, and on this provider it
arrives at purchase rather than having to be carried on the order row from a
catalogue. Request it on every call; without it the `REVENUE` leg of the
`COMPLETED` journal has no figure to split on.

Money arrives as **JSON strings here**, not numbers as Rooter sends them.
`provider-money.ts` still owns the conversion — the round-trip validation in
`inrFromProvider` is what refuses a figure that does not fit `NUMERIC(20,2)`,
and that check is wanted whatever the wire type.

### `/status` — read one order back

`token` and `orderid`, plus optional `format` and `commission`. Returns the
same body as `/api`. This is the authority for settlement.

### `/balance` — our float

`token` only. Returns a bare number, e.g. `1542.50`. Sandbox always answers
`10000.00`. Worth polling: `Low Balance` is a failure mode that looks like an
operator problem and is actually an ops problem.

### Disputes (v2)

`/api_dispute/raise` takes `token`, `txid` **or** `orderid`, and an optional
`remark` of up to 200 characters. `/api_dispute/status` takes `token` and one
of `dispute_id`, `txid` or `orderid`.

```json
{
  "status": "success",
  "dispute_id": 1287,
  "txid": 5988945,
  "orderid": "ORD123",
  "dispute_status": "refunded",
  "recharge_status": "Failure",
  "provider_reply": "Complain Register Successfully",
  "raised_at": "2026-11-13 10:15:02",
  "resolved_at": "2026-11-13 14:40:11"
}
```

| `dispute_status` | Meaning |
|---|---|
| `open` | With the operator; the recharge still reads `Pending` |
| `refunded` | Accepted; our float refunded; the recharge becomes `Failure` |
| `not_accepted` | Refused; the recharge stays `Success`; no refund |
| `rejected` | The operator refused the dispute outright |

Raise within **10 days**. At most **10 open at once**. The outcome also fires
the callback.

Note what this means for our side: a dispute can turn a `Success` into a
`Failure` **days after we settled it**. The money has already left `LOCKED`
for `EXTERNAL` + `REVENUE` by then, so a refund is a compensating journal
entry, never an edit (PRD §5 rule 1). The dispute path is an admin action
against an order that has already closed.

---

## Status vocabulary

| `status` | Meaning |
|---|---|
| `Success` | The operator confirmed it. Keep `opid` |
| `Failure` | The operator rejected it. Refund |
| `Pending` | Not yet known. **Do not resend.** Await the callback or poll `/status` |

The guide asks for a **60-second timeout, and that a timeout be treated as
pending rather than failed**. A recharge whose response was lost is still a
recharge; failing it locally and refunding is how a customer gets a free
recharge.

### Error strings

| Body | Meaning |
|---|---|
| `Authentication fail! Invalid token` | Wrong, rotated, or inactive token |
| `Paramenter is missing` | A required parameter is absent (vendor's spelling) |
| `Failure`, `opid` = `Invalid IP x.x.x.x` | Our IP is not whitelisted |
| `Failure`, `opid` = `Low Balance` | Our float is empty |
| `Failure`, `opid` = `Operator Down` / `Service Unavailable` | Retry later |

The last three arrive **as a `Failure` with the reason in `opid`** — the field
that otherwise carries the operator's reference. So `opid` is a reason string
on failure and a reference on success, and only `status` says which. Two of
the three are our fault, not the customer's, and must not refund-and-forget
the way a genuine operator rejection does.

---

## Callback

Registered in the vendor's panel under Developer → Callback URL; logs under
Developer → Callback Logs.

```
GET https://ourdomain/<path>?txid=<OUR orderid>&status=Success|Failure&opid=<operator ref>
```

| Parameter | Meaning |
|---|---|
| `txid` | **Our `orderid`** — not the vendor's `txid`. The name lies |
| `status` | `Success` or `Failure` only |
| `opid` | Operator reference, or the failure reason |
| `sandbox` | Present with value `1` in test mode only |

Fires on **final statuses only** — never for `Pending`.

**There is no signature, no secret and no timestamp.** Anyone who can guess an
order id can post a `Success`. Under 2026-12-05 rule 9 this callback therefore
**must never settle money on its own**: it is a hint that wakes the poller
early, and `/status` is the authority. This is a weaker position than Rooter,
where HMAC-SHA256 over the raw body is verified.

---

## Sandbox

`/sandbox` instead of `/recharge`. No IP whitelist. Transaction ids begin
`9000`. Records kept 30 days. Duplicate `orderid`, or an amount under ₹10,
returns `Failure`.

**The last digit of the number picks the outcome:**

| Last digit | Immediate reply | Callback | When |
|---|---|---|---|
| 0–6 | `Success` | `Success` | at once |
| 7 | `Pending` | `Failure` | ~1 minute |
| 8 | `Pending` | `Success` | ~1 minute |
| 9 | `Failure` | `Failure` | at once |

Digits 7 and 8 are the valuable ones: they are the only way to exercise the
pending-then-settle path, which is where money sits in `LOCKED` and where the
poller and the callback race. Every state in the adapter is reachable here
without spending a rupee.

---

## Operator codes

**Mobile prepaid and DTH** — the only sets this slice needs (round
`recharge-a1topup-r2` Q3). The remaining ~120 codes are published by the
vendor and deliberately not transcribed; see the design doc.

| Operator | Code |
|---|---|
| Airtel | `A` |
| Vodafone | `V` |
| Idea | `I` |
| Reliance Jio | `RC` |
| BSNL — Topup | `BT` |
| BSNL — STV | `BR` |

BSNL splits into two codes for one brand: `BT` is a talk-time top-up and `BR`
is a special tariff voucher. A screen offering a single "BSNL" button cannot
say which, and the current UI has exactly one.

Vodafone and Idea are still two codes (`V`, `I`) years after the networks
merged into Vi. A customer who picks "Vi" has to be resolved to one of them.

**DTH:** Airtel Digital `ATV`, Sun Direct `STV`, Tata Play `TTV`, Videocon
`VTV`, Dish TV `DTV`.

**Postpaid:** Airtel `PAT`, Idea `IP`, Vodafone `VP`, Jio `JPP`, BSNL `BP`,
Tata Docomo `DP`. **Landline:** BSNL `LBS`, MTNL Delhi `LMT`, Airtel `LAT`.

**Gas:** Mahanagar `MG`, Adani `AG`, Gujarat `GG`, Indraprastha `IG`, HPCL
`HPCLGC`. **Voucher:** Google Play `GLF`.

**Electricity** is roughly 70 boards, **FASTag** 14 banks, plus insurance
(`ICP`, `TAI`). Not transcribed — none is in scope, and a 70-row table copied
by hand is 70 chances to mistype a code that sends money to the wrong board.
Transcribe a section when its tile is actually built.

## Circle codes

| Circle | Code | | Circle | Code |
|---|---|---|---|---|
| Punjab | 1 | | Orissa | 23 |
| West Bengal | 2 | | Assam | 24 |
| Mumbai | 3 | | Jammu & Kashmir | 25 |
| Maharashtra | 4 | | North East | 26 |
| Delhi | 5 | | Chhattisgarh | 27 |
| Kolkata | 6 | | Gujarat | 12 |
| Chennai | 7 | | Andhra Pradesh | 13 |
| Tamil Nadu | 8 | | Kerala | 14 |
| Karnataka | 9 | | Madhya Pradesh | 16 |
| UP East | 10 | | Bihar | 17 |
| UP West | 11 | | Rajasthan | 18 |
| Haryana | 20 | | Himachal Pradesh | 21 |
| Jharkhand | 22 | | | |

**`0` is accepted and means unknown.** This matters more than it looks: it
removes the need to guess a circle from a number prefix, which mobile number
portability made unreliable anyway. The vendor resolves it, and a wrong guess
on our side would be worse than no guess at all.

---

## Contradictions

The GitHub sample repository disagrees with the integration guide on four
points. The guide wins on all four — it matches the client's own token page
and the probes above.

| | Integration guide (correct) | GitHub samples (stale) |
|---|---|---|
| Auth | `token` alone | `username` + `pwd` |
| Sandbox | `/sandbox` prefix, no whitelist, digit-driven outcomes | "No separate sandbox exists; test with live ₹10 recharges" |
| `circlecode` | Required, `0` for unknown | Optional |
| Extra endpoints | Not published | `/authentication`, `/getTransaction`, `/addBalance`, `/revertBalance`, `/change_pwd`, `/complain` |

The client's own token page settles the first: *"Send only `token` — remove
`username` and `pwd` from your request."* Following the GitHub samples would
have meant building against username/password auth and testing against the
live endpoint with real money, which is the worst of both.

The six extra endpoints may still exist, unpublished, from the
username/password era. None is needed. `/complain` in particular is
superseded by the v2 dispute API.

---

## Token status

**The token supplied on 2026-12-15 does not authenticate.** It is rejected on
both prefixes and on both `/balance` and `/status`, with the same string the
host returns for a token invented for the test. The IP whitelist is not the
cause: sandbox needs no whitelist, and an unwhitelisted IP answers
`Invalid IP`, not `Invalid token`.

The guide states that generating a new token **invalidates the previous one
immediately**, which is the most likely explanation — the screenshot captured
a token that a later one has since replaced.

Nothing further can be exercised until a working token exists. What is needed:

1. A token that answers `/sandbox/balance` with `10000.00`.
2. Confirmation that it is enabled for the sandbox prefix.
3. For live only, later: our deployed server's egress IP whitelisted, and the
   token placed in the hosting secret manager — never in this repository, and
   never in a chat window again. This is release gate 5.4.4 in
   `docs/RUNBOOK.md`, which already holds the live prefix closed.

Read-only reproduction, with the token supplied separately:

```bash
curl -s "https://business.a1topup.com/sandbox/balance?token=$A1TOPUP_TOKEN"
# working  → 10000.00
# rejected → Authentication fail! Invalid token
```
