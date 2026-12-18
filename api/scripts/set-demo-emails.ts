/**
 * Point the seeded demo accounts at mailboxes you can actually read, so the
 * sign-in OTP can be tested end to end against the real provider.
 *
 *   npm run demo:emails --workspace api -- \
 *     customer@you.com merchant@you.com admin@you.com
 *
 * Three addresses, in that order, because `user.email` is unique and the
 * accounts must stay distinct people.
 *
 * Accounts are matched by `display_name`, not by their current email, so the
 * script is re-runnable: run it again with different addresses and the same
 * three rows move.
 */
import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
loadEnv({ path: resolve(__dirname, '..', '.env') });

import { Pool } from 'pg';
import { refuseIfNotLocal } from './local-db';

const LABELS = ['customer', 'merchant', 'admin'] as const;

const USAGE =
  'Give one address per account, in order:\n' +
  '  npm run demo:emails --workspace api -- ' +
  LABELS.map((l) => `${l}@you.com`).join(' ');

function readAddresses(argv: string[]): string[] {
  const given = argv.slice(2).map((a) => a.trim().toLowerCase());
  if (given.length !== LABELS.length) {
    throw new Error(
      `Expected ${LABELS.length} addresses, got ${given.length}.\n${USAGE}`,
    );
  }
  for (const address of given) {
    if (!/^[^\s@][^\s@]*@[^\s@.]+\.[^\s@]+$/.test(address)) {
      throw new Error(`"${address}" does not look like an email address.`);
    }
  }
  // The unique index would catch this as a constraint violation halfway
  // through, leaving one account moved and two not. Say it before writing.
  const seen = new Set(given);
  if (seen.size !== given.length) {
    throw new Error(
      'The three addresses must differ — `user.email` is unique, so two ' +
        'accounts cannot share one.',
    );
  }
  return given;
}

/**
 * Three things make a code arrive in a real inbox, and all three are quiet
 * when they are wrong — so say so here rather than let a silent test pass.
 */
function warnAboutDelivery(env = process.env): void {
  const note: string[] = [];
  if (env.OTP_STATIC_DEV?.trim()) {
    note.push(
      `OTP_STATIC_DEV is set to "${env.OTP_STATIC_DEV.trim()}", so every code is that\n` +
        '  fixed value AND a delivery failure is swallowed to keep dev login working.\n' +
        '  Comment it out in api/.env and restart the API, or this test proves nothing.',
    );
  }
  if (!env.RESEND_API_KEY?.trim()) {
    note.push(
      'RESEND_API_KEY is not set, so codes are written to the API log and no mail\n' +
        '  leaves the process.',
    );
  } else if (!env.MAIL_FROM?.trim()) {
    note.push(
      'MAIL_FROM is not set, so mail goes out as onboarding@resend.dev. Resend\n' +
        '  delivers that only to the address owning the API key and refuses every\n' +
        '  other recipient. Verify your domain and set MAIL_FROM.',
    );
  }
  if (note.length === 0) return;
  console.log('\n⚠  Codes will not reach those inboxes yet:\n');
  for (const line of note) console.log(`  • ${line}\n`);
}

async function main() {
  const addresses = readAddresses(process.argv);
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set.');
  refuseIfNotLocal(
    databaseUrl,
    'demo:emails points real mailboxes at accounts whose password is published.',
  );

  const pool = new Pool({ connectionString: databaseUrl });
  try {
    console.log('');
    for (const [i, label] of LABELS.entries()) {
      const res = await pool.query(
        `UPDATE "user" SET email = $1 WHERE display_name = $2`,
        [addresses[i], label],
      );
      const found = res.rowCount !== 0;
      console.log(
        `  ${label.padEnd(9)} ${
          found
            ? addresses[i]
            : 'no account — run seed:accounts first, skipping'
        }`,
      );
    }

    warnAboutDelivery();
    console.log(
      'Sign in with those addresses and the published demo password. The code\n' +
        'is mailed to the address you signed in with.\n',
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
