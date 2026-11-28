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
