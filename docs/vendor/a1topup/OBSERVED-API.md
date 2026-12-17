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
> A working sandbox token arrived on 2026-12-17 and lives in `api/.env`
> only. Every response below marked observed was read from the live
> sandbox host with it.

---

## Verified first-hand

### 2026-12-17 — the sandbox, with a token that works

**The credential landed and the sandbox answers.** `GET /sandbox/balance`
returns `10000.00` from a machine that is **not IP-whitelisted**, confirming
the vendor's claim that the sandbox needs no whitelist. Everything below was
observed against the real host; nothing here is transcribed from the guide.

Eight recharges were placed against `/sandbox/api`. The sandbox spends nothing
and its balance never moves off `10000.00`.

| Probe | Result |
|---|---|
| `/balance` with a working token | `10000.00` |
| `/balance` with no token | `Paramenter is missing` |
| `/api` number ending `1`, `operatorcode=A`, ₹10 | `Success`, `opid` `SBXAD53910259` |
| `/api` number ending `9` | `Failure`, `opid` `Sandbox: recharge failed at operator` |
| `/api` number ending `7` | `Pending`, then **`Failure`** on read-back |
| `/api` number ending `8` | `Pending`, then **`Success`** on read-back |
| `/api` `operatorcode=ATV` (DTH), `circlecode=0`, ₹300 | `Success` — DTH accepted with circle `0` |
| `/api` `amount=5` | `Failure`, `txid` `"0"`, `opid` `Invalid Amount` |
| `/api` with an `orderid` already used | `Failure`, `txid` `"0"`, `opid` `Duplicate orderid` |
| `/api` `operatorcode=ZZZ` (nonsense) | **`Success`** — see [the sandbox validates no operator code](#the-sandbox-validates-no-operator-code) |
| `/status` for an `orderid` never placed | `Failure`, `txid` `"0"`, `opid` `Transaction not found` |
| `/status` with no `orderid` | `Paramenter is missing` |

Confirmed as documented: the error strings are exact literals, typo included.
Both pending outcomes are reachable, so pending-then-success and
pending-then-failure can both be exercised. **They take several minutes, not
"about a minute"** — digits `7` and `8` were still `Pending` four minutes in
and had resolved by the next read.

### The commission block never arrives

**The single divergence from the published guide, and it is load bearing.**

`commission=1` was sent with `format=json` on every call. **No `commission`,
`debited` or `balance` field came back on any of them** — not from `/api`, not
from `/status`, not for mobile and not for DTH. The body carries exactly six
fields:

```json
{"txid":"900000240","status":"Success","opid":"SBXAD53910259",
 "number":"987654321","amount":"10","orderid":"probe-1797504108-1"}
```

The comma-separated form (`format` omitted) carries the same six columns and
no more:

```
900000240,Success,SBXAD53910259,987654321,10,probe-1797504108-1
```

The guide's example response — reproduced under [`/api`](#api--place-a-recharge)
below — shows `commission`, `debited` and `balance`. **That example has never
been observed.** The likeliest reading is that the sandbox is a stub that does
not model a float and therefore has no commission to report, and that the live
prefix does return the block. That cannot be checked: live is held shut by
release gate 5.4.4.

Why it matters: `debited` **is** our cost, and the `COMPLETED` journal splits
`LOCKED` into `EXTERNAL` (the cost) plus `REVENUE` (the remainder). With no
`debited` there is no figure to split on, so `RechargeSettlementService`
writes no journal, holds the order at `PROCESSING` and leaves the customer's
USDT `LOCKED` — correct behaviour for a one-off gap, and a permanent hang when
the field never comes. Against this sandbox that is **every** successful
recharge.

`MockRechargeAdapter` always produces a `debited` on a resolved success, so
the whole test suite exercises a response shape this host does not produce.

### The sandbox validates no operator code

`operatorcode=ZZZ` was accepted and answered `Success`. The sandbox checks
nothing about the operator, which means it cannot be used to verify that our
codes are the ones A1Topup expects. `operators.ts` is the only guard, and the
warning recorded under [operator codes](#operator-codes) — that a wrong code
pays the wrong product with no error from the vendor — is now observed rather
than inferred.

### `Transaction not found` and the claim-then-crash path

`/status` for an `orderid` the vendor never saw answers `Failure` with
`Transaction not found` and `txid` `"0"`. It is not in `FAULT_REASONS`, so the
adapter reads it as a genuine rejection and the customer is refunded.

That is right when `place` never reached the vendor. It is wrong in one
narrow window: if a submission is in flight or unrecorded when the sweep reads
it back, the refund lands and the recharge lands after it — the anti-goal the
three-phase claim exists to prevent.

### 2026-12-15 — before the credential worked

Read-only probes, no recharge placed. Kept because they are what proved the
request shape was right while the token was not.

| Probe | Result |
|---|---|
| `GET /sandbox/balance` with no `token` | `Paramenter is missing` (vendor's own spelling) |
| `GET /sandbox/balance?token=a1t_deadbeef` | `Authentication fail! Invalid token` |
| `GET /sandbox/balance?token=<supplied>` | `Authentication fail! Invalid token` |
| `GET /sandbox/status?token=<supplied>&orderid=1&format=json` | `Authentication fail! Invalid token` |
| `GET /recharge/balance?token=<supplied>` | `Authentication fail! Invalid token` |
| `GET /recharge/status?token=<supplied>&orderid=1&format=json` | `Authentication fail! Invalid token` |

The token supplied that day was **parsed and rejected exactly as a string
invented for the test was** — the failure was the credential, not the request
shape. The token supplied on 2026-12-17 works.

Errors arrive as **HTTP 200 with a plain-text body**. An adapter that branches
on status code sees success on every failure; it must read the body.

---

## The plan host — a second API we had recorded as non-existent

**Corrected 2026-12-17.** This file and the 2026-12-15 design both stated that
A1Topup has no catalogue endpoint, and built the free-form amount field on that
basis. **That was wrong.** The claim came from reading only the recharge
integration guide, which documents `/api`, `/status`, `/balance` and the
dispute calls and says nothing about the rest of the vendor's surface.

Four further endpoints exist, on a **different host with different
credentials**:

| Endpoint | Purpose |
|---|---|
| `GET https://a1planapi.com/planapi/operatorCircleFetch` | Operator + circle from a 10-digit mobile number |
| `GET https://a1planapi.com/planapi/planFetch` | Prepaid plans for an operator + circle |
| `GET https://a1planapi.com/planapi/dthPlanFetch` | DTH channel packs |
| `GET https://a1planapi.com/planapi/rofferCheck` | Offers one specific subscriber qualifies for |

Auth is **`username` + `pwd`**, not `token`. Probed read-only 2026-12-17: all
four are live and validate their parameters (`Paramenter is missing: username`
— the vendor's same misspelling as the recharge host, which is how we know it
is the same operation), a nonsense path under `/planapi/` answers HTTP 404, and
**our working recharge token answers `Authentication fail`** against them. The
credentials are a new client dependency.

```json
// operatorCircleFetch, per the vendor's published example — NOT yet observed
{"ERROR":"0","STATUS":"1","Operator":"AIRTEL","OpCode":"A",
 "Circle":"Andhra Pradesh","CircleCode":"49","Message":"Successfully"}

// planFetch, same standing
{"ERROR":"0","Operator":"Airtel",
 "RDATA":{"Recommended Packs":[{"rs":49,"validity":"1 day"}],
          "Top DATA Packs":[],"Truly Unlimited":[]},
 "MESSAGE":"Operator Plan Successfully"}
```

Three things to know before building on these:

- **`rs` is a JSON number**, not a string — the opposite of the recharge host,
  which sends money as strings. `inrFromProvider` in `provider-money.ts`
  already exists for exactly this (Rooter sends numbers too) and must be used
  at this boundary.
- **`RDATA` is a map whose keys are category names**, and those names vary by
  operator. It is not a fixed schema.
- **No sandbox prefix is documented** for this host. Every call is a read that
  moves no money, but it means plan browsing from a dev machine may be hitting
  live infrastructure.
- **There is no DTH operator detection.** `operatorCircleFetch` takes
  `mobileno`; a Subscriber ID or Viewing card number is not a phone number and
  nothing maps one to a brand. Auto-detection is mobile-only.

`OpCode` values match the codes in [operator codes](#operator-codes) — the
example's `A` is Airtel, as ours is. `CircleCode` is up to two digits (`49`),
which the existing `circleCode` DTO rule already accepts.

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
| 7 | `Pending` | `Failure` | several minutes (observed) |
| 8 | `Pending` | `Success` | several minutes (observed) |
| 9 | `Failure` | `Failure` | at once |

Digits 7 and 8 are the valuable ones: they are the only way to exercise the
pending-then-settle path, which is where money sits in `LOCKED` and where the
poller and the callback race. Both were confirmed on 2026-12-17: `7` resolved
to `Failure` and `8` to `Success`. The guide says about a minute; both were
still `Pending` four minutes in, so a test that waits a minute and then
asserts will flake.

Every state in the adapter is reachable here without spending a rupee, with
**one exception that matters**: a successful recharge carrying a cost figure.
The sandbox never returns the commission block, so the `COMPLETED` journal's
cost leg cannot be exercised against this host at all. See
[the commission block never arrives](#the-commission-block-never-arrives).

---

## Operator codes

**Mobile prepaid and DTH** — the only sets this slice needs (round
`recharge-a1topup-r2` Q3). The remaining ~120 codes are published by the
vendor and deliberately not transcribed; see the design doc.

**Re-verified against the vendor guide 2026-12-17** (round
`recharge-sandbox-observed-2026-12-17` Q3), after the sandbox was observed to
accept `operatorcode=ZZZ` and answer `Success` — it validates no code, so this
table is the only guard that exists.

The check compared `api/src/recharge/operators.ts` byte for byte against the
codes published at <https://a1topup.com/api/recharge-api-integration>, not
against this file: comparing our table to our own transcription would only
catch drift between two of our documents. **All 11 codes are byte-identical,
the service split matches, and there are no extras, duplicates or
omissions** — the vendor publishes exactly six mobile prepaid and five DTH
codes, which is exactly what we carry.

The *names* differ by design: the vendor's are internal labels, ours are what
a customer reads. `RELIANCE - JIO` is served as "Jio", `TATASKY DTH TV` as
"Tata Play" (the brand's current name), `SUNDIRECT DTH TV` as "Sun Direct",
`VIDEOCON DTH TV` as "Videocon d2h". `V` and `I` are labelled "Vi (Vodafone)"
and "Vi (Idea)" so a customer can tell the two codes apart, which the vendor's
bare "Vodafone" / "Idea" does not help with.

The same fetch re-confirmed the published commission contract: `commission=1`
with `format=json` is documented to add `commission`, `debited` and `balance`,
and the guide adds that `balance` is the wallet balance **at the time of the
reply, not at the time of the recharge**. The sandbox returns none of the
three. The divergence is the sandbox's, not a misreading of the guide.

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

**A working sandbox token arrived on 2026-12-17.** It answers
`/sandbox/balance` with `10000.00` from a non-whitelisted machine, and placed
eight sandbox recharges the same day. Everything in
[Verified first-hand](#verified-first-hand) was read with it.

The token supplied on 2026-12-15 did not authenticate, and was rejected on
both prefixes with the same string the host returns for a token invented for
the test. The guide states that generating a new token **invalidates the
previous one immediately**, which is the likeliest explanation — the
screenshot had captured a token a later one replaced. Recorded because it
cost a day and the symptom is indistinguishable from a wrong request shape.

The token lives in `api/.env` and nowhere else. It is **not** in this
repository, and it must not be: it travels in the query string, so it lands in
access logs at every hop.

Still outstanding, for live only: our deployed server's egress IP whitelisted
with the vendor, and the token moved into the hosting secret manager. That is
release gate 5.4.4 in `docs/RUNBOOK.md`, which holds the live prefix closed.

Read-only reproduction:

```bash
export A1TOPUP_TOKEN=...          # from api/.env, never committed
./docs/vendor/a1topup/probe.sh    # reads only
# working  → 10000.00
# rejected → Authentication fail! Invalid token
```
