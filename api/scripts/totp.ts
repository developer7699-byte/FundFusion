/**
 * Print the current authenticator code for a seeded account.
 *
 * Every withdrawal wants a fresh TOTP (PRD §9.1) and the demo accounts have no
 * phone to read one off. The secret is already in the database; this reads it
 * and runs the same `totpCode` the API verifies with, so a manual testnet pass
 * does not need an enrolled device.
 *
 * Dev utility. It prints a live second factor, so it only runs against a
 * non-production database.
 *
 *   npm run totp --workspace api -- customer@demo.test
 *   npm run totp --workspace api                        # every enrolled account
 */
import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
loadEnv({ path: resolve(__dirname, '..', '.env') });

import { Pool } from 'pg';
import { timeCounter, totpCode } from '../src/auth/v1/totp';

const STEP_SECONDS = 30;

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'Refusing to print second factors against a production database.',
    );
  }

  const wanted = process.argv.slice(2);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });

  const { rows } = await pool.query<{ email: string; mfa_secret: string }>(
    `SELECT email, mfa_secret FROM "user"
      WHERE mfa_secret IS NOT NULL
        AND ($1::text[] IS NULL OR email = ANY($1))
      ORDER BY email`,
    [wanted.length ? wanted : null],
  );

  if (!rows.length) {
    const who = wanted.length ? wanted.join(', ') : 'any account';
    throw new Error(`No enrolled authenticator found for ${who}.`);
  }

  const now = Date.now();
  const expiresIn = STEP_SECONDS - (Math.floor(now / 1000) % STEP_SECONDS);

  for (const row of rows) {
    const code = totpCode(row.mfa_secret, timeCounter(now));
    console.log(`${code}  ${row.email}`);
  }
  console.log(`\nGood for ${expiresIn}s.`);

  await pool.end();
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
