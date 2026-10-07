import { describe, expect, it } from 'vitest';

import { parseDuration } from '../token.service';

describe('parseDuration', () => {
  it('understands the units shared with jsonwebtoken', () => {
    expect(parseDuration('30s')).toBe(30_000);
    expect(parseDuration('15m')).toBe(900_000);
    expect(parseDuration('12h')).toBe(43_200_000);
    expect(parseDuration('30d')).toBe(2_592_000_000);
  });

  it('tolerates surrounding whitespace', () => {
    expect(parseDuration(' 15m ')).toBe(900_000);
  });

  it('rejects a zero or negative TTL rather than issuing a dead token', () => {
    expect(() => parseDuration('0m')).toThrow();
    expect(() => parseDuration('-5m')).toThrow();
  });

  it('rejects unsupported units and free text', () => {
    expect(() => parseDuration('15w')).toThrow(/Unsupported duration/);
    expect(() => parseDuration('forever')).toThrow(/Unsupported duration/);
    expect(() => parseDuration('')).toThrow(/Unsupported duration/);
  });
});
