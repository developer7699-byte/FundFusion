import { createHash } from 'crypto';
import { CodeFingerprint } from './code-fingerprint';

describe('CodeFingerprint', () => {
  // 32 bytes, base64 — a usable key, distinct from secret-box.spec.ts's
  // fixtures so a copy-paste mistake between the two files is obvious.
  const key = 'MzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzM=';

  it('is stable for the same code', () => {
    const fp = new CodeFingerprint(key);
    expect(fp.of('AMZN-9921-4820-KMS2')).toBe(fp.of('AMZN-9921-4820-KMS2'));
  });

  it('ignores surrounding whitespace and case', () => {
    const fp = new CodeFingerprint(key);
    expect(fp.of('  amzn-9921-4820-kms2  ')).toBe(fp.of('AMZN-9921-4820-KMS2'));
  });

  it('differs for two different codes', () => {
    const fp = new CodeFingerprint(key);
    expect(fp.of('AMZN-9921-4820-KMS2')).not.toBe(fp.of('AMZN-9921-4820-KMS3'));
  });

  it('differs from a plain sha-256 of the same code', () => {
    // The key is what stops guessing: if the fingerprint were just a plain
    // digest, anyone who can read the fingerprint column could brute-force
    // it against the small, guessable alphabet gift card codes are drawn
    // from.
    const fp = new CodeFingerprint(key);
    const plainSha256 = createHash('sha256')
      .update('AMZN-9921-4820-KMS2')
      .digest('hex');
    expect(fp.of('AMZN-9921-4820-KMS2')).not.toBe(plainSha256);
  });

  it('refuses to construct without GIFTCARD_FINGERPRINT_KEY', () => {
    expect(() => new CodeFingerprint(undefined)).toThrow(
      /GIFTCARD_FINGERPRINT_KEY/,
    );
    expect(() => new CodeFingerprint('')).toThrow(/GIFTCARD_FINGERPRINT_KEY/);
  });

  it('refuses a key shorter than 32 bytes', () => {
    // 'dG9vc2hvcnQ=' is "tooshort" base64-encoded — 8 bytes.
    expect(() => new CodeFingerprint('dG9vc2hvcnQ=')).toThrow(
      /GIFTCARD_FINGERPRINT_KEY/,
    );
  });
});
