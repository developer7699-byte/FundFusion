import { AccountService, DRIZZLE } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { PostingService } from '../ledger/posting.service';
import {
  makeTestDb,
  seedAsset,
  seedUser,
  type TestDb,
} from '../ledger/test-db';
import { ActivityService } from '../wallet/v1/activity.service';
import { PaymentMethodService } from '../payment/payment-method.service';
import { AuditService } from '../audit/audit.service';
import { NotificationController } from '../notifications/notification.controller';

/**
 * The wire contract: every read shape a panel renders carries `displayId`
 * beside `id`, with the prefix of the entity it names.
 *
 * Kept in one place rather than scattered across six specs because what is
 * under test is one decision — the server owns the value, so a notification,
 * a receipt and a screen all say the same string (round 1, Q3).
 */
const CODE = /^[A-Z]{3}[0-9A-HJKMNP-TV-Z]{10}$/;

let t: TestDb;
let accounts: AccountService;
let posting: PostingService;
let activity: ActivityService;
let methods: PaymentMethodService;
let notifications: NotificationController;
let userId: string;

beforeAll(() => {
  t = makeTestDb();
  accounts = new AccountService(t.db);
  posting = new PostingService(t.db, accounts, new BalanceService(t.db));
  activity = new ActivityService(t.db);
  methods = new PaymentMethodService(t.db, new AuditService(t.db));
  notifications = new NotificationController(t.db);
}, 30000);

beforeEach(async () => {
  await t.reset();
  await seedAsset(t.pool);
  userId = await seedUser(t.pool, 'surfaces@example.test');
});

afterAll(async () => {
  await t.close();
});

describe('display ids on the customer read shapes', () => {
  it('gives a wallet activity row the journal TXN code, not the entry id', async () => {
    const accountId = await accounts.ensureAccount(userId, 'USDT');
    await posting.post({
      idempotencyKey: 'surf-dep-1',
      memo: 'deposit',
      lines: [
        { accountId, accountType: 'AVAILABLE', direction: 'CREDIT', amount: '100', assetSymbol: 'USDT' },
        { accountType: 'EXTERNAL', direction: 'DEBIT', amount: '100', assetSymbol: 'USDT' },
      ],
    });

    const [row] = await activity.forUser(userId);

    // A ledger entry is one leg of a journal. "That transaction" means the
    // journal, and ledger_entry carries no column of its own.
    expect(row.displayId).toMatch(CODE);
    expect(row.displayId.startsWith('TXN')).toBe(true);
    expect(row.displayId).not.toBe(row.id);
  });

  it('gives a payout destination a PAY code', async () => {
    const view = await methods.add(userId, {
      type: 'UPI',
      label: 'Primary',
      holderName: 'Test Holder',
      upiVpa: 'test@upi',
    });

    expect(view.displayId).toMatch(CODE);
    expect(view.displayId.startsWith('PAY')).toBe(true);
  });

  it('gives a notification an NTF code', async () => {
    await t.pool.query(
      `INSERT INTO notification (user_id, type, title, body)
       VALUES ($1, 'SETTLEMENT', 'Test', 'Body')`,
      [userId],
    );

    // Through the controller, which is what the bell actually renders — a raw
    // schema select would pass on the column alone and prove nothing about the
    // projection this task changed.
    const res = await notifications.list({ sub: userId } as never);
    const [row] = (res as { data: { rows: { displayId: string }[] } }).data.rows;

    expect(row.displayId).toMatch(CODE);
    expect(row.displayId.startsWith('NTF')).toBe(true);
  });
});
