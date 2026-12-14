import { createHmac } from 'crypto';

/**
 * Keyed HMAC-SHA256 fingerprint for a voucher code at rest.
 *
 * `SecretBox` (secret-box.ts) seals a code under AES-256-GCM with a fresh
 * nonce every time, which is exactly what makes GCM sealing safe — and
 * exactly what makes the ciphertext useless for catching a duplicate: the
 * same code sealed twice produces two different ciphertexts, so a unique
 * index on the sealed column sees nothing. The vault's bulk loader (a later
 * slice 3 task) needs something stable to put a unique index on, without
 * ever storing the code itself unsealed. That stable value is this
 * fingerprint.
 *
 * It must be *keyed*, not a plain digest. An unkeyed SHA-256 of the code
 * would let anyone who can read the fingerprint column — a backup, a leaked
 * index dump, a careless `SELECT *` — brute-force it offline, because gift
 * card codes are drawn from a small, guessable alphabet (letters, digits,
 * a handful of separators) rather than from the full entropy a hash expects
 * to resist. Keying the hash with a secret only the application holds turns
 * "brute-forceable digest" into "unguessable fingerprint" — the same
 * property `GIFTCARD_ENCRYPTION_KEYS` buys for the sealed code itself.
 *
 * `GIFTCARD_FINGERPRINT_KEY` is deliberately a *second*, separate secret
 * from `GIFTCARD_ENCRYPTION_KEYS` — same custody rule (hosting secret
 * manager via the environment only; never the database, never
 * `system_setting`, never a screen — a key an admin can read leaks with an
 * admin account), but a different key, so that compromising one secret
 * never also compromises the other.
 */

const MIN_KEY_BYTES = 32;

export const CODE_FINGERPRINT = Symbol('CODE_FINGERPRINT');

export class CodeFingerprint {
  private readonly key: Buffer;

  constructor(rawEnvValue: string | undefined) {
    this.key = CodeFingerprint.parseKey(rawEnvValue);
  }

  /**
   * Parses and validates `GIFTCARD_FINGERPRINT_KEY` eagerly, at
   * construction, rather than lazily on first use — mirroring `SecretBox`'s
   * own `parseKeyList`. A process that can seal codes but cannot fingerprint
   * them is a process that cannot detect a duplicate code in a bulk load,
   * which destroys money just as silently as a key it cannot read back
   * with. Failing closed here stops the process before it ever accepts a
   * batch, not weeks later when a unique-index violation (or its absence)
   * surprises someone.
   */
  private static parseKey(rawEnvValue: string | undefined): Buffer {
    const value = (rawEnvValue ?? '').trim();
    if (value === '') {
      throw new Error(
        'GIFTCARD_FINGERPRINT_KEY is not set. Refusing to start: a process ' +
          'that can seal voucher codes but cannot fingerprint them cannot ' +
          'detect a duplicate, which destroys money silently.',
      );
    }

    // Buffer.from(str, 'base64') decodes leniently rather than throwing —
    // it silently drops characters outside the base64 alphabet instead of
    // rejecting them — so the length check below is what actually guards
    // against malformed key material.
    const key = Buffer.from(value, 'base64');
    if (key.length < MIN_KEY_BYTES) {
      throw new Error(
        `GIFTCARD_FINGERPRINT_KEY decodes to ${key.length} bytes; HMAC-SHA256 ` +
          `needs at least ${MIN_KEY_BYTES} to resist guessing.`,
      );
    }

    return key;
  }

  /**
   * The fingerprint a voucher code is loaded and looked up under.
   *
   * Normalised (trimmed, upper-cased) before hashing so the same code
   * pasted twice with different surrounding whitespace or letter case — the
   * exact shape a re-submitted bulk paste takes after a timeout — collapses
   * to one fingerprint instead of slipping past the unique index as two.
   */
  of(code: string): string {
    const normalised = code.trim().toUpperCase();
    return createHmac('sha256', this.key).update(normalised).digest('hex');
  }
}
