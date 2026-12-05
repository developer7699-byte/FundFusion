/**
 * Tests read their database URL from `api/.env`, the same file the
 * application uses. Before this existed the suite silently fell back to a
 * hardcoded localhost URL, so it could pass against whatever PostgreSQL
 * happened to be installed on the machine rather than the one the project
 * runs on.
 */
import { config } from 'dotenv';
import { resolve } from 'path';

config({ path: resolve(__dirname, '.env') });

// The seed endpoint is fail-closed (gated on ALLOW_SEED=true). Tests bootstrap
// reference data through it, so enable it for the whole suite unless a test
// deliberately unsets it.
process.env.ALLOW_SEED ??= 'true';

/**
 * No test reaches the live mail provider.
 *
 * `api/.env` carries a real `RESEND_API_KEY`, and `emailSenderFrom()` binds
 * the real sender whenever one is present — so every e2e registration was
 * posting to Resend, and on the shared sender it refused each one and turned
 * a sign-up into a 500. A suite that depends on an external provider is not
 * testing this system, and a suite that can mail a real address is worse
 * than that. The logging sender is the binding for every test run.
 */
// Blanked rather than deleted: Nest's ConfigModule reads `.env` again at
// bootstrap and fills in any key process.env does not already have, so a
// deleted one comes straight back. An empty key binds the logging sender.
process.env.RESEND_API_KEY = '';
