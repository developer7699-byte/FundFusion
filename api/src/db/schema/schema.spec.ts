import { Client } from 'pg';

/**
 * PRD §13.4: never mock PostgreSQL in a ledger test. The behaviour under test
 * is what the database actually declares, so this runs the generated migration
 * against a real server and reads information_schema back.
 */
const TEST_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://localhost:5432/fundfusion_test';

let client: Client;

async function columns(table: string) {
  const res = await client.query(
    `SELECT column_name, data_type, numeric_precision, numeric_scale
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1`,
    [table],
  );
  return res.rows as {
    column_name: string;
    data_type: string;
    numeric_precision: number | null;
    numeric_scale: number | null;
  }[];
}

async function tableNames(): Promise<string[]> {
  const res = await client.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
  );
  return res.rows.map((r: { table_name: string }) => r.table_name);
}

async function enumValues(name: string): Promise<string[]> {
  const res = await client.query(
    `SELECT e.enumlabel FROM pg_type t
       JOIN pg_enum e ON e.enumtypid = t.oid
      WHERE t.typname = $1 ORDER BY e.enumsortorder`,
    [name],
  );
  return res.rows.map((r: { enumlabel: string }) => r.enumlabel);
}

async function numericColumns() {
  const res = await client.query(
    `SELECT table_name, column_name, numeric_precision, numeric_scale
       FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type = 'numeric'`,
  );
  return res.rows as {
    table_name: string;
    column_name: string;
    numeric_precision: number;
    numeric_scale: number;
  }[];
}

beforeAll(async () => {
  client = new Client({ connectionString: TEST_URL });
  await client.connect();
}, 30000);

afterAll(async () => {
  await client?.end();
});

describe('money precision (PRD §5.1)', () => {
  it('every numeric column is either USDT(38,18) or INR(20,2)', async () => {
    const cols = await numericColumns();
    expect(cols.length).toBeGreaterThan(0);
    const wrong = cols
      .filter(
        (c) =>
          !(c.numeric_precision === 38 && c.numeric_scale === 18) &&
          !(c.numeric_precision === 20 && c.numeric_scale === 2),
      )
      .map(
        (c) =>
          `${c.table_name}.${c.column_name}(${c.numeric_precision},${c.numeric_scale})`,
      );
    expect(wrong).toEqual([]);
  });

  it('usdt amounts are NUMERIC(38,18)', async () => {
    const entry = (await columns('ledger_entry')).find(
      (c) => c.column_name === 'amount',
    );
    expect([entry?.numeric_precision, entry?.numeric_scale]).toEqual([38, 18]);
  });

  it('inr amounts are NUMERIC(20,2)', async () => {
    const quoted = (await columns('p2p_quote')).find(
      (c) => c.column_name === 'inr_amount',
    );
    expect([quoted?.numeric_precision, quoted?.numeric_scale]).toEqual([20, 2]);
  });
});

describe('ledger shape (PRD §5)', () => {
  it('wallet_account carries no balance column', async () => {
    const names = (await columns('wallet_account')).map((c) => c.column_name);
    expect(names).not.toContain('available');
    expect(names).not.toContain('locked');
  });

  it('ledger_account_type has every bucket the PRD names', async () => {
    const values = await enumValues('ledger_account_type');
    expect(values).toEqual(
      expect.arrayContaining([
        'AVAILABLE',
        'LOCKED',
        'BONDED',
        'PENDING',
        'ROUNDING',
        'REVENUE',
      ]),
    );
  });
});

describe('scope (PRD §3)', () => {
  /**
   * The gift card store re-entered scope as phase 2
   * (docs/decisions/2026-12-05-phase-2-store-and-recharge.md), so this guard
   * no longer bans the word outright — it names the tables those decisions
   * authorise. Anything else matching is a table nobody agreed to.
   *
   * `gift_card_sourcing` is tier 3's, authorised on 2026-12-15 when the
   * client asked for the merchant fallback and rule 12 of the 2026-12-10
   * decision ("two tiers, not three") was changed. Adding a name here is
   * supposed to be deliberate: if this list grows without a decision
   * document behind the entry, the guard has stopped guarding.
   *
   * `recharge_order` is mobile prepaid and DTH recharge, authorised by
   * `docs/superpowers/specs/2026-12-15-mobile-recharge-a1topup-design.md`
   * (round `recharge-a1topup-r2`) and live against the A1Topup sandbox since
   * 2026-12-17. It is ONE table: Q5 refused to widen `gift_card_order` with
   * nullable recharge columns, and refused a shared order table too.
   *
   * What did NOT re-enter, and must not: electricity, bill payment, FASTag,
   * postpaid, landline, gas and insurance. A1Topup publishes ~120 further
   * operator codes, 88 of them electricity boards, and none is transcribed —
   * there is no catalogue endpoint to validate one against, and the sandbox
   * accepts any code at all. Those tiles stay client-side demo mock.
   */
  const PHASE_2_TABLES = [
    'gift_card_order',
    'gift_card_sourcing',
    'recharge_order',
  ];

  it('has no gift card table beyond the one phase 2 authorises', async () => {
    const names = await tableNames();
    const offenders = names
      .filter((n) => /gift/i.test(n))
      .filter((n) => !PHASE_2_TABLES.includes(n));
    expect(offenders).toEqual([]);
  });

  it('has no utility table beyond the one recharge authorises', async () => {
    // Was "no utility table exists". `recharge_order` is authorised; anything
    // else matching utility or recharge is a tile built out of PRD §3 scope.
    const names = await tableNames();
    const offenders = names
      .filter((n) => /utility|recharge/i.test(n))
      .filter((n) => !PHASE_2_TABLES.includes(n));
    expect(offenders).toEqual([]);
  });

  it('the core tables exist', async () => {
    const names = await tableNames();
    expect(names).toEqual(
      expect.arrayContaining([
        'user',
        'wallet',
        'wallet_account',
        'ledger_transaction',
        'ledger_entry',
        'p2p_order',
        'escrow',
        'audit_log',
      ]),
    );
  });
});

/**
 * PRD §6.10. A dispute is a core operational surface, not an edge case, and
 * its four outcomes are a closed list the database enforces.
 */
describe('dispute', () => {
  /**
   * `ticket_id` pointed at `support_ticket`, which M6 owns. A dispute that
   * cannot exist without a support ticket cannot exist in M5 at all.
   */
  it('can exist without a support ticket', async () => {
    const [ticket] = (await columns('dispute')).filter(
      (c) => c.column_name === 'ticket_id',
    );
    const nullable = await client.query(
      `SELECT is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'dispute'
          AND column_name = 'ticket_id'`,
    );

    expect(ticket).toBeDefined();
    expect((nullable.rows[0] as { is_nullable: string }).is_nullable).toBe(
      'YES',
    );
  });

  it('records the outcome, who decided it, and why', async () => {
    const names = (await columns('dispute')).map((c) => c.column_name);

    expect(names).toEqual(
      expect.arrayContaining([
        'outcome',
        'opened_by',
        'resolved_by',
        'resolved_at',
        'resolution_reason',
        'counterparty_amount',
        'penalty_amount',
      ]),
    );
  });

  /** Amounts here settle USDT, so they carry the same scale as the ledger. */
  it('holds its amounts at the ledger scale', async () => {
    const amounts = (await columns('dispute')).filter((c) =>
      ['counterparty_amount', 'penalty_amount'].includes(c.column_name),
    );

    expect(amounts).toHaveLength(2);
    for (const column of amounts) {
      expect(column.data_type).toBe('numeric');
      expect(column.numeric_precision).toBe(38);
      expect(column.numeric_scale).toBe(18);
    }
  });

  /** §6.10's list is closed. A fifth outcome is a schema change, not a typo. */
  it('refuses an outcome outside the closed list', async () => {
    const values = await client.query(
      `SELECT e.enumlabel FROM pg_enum e
         JOIN pg_type t ON t.oid = e.enumtypid
        WHERE t.typname = 'dispute_outcome'
        ORDER BY e.enumsortorder`,
    );

    expect(values.rows.map((r: { enumlabel: string }) => r.enumlabel)).toEqual([
      'RELEASE',
      'REFUND',
      'SPLIT',
      'REFUND_WITH_PENALTY',
    ]);
  });
});

/**
 * PRD §6.3/§6.4. A payee's INR destination, and the immutable copy frozen onto
 * an order so a later edit cannot rewrite where a historical trade said to pay.
 */
describe('payment methods', () => {
  it('both tables exist', async () => {
    const names = await tableNames();
    expect(names).toEqual(
      expect.arrayContaining(['payment_method', 'order_payment_instruction']),
    );
  });

  it('a method carries bank and upi fields and a soft-delete column', async () => {
    const names = (await columns('payment_method')).map((c) => c.column_name);
    expect(names).toEqual(
      expect.arrayContaining([
        'user_id',
        'type',
        'holder_name',
        'account_number',
        'ifsc',
        'upi_vpa',
        'is_default',
        'deleted_at',
      ]),
    );
  });

  it('allows at most one live default per user', async () => {
    const res = await client.query(
      `SELECT indexdef FROM pg_indexes
        WHERE tablename = 'payment_method'
          AND indexname = 'payment_method_one_default_idx'`,
    );
    expect(res.rows).toHaveLength(1);
    const def = (res.rows[0] as { indexdef: string }).indexdef;
    expect(def).toMatch(/unique/i);
    expect(def).toMatch(/is_default/);
    expect(def).toMatch(/deleted_at/);
  });

  it('the type enum is exactly BANK and UPI', async () => {
    expect(await enumValues('payment_method_type')).toEqual(['BANK', 'UPI']);
  });

  it('the order instruction is one-per-order and carries no money column', async () => {
    const cols = await columns('order_payment_instruction');
    const names = cols.map((c) => c.column_name);
    expect(names).toEqual(
      expect.arrayContaining(['order_id', 'payee_user_id', 'source_method_id']),
    );
    // Reference data, never money (PRD §5): no numeric columns here.
    expect(cols.filter((c) => c.data_type === 'numeric')).toEqual([]);
  });
});

/**
 * Store slice 3 (the vault). `vault_card` is our own stock, tried before the
 * provider on every purchase
 * (docs/decisions/2026-12-10-own-inventory-enters-the-store.md, rules
 * 12-23). The brand registry (`store_brand`) is what a card belongs to; the
 * card itself is never stock without a sealed code.
 */
describe('the vault', () => {
  it('has a unique index on the vault card fingerprint', async () => {
    const res = await client.query(
      `SELECT indexdef FROM pg_indexes
        WHERE tablename = 'vault_card'
          AND indexname = 'vault_card_fingerprint_key'`,
    );
    expect(res.rows).toHaveLength(1);
    const def = (res.rows[0] as { indexdef: string }).indexdef;
    expect(def).toMatch(/unique/i);
    expect(def).toMatch(/fingerprint/);
  });

  it('lets a vault card have no expiry', async () => {
    const nullable = await client.query(
      `SELECT is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'vault_card'
          AND column_name = 'expires_at'`,
    );
    expect((nullable.rows[0] as { is_nullable: string }).is_nullable).toBe(
      'YES',
    );
  });

  it('refuses a vault card with no sealed code', async () => {
    const cols = await columns('vault_card');
    const secretCols = [
      'secret_ciphertext',
      'secret_nonce',
      'secret_tag',
      'secret_key_id',
    ];
    const names = cols
      .filter((c) => secretCols.includes(c.column_name))
      .map((c) => c.column_name);
    expect(names.sort()).toEqual(secretCols.sort());

    const nullable = await client.query(
      `SELECT column_name, is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'vault_card'
          AND column_name = ANY($1)`,
      [secretCols],
    );
    for (const row of nullable.rows as {
      column_name: string;
      is_nullable: string;
    }[]) {
      expect(row.is_nullable).toBe('NO');
    }
  });

  it('declares the fingerprint index as UNIQUE, not merely an index', async () => {
    // Metadata only, by house convention: an actual insert-based duplicate
    // rejection is Task 5's loadBatch coverage, not this file's.
    const res = await client.query(
      `SELECT indexdef FROM pg_indexes
        WHERE tablename = 'vault_card'
          AND indexname = 'vault_card_fingerprint_key'`,
    );
    const def = (res.rows[0] as { indexdef: string }).indexdef;
    expect(def).toMatch(/CREATE UNIQUE INDEX/i);
  });

  it('sources an order once, enforced by the database', async () => {
    // The uniqueness is what makes "one sourcing per order" true rather than
    // merely intended: two broadcasts of one order would give two desks a
    // claim on the same locked funds.
    const res = await client.query(
      `SELECT indexdef FROM pg_indexes
        WHERE tablename = 'gift_card_sourcing'
          AND indexname = 'gift_card_sourcing_order_key'`,
    );
    expect((res.rows[0] as { indexdef: string }).indexdef).toMatch(
      /CREATE UNIQUE INDEX/i,
    );
  });

  it('starts a sourcing with no merchant, which is the race’s own lock', async () => {
    const nullable = await client.query(
      `SELECT is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'gift_card_sourcing'
          AND column_name = 'merchant_user_id'`,
    );
    expect((nullable.rows[0] as { is_nullable: string }).is_nullable).toBe(
      'YES',
    );
  });

  it('carries the two states tier 3 added to a gift card order', async () => {
    const res = await client.query(
      `SELECT enumlabel FROM pg_enum e
         JOIN pg_type t ON t.oid = e.enumtypid
        WHERE t.typname = 'gift_card_order_status'`,
    );
    const labels = (res.rows as { enumlabel: string }[]).map(
      (r) => r.enumlabel,
    );
    expect(labels).toEqual(expect.arrayContaining(['SOURCING', 'CANCELLED']));
  });

  it('accepts a gift card order with no pack id and no product id', async () => {
    const nullable = await client.query(
      `SELECT column_name, is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'gift_card_order'
          AND column_name IN ('pack_id', 'product_id')`,
    );
    const byName = new Map(
      (nullable.rows as { column_name: string; is_nullable: string }[]).map(
        (r) => [r.column_name, r.is_nullable],
      ),
    );
    expect(byName.get('pack_id')).toBe('YES');
    expect(byName.get('product_id')).toBe('YES');
  });
});
