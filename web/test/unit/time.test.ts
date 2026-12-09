import { describe, it, expect } from 'vitest';
import { pktToUtc, formatPkt } from '@/lib/time';

describe('time', () => {
  it('deadline entered in PKT seals in UTC', () => {
    expect(pktToUtc('2026-07-14T17:00').toISOString()).toBe('2026-07-14T12:00:00.000Z');
  });

  it('formatPkt shows the PKT wall time back', () => {
    expect(formatPkt(pktToUtc('2026-07-14T17:00'))).toMatch(/14 Jul 2026.*17:00 PKT/);
    expect(formatPkt(new Date('2026-07-14T19:30:00Z'))).toMatch(/15 Jul 2026.*00:30 PKT/);
  });

  it('rejects anything that is not a datetime-local value', () => {
    expect(() => pktToUtc('2026-07-14T17:00Z')).toThrow();
    expect(() => pktToUtc('tomorrow')).toThrow();
  });
});
