# P2P flows

Mermaid diagrams of the P2P engine as it is built. The spec is
[`PRD.md`](PRD.md) §6 — this file draws what that section describes and what
`api/src/p2p` implements. Where the two could drift, the PRD wins.

Vocabulary used throughout:

- **Payer** — whoever sends the rupees. The merchant on a sell, the customer on
  a buy.
- **Receiver** — whoever receives the rupees, and therefore the only party who
  may confirm them (PRD §6.8).
- **Escrow** — USDT in the `LOCKED` bucket. **Bond** — USDT in the `BONDED`
  bucket, a merchant's collateral behind a rupee promise.

---

## 1. Lifecycle overview

```mermaid
flowchart TD
    A["Customer asks for a price<br/>POST /v1/p2p/quotes"] --> B["Quote snapshot written<br/>rate · qty · INR · fees · authoritative side<br/>TTL 90s"]
    B --> C{"Confirmed<br/>before TTL?"}
    C -- no --> X1["EXPIRED"]
    C -- yes --> D["POST /v1/p2p/orders<br/>Idempotency-Key required"]

    D --> E{Side?}
    E -- SELL --> F1["Customer USDT<br/>Available -> Locked"]
    E -- BUY --> F2["Abandonment gate<br/>cap + cooldown<br/>no customer movement"]

    F1 --> G["AWAITING_MERCHANT<br/>broadcast to every merchant at once"]
    F2 --> G

    G --> H{"A merchant accepts<br/>inside the 120s window?"}
    H -- no --> X2["EXPIRED<br/>any lock returns"]
    H -- yes --> I["Atomic first-accept<br/>see §4"]

    I --> J["ACCEPTED<br/>merchant bonds (sell) or locks (buy)"]
    J --> K{"Payer submits UTR<br/>inside 15 min?"}
    K -- no --> D1["DISPUTED"]
    K -- yes --> L["PAYMENT_SUBMITTED<br/>evidence only — no money moves"]

    L --> M{"Receiver confirms<br/>inside 15 min?"}
    M -- no --> D1
    M -- yes --> N["COMPLETED<br/>one settlement journal"]

    D1 --> O["Admin resolves — see §7"]
    O --> N
    O --> P["REFUNDED"]
```

---

## 2. State machine

Mirrors `api/src/p2p/order.state.ts`, which refuses any transition absent from
the table. Two properties hold the whole machine together: a terminal state has
no exit, and no waiting state reaches a paying state directly.

```mermaid
stateDiagram-v2
    [*] --> QUOTED: customer requests a price
    QUOTED --> AWAITING_MERCHANT: customer confirms, funds locked
    QUOTED --> EXPIRED: quote TTL elapses
    AWAITING_MERCHANT --> ACCEPTED: first eligible merchant wins the row lock
    AWAITING_MERCHANT --> EXPIRED: no merchant within the search window
    ACCEPTED --> PAYMENT_SUBMITTED: payer sends INR, submits UTR
    ACCEPTED --> DISPUTED: payer window elapses
    PAYMENT_SUBMITTED --> COMPLETED: receiver confirms the money arrived
    PAYMENT_SUBMITTED --> DISPUTED: receiver window elapses
    DISPUTED --> COMPLETED: admin releases
    DISPUTED --> REFUNDED: admin refunds, bond penalty may apply
    EXPIRED --> [*]
    COMPLETED --> [*]
    REFUNDED --> [*]
```

Who drives each edge:

| Transition | Driven by |
|---|---|
| `QUOTED → AWAITING_MERCHANT` | customer |
| `QUOTED → EXPIRED`, `AWAITING_MERCHANT → EXPIRED` | timeout sweep |
| `AWAITING_MERCHANT → ACCEPTED` | the winning merchant |
| `ACCEPTED → PAYMENT_SUBMITTED` | the payer |
| `PAYMENT_SUBMITTED → COMPLETED` | the receiver |
| `→ DISPUTED` | timeout sweep only |
| `DISPUTED → COMPLETED / REFUNDED` | super admin |

---

## 3. Sell side — customer sells USDT, merchant pays rupees

Worked at a quoted sell rate of ₹97.00 on 100 USDT, 3% platform cut.

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    participant API as P2P engine
    participant L as Ledger
    actor M as Merchant

    C->>API: POST /quotes {side: SELL, usdt: 100}
    API-->>C: snapshot — rate 97.00, INR 9,700, expires in 90s

    C->>API: POST /orders {quoteId} + Idempotency-Key
    API->>API: bind the customer's INR payee
    API->>L: journal — customer 100 USDT Available -> Locked
    API->>API: order -> AWAITING_MERCHANT
    API-->>M: broadcast (one emit, one room, every merchant)

    M->>API: POST /orders/:id/accept + Idempotency-Key
    API->>L: journal — merchant 100 USDT Available -> Bonded
    API->>API: order -> ACCEPTED
    Note over M: eligibility needed 110 USDT available (100 × 1.10)<br/>only 100 is bonded — the buffer stays spendable

    M->>M: pays ₹9,700 to the customer's bank
    M->>API: POST /orders/:id/utr {utr}
    API->>API: order -> PAYMENT_SUBMITTED
    Note over API,L: evidence, not authority — no money moves

    C->>API: POST /orders/:id/confirm + Idempotency-Key
    API->>L: one settlement journal
    Note over L: customer escrow 100 Locked -> out<br/>merchant +97.00 Available<br/>platform revenue +3.00<br/>merchant bond 100 Bonded -> released
    API->>API: order -> COMPLETED
```

The 3% is taken from an asset the platform custodies. The merchant is never
credited the full 100.

---

## 4. Buy side — customer buys USDT, merchant supplies it

Worked at a quoted buy rate of ₹104.00 on 97 USDT. The buy-side fee
(`quote.buyFeeBps`) is charged to the **merchant** in USDT and defaults to 0.

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    participant API as P2P engine
    participant L as Ledger
    actor M as Merchant

    C->>API: POST /quotes {side: BUY, usdt: 97}
    API-->>C: snapshot — rate 104.00, INR 10,088, merchant fee shown

    C->>API: POST /orders {quoteId} + Idempotency-Key
    API->>API: abandonment gate — concurrent cap + cooldown
    Note over C,L: no customer ledger movement — they hold nothing yet
    API->>API: order -> AWAITING_MERCHANT
    API-->>M: broadcast

    M->>API: POST /orders/:id/accept + Idempotency-Key
    API->>API: freeze the merchant's INR payee inside the transaction
    API->>L: journal — merchant (97 + fee) USDT Available -> Locked
    API->>API: order -> ACCEPTED
    Note over M: the preview showed this fee before accepting (PRD §6.4)

    C->>C: pays ₹10,088 into the merchant's bank
    C->>API: POST /orders/:id/utr {utr}
    API->>API: order -> PAYMENT_SUBMITTED

    M->>API: POST /orders/:id/confirm + Idempotency-Key
    API->>L: one settlement journal
    Note over L: merchant escrow (97 + fee) Locked -> out<br/>customer +97.00 Available<br/>platform revenue + fee
    API->>API: order -> COMPLETED
```

The customer asks for 97 USDT and receives exactly 97 USDT. The platform never
sees the rupees, which is why it charges the merchant instead.

---

## 5. Atomic first-accept

PRD §6.7, implemented in `assignment.service.ts`. The step order is the point:
the order row lock serialises competing merchants, and the wallet lock stops one
merchant's balance backing two orders. Checking eligibility before the wallet
lock would read a balance another transaction is about to spend.

```mermaid
flowchart TD
    S(["POST /orders/:id/accept"]) --> T["BEGIN"]
    T --> L1["SELECT order FOR UPDATE<br/>serialises every racing merchant"]
    L1 --> A1{"Already assigned?"}
    A1 -- "yes, another merchant" --> E1["409 ORDER_ALREADY_ASSIGNED"]
    A1 -- "yes, this merchant" --> OK2["idempotent replay — return the assignment"]
    A1 -- no --> A2{"Merchant is the<br/>customer?"}
    A2 -- yes --> E2["403 — no self-dealing<br/>refused before anything moves"]
    A2 -- no --> A3{"Still AWAITING_MERCHANT<br/>and inside the search window?"}
    A3 -- no --> E3["409 ORDER_ALREADY_ASSIGNED<br/>no picking off a stale price"]
    A3 -- yes --> A4{"Active desk +<br/>P2P capability?"}
    A4 -- no --> E4["403"]
    A4 -- yes --> L2["SELECT merchant wallet FOR UPDATE"]
    L2 --> A5{"available >= obligation × (1 + B)<br/>re-read inside the lock"}
    A5 -- no --> E5["403 — not eligible, with the shortfall named"]
    A5 -- yes --> A6{"BUY: merchant has<br/>an INR payee?"}
    A6 -- no --> E6["rollback — a merchant no one can pay<br/>must not win the order"]
    A6 -- yes --> I1["INSERT assignment<br/>UNIQUE(order_id) is the second arbiter"]
    I1 --> J1["Post the bond (sell) or lock (buy) journal"]
    J1 --> ST["order -> ACCEPTED"]
    ST --> CM["COMMIT"]

    E1 --> RB["ROLLBACK"]
    E2 --> RB
    E3 --> RB
    E4 --> RB
    E5 --> RB
    E6 --> RB
```

Five merchants accepting at once yields exactly one `ACCEPTED` and four
`409 ORDER_ALREADY_ASSIGNED` — that is the M4 acceptance test.

---

## 6. Timeout sweep

`timeout.service.ts`. **A timeout may return funds to where they started. It may
never advance them to someone's benefit.**

```mermaid
flowchart TD
    SW(["sweep(now)"]) --> Q1["QUOTED orders<br/>past the quote TTL"]
    SW --> Q2["AWAITING_MERCHANT orders<br/>past order.searchWindowSeconds"]
    SW --> Q3["ACCEPTED orders<br/>past order.payerWindowSeconds"]
    SW --> Q4["PAYMENT_SUBMITTED orders<br/>past order.receiverWindowSeconds"]

    Q1 --> EX["EXPIRED<br/>any escrow unwinds to where it came from"]
    Q2 --> EX
    Q3 --> DI["DISPUTED<br/>nothing moves — a human decides"]
    Q4 --> DI

    EX --> T1(["terminal"])
    DI --> T2(["admin queue — §7"])
```

Defaults: quote TTL 90s, merchant search 120s, payer window 15 min, receiver
window 15 min. All admin-configurable. The sweep and the accept path read the
search window from the same place, so a merchant can never accept an order the
sweep has already expired.

---

## 7. Disputes

PRD §6.10, `disputes/resolution.service.ts`. The outcomes are a closed list and
the whole movement is one journal. Super admin only.

```mermaid
flowchart TD
    D(["DISPUTED"]) --> R{"Admin decision"}

    R -- RELEASE --> O1["The settlement that would have happened<br/>escrow splits as §3/§4 describe"]
    R -- REFUND --> O2["Escrow returns in full to where it came from"]
    R -- SPLIT --> O3["Counterparty receives a stated positive amount<br/>the remainder returns"]
    R -- REFUND_WITH_PENALTY --> O4["Escrow returns in full<br/>+ compensation drawn from the merchant's bond"]

    O1 --> C1["order -> COMPLETED<br/>dispute RESOLVED_MERCHANT"]
    O3 --> C2["order -> COMPLETED<br/>dispute RESOLVED_CUSTOMER"]
    O2 --> C3["order -> REFUNDED<br/>dispute RESOLVED_CUSTOMER"]
    O4 --> C3

    O4 -.-> N1["Needs a bond to draw from.<br/>A buying customer posts none (§6.11),<br/>so use REFUND or SPLIT there."]
    C3 -.-> N2["Repeated defaults auto-pause the merchant.<br/>Full forfeiture is never used — a genuine<br/>bank outage would cost a merchant everything<br/>and merchant supply would dry up."]
```

A merchant is **never** penalised for a customer's abandonment. A dispute is
resolved once; a second attempt is refused with the outcome already recorded.

---

## 8. Abandonment control

A customer buying USDT has an empty wallet by definition, so they cannot post a
bond. Limits do the work instead (`abandonment.service.ts`).

```mermaid
flowchart TD
    B(["Customer confirms a BUY order"]) --> C1{"Open buy orders<br/>< abandonment.concurrentBuyOrderCap?"}
    C1 -- no --> X1["refused — the cap, named in the message"]
    C1 -- yes --> C2{"Past the escalating cooldown?"}
    C2 -- no --> X2["refused — cooldown until T, named"]
    C2 -- yes --> OK["order opens"]

    OK -.-> W["Walk-away tracking:<br/>EXPIRED after a match, or DISPUTED<br/>with no payment reference against it"]
    W -.-> C2
```

Cooldown is `base × 2^(steps − 1)`, base 300s. A buy order that reached
`DISPUTED` **with** a payment reference is the merchant failing to confirm money
that was sent — not the customer walking away — so it never counts against them.

---

## 9. Where the money sits

```mermaid
flowchart LR
    subgraph Customer
      CA["Available"] --> CL["Locked"]
    end
    subgraph Merchant
      MA["Available"] --> MB["Bonded"]
      MA --> ML["Locked"]
    end
    subgraph Platform
      PR["Revenue"]
    end

    CL -- "SELL settle" --> MA
    CL -- "SELL settle" --> PR
    MB -- "SELL settle (release)" --> MA
    ML -- "BUY settle" --> CA
    ML -- "BUY settle (fee)" --> PR
    CL -- "EXPIRED / REFUND" --> CA
    ML -- "REFUND" --> MA
    MB -- "REFUND_WITH_PENALTY" --> PR
```

Every arrow is a balanced double-entry journal. Nothing writes a balance column
directly, including an admin correction (PRD §5).
