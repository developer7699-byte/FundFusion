import { SecretBox } from './secret-box';

// Flips one bit inside the decoded ciphertext bytes, then re-encodes to
// base64 — rather than mutating the base64 string's characters directly.
// Mutating a base64 character can produce a string that is not valid base64
// at all (Buffer.from() would silently truncate it, not throw), which would
// make open() fail on a decode problem instead of on GCM's authentication
// check. Flipping a decoded byte and re-encoding guarantees the string stays
// valid base64 of the same length, so the only way open() can fail is the
// one this test exists to prove: the auth tag no longer matches.
function flipOneByte(base64: string): string {
  const buf = Buffer.from(base64, 'base64');
  buf[0] = buf[0] ^ 0xff;
  return buf.toString('base64');
}

describe('SecretBox', () => {
  const keys =
    'k1:MTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTE=,k2:MjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjI=';

  it('round-trips a code', () => {
    const box = new SecretBox(keys);
    const sealed = box.seal('AMZN-9921-4820-KMS2');
    expect(box.open(sealed)).toBe('AMZN-9921-4820-KMS2');
  });

  it('produces different ciphertext for the same plaintext', () => {
    const box = new SecretBox(keys);
    expect(box.seal('X').ciphertext).not.toBe(box.seal('X').ciphertext);
  });

  it('stamps the first configured key id', () => {
    const box = new SecretBox(keys);
    expect(box.seal('X').keyId).toBe('k1');
  });

  it('opens a secret sealed under an older key', () => {
    // Seal under k1 as the only key, then reconfigure with k1 demoted behind
    // a newer k2 — the shape a real rotation takes. open() must still reach
    // past the new first key to the one the secret actually names.
    const onlyOld = new SecretBox(
      'k1:MTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTE=',
    );
    const sealed = onlyOld.seal('OLD-SECRET');

    const rotated = new SecretBox(keys);
    expect(rotated.open(sealed)).toBe('OLD-SECRET');
  });

  it('refuses a tampered ciphertext rather than returning rubbish', () => {
    const box = new SecretBox(keys);
    const s = box.seal('X');
    expect(() =>
      box.open({ ...s, ciphertext: flipOneByte(s.ciphertext) }),
    ).toThrow();
  });

  it('refuses a keyId that is not in the configured list', () => {
    const box = new SecretBox(keys);
    const s = box.seal('X');
    expect(() => box.open({ ...s, keyId: 'nonexistent' })).toThrow(
      /nonexistent/,
    );
  });

  it('refuses to construct with no keys configured', () => {
    expect(() => new SecretBox('')).toThrow(/GIFTCARD_ENCRYPTION_KEYS/);
  });

  it('refuses to construct with a malformed key list', () => {
    expect(() => new SecretBox('not-a-valid-entry')).toThrow(
      /GIFTCARD_ENCRYPTION_KEYS/,
    );
  });

  it('refuses a key that is not 32 bytes once decoded', () => {
    expect(() => new SecretBox('k1:dG9vc2hvcnQ=')).toThrow(
      /GIFTCARD_ENCRYPTION_KEYS/,
    );
  });

  it('never echoes key material into a malformed-entry error message', () => {
    // The exact mistake an operator makes when they copy only the output of
    // the generator one-liner in .env.example and forget the "keyId:"
    // prefix: a bare base64 key with no colon at all. The parser must still
    // reject it (no colon, so it cannot be split into keyId + key), but the
    // thrown message must not contain the real key material — that would
    // relocate the leak from a screen to startup logs instead of removing
    // it.
    const bareKey = 'MTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTE=';
    try {
      new SecretBox(bareKey);
      throw new Error('expected construction to throw');
    } catch (e) {
      const message = (e as Error).message;
      expect(message).toMatch(/GIFTCARD_ENCRYPTION_KEYS/);
      expect(message).not.toContain(bareKey);
    }
  });

  it('refuses a blank entry from a stray or doubled comma rather than silently skipping it', () => {
    // A doubled comma here means the operator likely deleted an entry (the
    // new sealing key, if it was first) but left its comma behind. Silently
    // skipping the blank would let whichever entry follows become
    // firstKeyId — the sealing key — without anyone noticing. It must
    // throw instead.
    const withStrayComma =
      ',k1:MTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTE=,k2:MjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjI=';
    expect(() => new SecretBox(withStrayComma)).toThrow(
      /GIFTCARD_ENCRYPTION_KEYS/,
    );

    const withDoubledComma =
      'k1:MTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTE=,,k2:MjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjI=';
    expect(() => new SecretBox(withDoubledComma)).toThrow(
      /GIFTCARD_ENCRYPTION_KEYS/,
    );
  });

  it('trims whitespace around a key id so stray spaces cannot break matching at open()', () => {
    const box = new SecretBox(
      ' k1 : MTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTE= ',
    );
    expect(box.seal('X').keyId).toBe('k1');
  });
});
