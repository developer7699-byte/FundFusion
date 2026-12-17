import { BadRequestException } from '@nestjs/common';
import { pageOffset, pageSize } from './http';

describe('pageSize', () => {
  it('falls back when the caller asked for no page size', () => {
    expect(pageSize(undefined, 30, 100)).toBe(30);
  });

  it('caps a page size at the maximum rather than refusing it', () => {
    expect(pageSize('5000', 30, 100)).toBe(100);
  });

  it('takes a page size inside the bounds as asked', () => {
    expect(pageSize('7', 30, 100)).toBe(7);
  });

  it.each(['all', '', '1.5', '0', '-3'])('refuses %p as a page size', (raw) => {
    expect(() => pageSize(raw, 30, 100)).toThrow(BadRequestException);
  });
});

describe('pageOffset', () => {
  it('starts at the beginning when no offset was asked for', () => {
    expect(pageOffset(undefined)).toBe(0);
  });

  it('accepts zero, which is not a positive number but is a valid offset', () => {
    expect(pageOffset('0')).toBe(0);
  });

  it.each(['-1', '2.5', 'ten'])('refuses %p as an offset', (raw) => {
    expect(() => pageOffset(raw)).toThrow(BadRequestException);
  });
});
