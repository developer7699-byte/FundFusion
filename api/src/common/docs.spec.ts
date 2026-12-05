import { shouldMountDocs } from './docs';

describe('API documentation exposure (PRD §13.5)', () => {
  it('is not mounted in production', () => {
    expect(shouldMountDocs({ NODE_ENV: 'production' })).toBe(false);
  });

  it('is mounted in development', () => {
    expect(shouldMountDocs({ NODE_ENV: 'development' })).toBe(true);
  });

  it('is mounted in test, where the suite reads it', () => {
    expect(shouldMountDocs({ NODE_ENV: 'test' })).toBe(true);
  });

  it('is mounted when nothing says otherwise, because that is a developer machine', () => {
    expect(shouldMountDocs({})).toBe(true);
  });
});
