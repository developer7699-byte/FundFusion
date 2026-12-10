import { randomBytes, createCipheriv, createDecipheriv } from 'crypto';

/**
 * AES-256-GCM sealing for a bearer instrument at rest: a gift card code is
 * money, and whoever reads it can spend it. GCM over a plain cipher mode
 * because the ciphertext must be tamper-evident, not merely unreadable — a
 * voucher code that silently decrypts to plausible rubbish after someone
 * flips a bit in storage is worse than one that refuses to open at all.
 *
 * Keys come only from `GIFTCARD_ENCRYPTION_KEYS` (see api/src/settings/
 * platform-settings.ts's header: a key an admin can read is a key that leaks
 * with an admin account) — never the database, never a settings table, never
 * a screen. The variable is a comma-separated `keyId:base64key` list. `seal`
 * always stamps the *first* entry; `open` looks the sealed value's `keyId`
 * up anywhere in the list. That split is what turns a key rotation into a
 * background migration — add the new key in front, re-seal secrets at
 * leisure, and only drop the old key once nothing on disk still points at it
 * — instead of a cutover that fails every read the moment the key changes.
 *
 * No HMAC fingerprint here: that is slice 3's job, when the vault loads
 * stock in bulk and needs to detect duplicate codes that encryption makes
 * invisible. A provider code here arrives one at a time and is never bulk
 * loaded, so slice 1 does not need it.
 */

export interface SealedSecret {
  ciphertext: string; // base64
  nonce: string; // base64
  tag: string; // base64
  keyId: string;
}

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32; // AES-256
const NONCE_BYTES = 12; // GCM's standard nonce length

export class SecretBox {
  private readonly keys: Map<string, Buffer>;
  private readonly firstKeyId: string;

  constructor(rawEnvValue: string | undefined) {
    const parsed = SecretBox.parseKeyList(rawEnvValue);
    this.keys = parsed.keys;
    this.firstKeyId = parsed.firstKeyId;
  }

  /**
   * Parses and validates `GIFTCARD_ENCRYPTION_KEYS` eagerly, at construction,
   * rather than lazily on first use. A process that starts able to write
   * codes it can never read back destroys money silently — failing closed
   * here means a malformed or missing key list stops the process before it
   * ever accepts an order, not weeks later when someone asks to reveal a
   * code.
   */
  private static parseKeyList(rawEnvValue: string | undefined): {
    keys: Map<string, Buffer>;
    firstKeyId: string;
  } {
    const value = (rawEnvValue ?? '').trim();
    if (value === '') {
      throw new Error(
        'GIFTCARD_ENCRYPTION_KEYS is not set. Refusing to start: a process ' +
          'that can seal codes but not open them destroys money silently.',
      );
    }

    const keys = new Map<string, Buffer>();
    let firstKeyId: string | undefined;
    const entries = value.split(',');

    // Every throw below identifies the bad entry by its 1-based position in
    // the list (and, once it is known, by keyId — a keyId is not secret).
    // Never by echoing the raw entry text: an operator who pastes a bare
    // base64 key without its "keyId:" prefix — exactly what happens when
    // only the generator one-liner's output gets copied — must not have
    // that 32-byte key reflected back in an exception message, where it
    // would land in startup logs or a crash reporter instead of a screen.
    // Relocating the leak from a screen to an unwatched log is not a fix.
    entries.forEach((entry, index) => {
      const position = index + 1;
      const trimmed = entry.trim();

      // A blank segment (a stray or doubled comma) is malformed, not
      // nothing: silently dropping it can shift which entry ends up first,
      // which is the sealing key. A typo must be loud, never a change of
      // which key seals new codes.
      if (trimmed === '') {
        throw new Error(
          `GIFTCARD_ENCRYPTION_KEYS entry ${position} is blank (check for a ` +
            'stray or doubled comma).',
        );
      }

      const separatorIndex = trimmed.indexOf(':');
      if (separatorIndex <= 0) {
        throw new Error(
          `GIFTCARD_ENCRYPTION_KEYS entry ${position} (${trimmed.length} ` +
            'characters) is not shaped keyId:base64key.',
        );
      }

      const keyId = trimmed.slice(0, separatorIndex).trim();
      const base64Key = trimmed.slice(separatorIndex + 1).trim();
      if (keyId === '') {
        throw new Error(
          `GIFTCARD_ENCRYPTION_KEYS entry ${position} has no key id before the colon.`,
        );
      }
      if (base64Key === '') {
        throw new Error(
          `GIFTCARD_ENCRYPTION_KEYS entry for key id "${keyId}" has no key material.`,
        );
      }

      // Buffer.from(str, 'base64') decodes leniently rather than throwing —
      // it silently drops characters outside the base64 alphabet instead of
      // rejecting them — so a try/catch here can never fire. The length
      // check immediately below is what actually guards against malformed
      // key material.
      const keyBuffer = Buffer.from(base64Key, 'base64');

      if (keyBuffer.length !== KEY_BYTES) {
        throw new Error(
          `GIFTCARD_ENCRYPTION_KEYS entry for key id "${keyId}" decodes to ` +
            `${keyBuffer.length} bytes; AES-256-GCM needs exactly ${KEY_BYTES}.`,
        );
      }

      if (keys.has(keyId)) {
        throw new Error(
          `GIFTCARD_ENCRYPTION_KEYS lists key id "${keyId}" more than once.`,
        );
      }

      keys.set(keyId, keyBuffer);
      if (firstKeyId === undefined) firstKeyId = keyId;
    });

    if (firstKeyId === undefined || keys.size === 0) {
      throw new Error(
        'GIFTCARD_ENCRYPTION_KEYS contained no usable key entries.',
      );
    }

    return { keys, firstKeyId };
  }

  /** Seals `plaintext` under the first configured key. */
  seal(plaintext: string): SealedSecret {
    const keyId = this.firstKeyId;
    const key = this.keys.get(keyId)!;
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv(ALGORITHM, key, nonce);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();

    return {
      ciphertext: ciphertext.toString('base64'),
      nonce: nonce.toString('base64'),
      tag: tag.toString('base64'),
      keyId,
    };
  }

  /**
   * Opens a sealed secret under whichever configured key it names. A
   * `keyId` that is not in the current list — the shape a secret sealed
   * under a key that has since been retired would take — throws rather than
   * guessing at a substitute key: the alternative would be either silently
   * trying the wrong key (which GCM would then correctly refuse, but for a
   * misleading reason) or, worse, treating an unknown key as "no
   * encryption". Either way, a reveal that cannot name its key must fail
   * loudly, because the money is unrecoverable the moment the wrong thing
   * happens here.
   */
  open(sealed: SealedSecret): string {
    const key = this.keys.get(sealed.keyId);
    if (!key) {
      throw new Error(
        `SecretBox has no configured key for keyId "${sealed.keyId}". ` +
          'GIFTCARD_ENCRYPTION_KEYS no longer lists the key this secret was sealed under.',
      );
    }

    const nonce = Buffer.from(sealed.nonce, 'base64');
    const tag = Buffer.from(sealed.tag, 'base64');
    const ciphertext = Buffer.from(sealed.ciphertext, 'base64');

    const decipher = createDecipheriv(ALGORITHM, key, nonce);
    decipher.setAuthTag(tag);

    // setAuthTag + final() is where GCM authentication actually happens:
    // final() throws if the tag does not match the ciphertext, which is
    // what makes a tampered value refuse to open instead of returning
    // rubbish.
    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);

    return plaintext.toString('utf8');
  }
}
