/**
 * Tops up an existing account with test USDT, through the real deposit path.
 *
 * Run:  npm run fund:accounts --workspace api -- <email> [amount]
 *       npm run fund:accounts --workspace api            (every account that
 *                                                         has an address)
 *
 * `demo:seed` funds the two accounts it creates and nothing else, so an
 * account made any other way — `seed:accounts`, or a sign-up through the UI —
 * starts at zero and has no way to get off it. This is that missing step, and
 * nothing more: it sends the stand-in BEP-20 from the gas wallet to the
 * account's own derived deposit address and stops there.
 *
 * **It writes no balance and posts no journal.** The deposit watcher credits
 * the transfer at 15 confirmations like any other deposit, which is the only
 * path into the ledger (PRD §5 rule 1, §8.2). If `JOBS_ENABLED` is not true
 * the money sits on chain uncredited, exactly as a real deposit would.
 *
 * Local databases only: it spends from the gas wallet, and a script that
 * hands out money should not be pointable at anything shared.
 */
import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
loadEnv({ path: resolve(__dirname, '..', '.env') });

import { Pool } from 'pg';
import {
  createPublicClient,
  createWalletClient,
  formatUnits,
  http as viemHttp,
  parseAbiItem,
  parseUnits,
} from 'viem';
import { bscTestnet } from 'viem/chains';
import { chainConfigFrom } from '../src/chain/chain.config';
import { gasAccount } from '../src/chain/derivation';

const DEFAULT_AMOUNT = '150';
const TRANSFER = parseAbiItem(
  'function transfer(address to, uint256 value) returns (bool)',
);
const BALANCE_OF = parseAbiItem(
  'function balanceOf(address owner) view returns (uint256)',
);

interface Target {
  email: string;
  address: `0x${string}`;
}

/**
 * The address the watcher is actually looking at. Derived on the account's
 * first visit to the deposit screen, so an account that has never opened it
 * has nothing to send to — and sending to a guessed address would put real
 * tokens somewhere nothing watches.
 */
async function targets(pool: Pool, email?: string): Promise<Target[]> {
  const { rows } = await pool.query<{ email: string; address: string }>(
    `SELECT u.email, wa.address
       FROM wallet_address wa
       JOIN wallet_account acc ON acc.id = wa.account_id
       JOIN wallet w ON w.id = acc.wallet_id
       JOIN "user" u ON u.id = w.user_id
      ${email ? 'WHERE lower(u.email) = lower($1)' : ''}
      ORDER BY wa.derivation_index`,
    email ? [email] : [],
  );
  return rows.map((row) => ({
    email: row.email,
    address: row.address as `0x${string}`,
  }));
}

async function main(): Promise<void> {
  const [email, amountArg] = process.argv.slice(2);
  const amount = amountArg ?? DEFAULT_AMOUNT;
  if (!/^\d+(\.\d+)?$/.test(amount)) {
    throw new Error(`Amount must be a plain decimal. Got "${amount}".`);
  }

  const databaseUrl = process.env.DATABASE_URL ?? '';
  if (!/@(localhost|127\.0\.0\.1|db)[:/]/.test(databaseUrl)) {
    throw new Error(
      'This script spends from the gas wallet, so it runs against a local database only.',
    );
  }

  const cfg = chainConfigFrom();
  const usdt = cfg.usdtAddress as `0x${string}`;
  if (!usdt) throw new Error('USDT_CONTRACT_ADDRESS is not set.');

  const pool = new Pool({ connectionString: databaseUrl });
  const faucet = gasAccount(process.env.BSC_HD_SEED ?? '');
  const pub = createPublicClient({
    chain: bscTestnet,
    transport: viemHttp(cfg.httpUrl),
  });
  const wallet = createWalletClient({
    account: faucet,
    chain: bscTestnet,
    transport: viemHttp(cfg.httpUrl),
  });

  try {
    const found = await targets(pool, email);
    if (found.length === 0) {
      throw new Error(
        email
          ? `${email} has no deposit address yet. Sign in as them and open the deposit screen once — the address is derived there.`
          : 'No account has a deposit address yet. Sign in and open the deposit screen once.',
      );
    }

    const held = await pub.readContract({
      address: usdt,
      abi: [BALANCE_OF],
      functionName: 'balanceOf',
      args: [faucet.address],
    });
    const needed = parseUnits(amount, 18) * BigInt(found.length);
    if (held < needed) {
      throw new Error(
        `The gas wallet holds ${formatUnits(held, 18)} test USDT and this would send ${formatUnits(needed, 18)}. Mint more with chain:deploy-token, or send less.`,
      );
    }

    console.log(`\nFaucet ${faucet.address} → ${amount} test USDT each\n`);
    for (const target of found) {
      const hash = await wallet.writeContract({
        account: faucet,
        chain: bscTestnet,
        address: usdt,
        abi: [TRANSFER],
        functionName: 'transfer',
        args: [target.address, parseUnits(amount, 18)],
      });
      await pub.waitForTransactionReceipt({ hash });
      console.log(`  ${target.email.padEnd(26)} ${target.address}  ${hash}`);
    }

    console.log(
      `\nThe watcher credits these after 15 confirmations, and only with JOBS_ENABLED=true.` +
        `\nNothing here wrote a balance — the ledger is still the only truth.\n`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
