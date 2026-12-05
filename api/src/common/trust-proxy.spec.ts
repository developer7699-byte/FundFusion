import { trustProxyHops } from './trust-proxy';

describe('trusted proxy hops (PRD §13.5)', () => {
  it('trusts nothing when unset, which is right on a bare machine', () => {
    expect(trustProxyHops({})).toBe(0);
  });

  it('reads the hop count behind a load balancer', () => {
    expect(trustProxyHops({ TRUST_PROXY_HOPS: '1' })).toBe(1);
  });

  it('refuses a value it would otherwise have to guess at', () => {
    expect(() => trustProxyHops({ TRUST_PROXY_HOPS: 'true' })).toThrow(
      /non-negative integer/,
    );
    expect(() => trustProxyHops({ TRUST_PROXY_HOPS: '-1' })).toThrow();
    expect(() => trustProxyHops({ TRUST_PROXY_HOPS: '1.5' })).toThrow();
  });

  it('treats an empty value as no proxy rather than failing a boot', () => {
    expect(trustProxyHops({ TRUST_PROXY_HOPS: '  ' })).toBe(0);
  });
});
