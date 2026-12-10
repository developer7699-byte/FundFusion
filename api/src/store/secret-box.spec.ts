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
  const keys = 'k1:MTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTE=,k2:MjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjI=';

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
    const onlyOld = new SecretBox('k1:MTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTE=');
    const sealed = onlyOld.seal('OLD-SECRET');

    const rotated = new SecretBox(keys);
    expect(rotated.open(sealed)).toBe('OLD-SECRET');
  });

  it('refuses a tampered ciphertext rather than returning rubbish', () => {
    const box = new SecretBox(keys);
    const s = box.seal('X');
    expect(() => box.open({ ...s, ciphertext: flipOneByte(s.ciphertext) })).toThrow();
  });

  it('refuses a keyId that is not in the configured list', () => {
    const box = new SecretBox(keys);
    const s = box.seal('X');
    expect(() => box.open({ ...s, keyId: 'nonexistent' })).toThrow(/nonexistent/);
  });

  it('refuses to construct with no keys configured', () => {
    expect(() => new SecretBox('')).toThrow(/GIFTCARD_ENCRYPTION_KEYS/);
  });

  it('refuses to construct with a malformed key list', () => {
    expect(() => new SecretBox('not-a-valid-entry')).toThrow(/GIFTCARD_ENCRYPTION_KEYS/);
  });

  it('refuses a key that is not 32 bytes once decoded', () => {
    expect(() => new SecretBox('k1:dG9vc2hvcnQ=')).toThrow(/GIFTCARD_ENCRYPTION_KEYS/);
  });
});
