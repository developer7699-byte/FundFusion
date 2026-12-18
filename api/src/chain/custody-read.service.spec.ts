import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { PostingService } from '../ledger/posting.service';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { fixedSettings } from '../settings/platform-settings';
import type { ChainClient, TransferLog } from './chain.types';
import { CustodyReadService } from './custody-read.service';
import { ReconciliationService } from './reconciliation.service';
import type { Signer } from './signer';

const NETWORK = 'BSC_TESTNET';
const TOKEN = '0x1111111111111111111111111111111111111111';
const HOT = '0x356545e8Cc9aB65B7f6BA2B761653CeA86a8317A';
const GAS = '0x992Bcd12E8a8b191c77F142A9e89d02E1B9bE5a1';
const DEPOSIT = '0x4b7877dD11Ef2d15297Cb0a013F8513d8D9EBf3C';

class FakeChain implements ChainClient {
  token = new Map<string, string>();
  native = new Map<string, string>();
  reads: string[] = [];

  assertNetwork(): Promise<void> {
    return Promise.resolve();
  }
  finalizedBlockNumber(): Promise<bigint> {
    return Promise.resolve(100n);
  }
  transferLogs(): Promise<TransferLog[]> {
    return Promise.resolve([]);
  }
  nativeBalance(address: string): Promise<string> {
    this.reads.push(`native:${address.toLowerCase()}`);
    return Promise.resolve(this.native.get(address.toLowerCase()) ?? '0');
  }
  tokenBalance(_token: string, address: string): Promise<string> {
    this.reads.push(`token:${address.toLowerCase()}`);
    return Promise.resolve(this.token.get(address.toLowerCase()) ?? '0');
  }
}

/** Only the two addresses are read here; nothing in this service signs. */
class FakeSigner implements Signer {
  gasWalletAddress(): string {
    return GAS;
  }
  hotWalletAddress(): string {
    return HOT;
  }
  sendGas(): Promise<string> {
    return Promise.reject(new Error('a read service must never sign'));
  }
  sweepToken(): Promise<string> {
    return Promise.reject(new Error('a read service must never sign'));
  }
  payout(): Promise<string> {
    return Promise.reject(new Error('a read service must never sign'));
  }
}

let t: TestDb;
let accounts: AccountService;
let posting: PostingService;
let chain: FakeChain;
let custody: CustodyReadService;
let accountId: string;

beforeAll(() => {
  t = makeTestDb();
  accounts = new AccountService(t.db);
  posting = new PostingService(t.db, accounts, new BalanceService(t.db));
}, 30000);

beforeEach(async () => {
  await t.reset();
  const asset = await t.pool.query(
    `INSERT INTO asset (symbol, name, decimals, kind)
     VALUES ('USDT', 'Tether USD', 18, 'CRYPTO') RETURNING id`,
  );
  const net = await t.pool.query(
    `INSERT INTO blockchain_network (asset_id, code, name)
     VALUES ($1, $2, 'BSC Testnet') RETURNING id`,
    [(asset.rows[0] as { id: string }).id, NETWORK],
  );
  const userId = await seedUser(t.pool, 'holder@example.test');
  accountId = await accounts.ensureAccount(userId, 'USDT');
  await t.pool.query(
    `INSERT INTO wallet_address (account_id, network_id, address, derivation_index, is_default)
     VALUES ($1, $2, $3, 0, true)`,
    [accountId, (net.rows[0] as { id: string }).id, DEPOSIT],
  );

  chain = new FakeChain();
  chain.token.set(HOT.toLowerCase(), '1200');
  chain.native.set(HOT.toLowerCase(), '0.084');
  chain.native.set(GAS.toLowerCase(), '0.412');

  const settings = fixedSettings();
  custody = new CustodyReadService(
    chain,
    new FakeSigner(),
    new ReconciliationService(t.db, chain, settings, {
      tokenAddress: TOKEN,
      networkCode: NETWORK,
      hotWalletAddress: HOT,
    }),
    settings,
    { tokenAddress: TOKEN, networkCode: NETWORK },
  );
});

afterAll(async () => {
  await t.close();
});

async function credit(amount: string, key = 'dep-1') {
  await posting.post({
    idempotencyKey: key,
    memo: 'deposit',
    lines: [
      {
        accountId,
        accountType: 'AVAILABLE',
        direction: 'CREDIT',
        amount,
        assetSymbol: 'USDT',
      },
      {
        accountType: 'EXTERNAL',
        direction: 'DEBIT',
        amount,
        assetSymbol: 'USDT',
      },
    ],
  });
}

describe('what a super admin can see of custody', () => {
  it('reports both wallets, the thresholds and the reconciliation state', async () => {
    await credit('1200');

    const report = await custody.read();

    expect(report.configured).toBe(true);
    expect(report.networkCode).toBe(NETWORK);
    expect(report.hot).toEqual({
      address: HOT,
      usdt: '1200.000000000000000000',
      bnb: '0.084000000000000000',
    });
    expect(report.gas).toEqual({
      address: GAS,
      bnb: '0.412000000000000000',
    });
    expect(report.thresholds.gasFloorBnb).toBe('0.05');
    expect(report.thresholds.gasTopUpBnb).toBe('0.002');
    expect(report.thresholds.sweepThresholdUsdt).toBe('10');
    expect(report.reconciliation.clean).toBe(true);
  });

  /** PRD §5.1: money crosses the boundary as strings, never as a number. */
  it('returns every money figure as a string', async () => {
    const report = await custody.read();

    for (const value of [
      report.hot.usdt,
      report.hot.bnb,
      report.gas.bnb,
      report.thresholds.gasFloorBnb,
      report.thresholds.gasTopUpBnb,
      report.thresholds.sweepThresholdUsdt,
      report.reconciliation.ledgerUsdt,
      report.reconciliation.onChainUsdt,
      report.reconciliation.drift,
      report.reconciliation.tolerance,
    ]) {
      expect(typeof value).toBe('string');
    }
  });

  /**
   * The screen marks a low gas wallet against the same number the sweeper
   * refuses at. A threshold chosen in CSS would drift from the one that
   * actually halts sweeping (PRD §8.3).
   */
  it('takes its thresholds from the settings, not from constants', async () => {
    const settings = fixedSettings({ 'wallet.gasFloorBnb': '0.25' });
    const configured = new CustodyReadService(
      chain,
      new FakeSigner(),
      new ReconciliationService(t.db, chain, settings, {
        tokenAddress: TOKEN,
        networkCode: NETWORK,
        hotWalletAddress: HOT,
      }),
      settings,
      { tokenAddress: TOKEN, networkCode: NETWORK },
    );

    expect((await configured.read()).thresholds.gasFloorBnb).toBe('0.25');
  });

  /** The drift figure is the server's answer, not something the browser works out. */
  it('reports the drift and the clean state the server computed', async () => {
    await credit('1000');

    const report = await custody.read();

    expect(report.reconciliation.onChainUsdt).toBe('1200.000000000000000000');
    expect(report.reconciliation.ledgerUsdt).toBe('1000.000000000000000000');
    expect(report.reconciliation.drift).toBe('200.000000000000000000');
    expect(report.reconciliation.clean).toBe(false);
  });

  it('reads the hot wallet token balance and both native balances', async () => {
    await custody.read();

    expect(chain.reads).toEqual(
      expect.arrayContaining([
        `token:${HOT.toLowerCase()}`,
        `native:${HOT.toLowerCase()}`,
        `native:${GAS.toLowerCase()}`,
      ]),
    );
  });
});
