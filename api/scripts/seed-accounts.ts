/**
 * Three sign-in-ready accounts for clicking the v1 UI by hand:
 *   - customer  (CUSTOMER role — the default)
 *   - merchant  (MERCHANT role + an open desk)
 *   - admin     (SUPER_ADMIN role — sees the admin screens)
 *
 * Run (API must be up):  npm run seed:accounts --workspace api
 *
 * Speaks only HTTP for the things the UI does (register, verify, MFA, open a
 * desk) and touches the DB only for the SUPER_ADMIN role, which has no UI/API
 * path. It does NOT fund wallets — deposit USDT from MetaMask in the UI.
 *
 * Fixed, printed credentials, so it refuses to run against a non-local DB.
 */
import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
loadEnv({ path: resolve(__dirname, '..', '.env') });

import { Pool } from 'pg';
import { timeCounter, totpCode } from '../src/auth/v1/totp';

const API = process.env.SPINE_API ?? 'http://localhost:3001/api/v1';
const EMAIL_CODE = process.env.OTP_STATIC_DEV ?? '246810';
const PASSWORD = 'Example!Demo1';

interface Party {
  label: string;
  email: string;
  userId: string;
  token: string;
  secret: string;
  note: string;
}

async function call<T>(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${API}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const body = (await res.json().catch(() => ({}))) as {
    success?: boolean;
    data?: T;
    error?: { message: string };
    message?: string;
  };
  if (!res.ok || body.success === false) {
    const why = body.error?.message ?? body.message ?? res.statusText;
    throw new Error(
      `${options.method ?? 'GET'} ${path} → ${res.status}: ${why}`,
    );
  }
  return body.data as T;
}

function refuseIfNotLocal(url: string): void {
  const host = new URL(url).hostname;
  if (!['localhost', '127.0.0.1', '::1', 'postgres'].includes(host)) {
    throw new Error(
      `seed:accounts creates accounts with the published password "${PASSWORD}". ` +
        `It refuses to run against ${host}. Point DATABASE_URL at a local database.`,
    );
  }
}

async function signUp(label: string): Promise<Party> {
  const email = `${label}@demo.test`;
  const registered = await call<{ userId: string }>('/auth/register', {
    method: 'POST',
    body: { email, password: PASSWORD, displayName: label },
  });
  const session = await call<{ accessToken: string }>('/auth/register/verify', {
    method: 'POST',
    body: { email, code: EMAIL_CODE },
  });
  const token = session.accessToken;

  const begun = await call<{ secret: string }>('/auth/mfa/begin', {
    method: 'POST',
    token,
  });
  await call('/auth/mfa/confirm', {
    method: 'POST',
    token,
    body: { code: totpCode(begun.secret, timeCounter(Date.now())) },
  });

  return {
    label,
    email,
    userId: registered.userId,
    token,
    secret: begun.secret,
    note: 'CUSTOMER',
  };
}

/** SUPER_ADMIN is a role, not a capability — no UI/API path, so set it in the DB. */
async function grantRole(
  pool: Pool,
  userId: string,
  roleName: string,
): Promise<void> {
  const res = await pool.query(
    `INSERT INTO user_role (user_id, role_id)
     SELECT $1, id FROM role WHERE name = $2
     ON CONFLICT DO NOTHING`,
    [userId, roleName],
  );
  if (res.rowCount === 0) {
    const check = await pool.query(`SELECT 1 FROM role WHERE name = $1`, [
      roleName,
    ]);
    if (check.rowCount === 0) {
      throw new Error(
        `Role ${roleName} does not exist — run /admin/seed first (ALLOW_SEED=true).`,
      );
    }
  }
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set.');
  refuseIfNotLocal(databaseUrl);
  if (!process.env.OTP_STATIC_DEV?.trim()) {
    throw new Error(
      'OTP_STATIC_DEV is not set, so the API mails random codes this script cannot read. ' +
        'Set OTP_STATIC_DEV=246810 in api/.env and restart the API.',
    );
  }

  const pool = new Pool({ connectionString: databaseUrl });

  // Fixed credentials → a re-run collides with itself. Wipe all accounts and
  // the data that hangs off them (wallets, ledger, orders, quotes, disputes),
  // keeping the role/capability/settings bootstrap. Safe because the local-only
  // check above guarantees this is a throwaway dev database.
  await pool.query('TRUNCATE TABLE "user" CASCADE');

  // Bootstrap roles/capabilities (idempotent). Needs ALLOW_SEED=true.
  await call('/admin/seed', { method: 'POST' });

  console.log('\n── Creating three accounts, each with an authenticator');
  const customer = await signUp('customer');

  const merchant = await signUp('merchant');
  await call('/p2p/merchant/desk', {
    method: 'POST',
    token: merchant.token,
    body: { deskName: 'Demo Desk' },
  });
  merchant.note = 'MERCHANT (+ desk "Demo Desk")';

  const admin = await signUp('admin');
  await grantRole(pool, admin.userId, 'SUPER_ADMIN');
  admin.note = 'SUPER_ADMIN';

  console.log(
    '\n── Sign in at the web app (each in its own browser profile)\n',
  );
  for (const p of [customer, merchant, admin]) {
    console.log(`  ${p.label.toUpperCase()}  — ${p.note}`);
    console.log(`    email          ${p.email}`);
    console.log(`    password       ${PASSWORD}`);
    console.log(`    email OTP      ${EMAIL_CODE}`);
    console.log(`    TOTP secret    ${p.secret}`);
    console.log('');
  }
  console.log(
    'Add each TOTP secret to an authenticator app to pass the money gate.',
  );
  console.log(
    'Fund the customer and merchant wallets by depositing USDT from MetaMask',
  );
  console.log(
    "to each account's Wallet → Deposit address (the watcher credits on finality).\n",
  );

  await pool.end();
}

main().catch((error: unknown) => {
  if (error instanceof AggregateError) {
    const details = error.errors
      .map((e) => {
        if (e instanceof Error) {
          const code = 'code' in e && e.code ? ` [${String(e.code)}]` : '';
          return `${e.message || e.name}${code}`;
        }
        return String(e);
      })
      .join(' | ');
    console.error(error.message ? `${error.message}: ${details}` : details);
  } else if (error instanceof Error) {
    const code = 'code' in error && error.code ? ` [${String(error.code)}]` : '';
    const cause =
      error.cause instanceof Error ? ` (cause: ${error.cause.message})` : '';
    console.error(`${error.message || error.name}${code}${cause}`);
  } else {
    console.error(error);
  }
  process.exit(1);
});
