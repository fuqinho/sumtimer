import { describe, expect, it } from 'vitest';
import { coverage, findConflict, unionLength } from '../../src/imports/overlap';
import { at, span } from '../times';

const record = (rid: string, ...frames: { startMs: number; endMs: number }[]) => ({
  rid,
  frames,
});

describe('unionLength', () => {
  it('counts what intervals share once', () => {
    expect(
      unionLength([
        { startMs: 0, endMs: 10 },
        { startMs: 5, endMs: 20 },
        { startMs: 30, endMs: 40 },
        { startMs: 32, endMs: 35 },
      ])
    ).toBe(30);
  });
});

// The examples of the design, in docs/health-import-design.md.
describe('findConflict', () => {
  it('skips sleep that a slightly different record of sleep covers', () => {
    const existing = record('r', span('23:00', '07:00', 1));
    expect(findConflict(span('23:20', '06:50', 1), [existing])).toBe('r');
  });

  it('skips sleep when a record that ended early lies in it', () => {
    const existing = record('r', { startMs: at('02:00', 1), endMs: at('06:00', 1) });
    expect(findConflict(span('23:10', '07:00', 1), [existing])).toBe('r');
  });

  it('skips sleep when a short record is all in it and is a fair part of it', () => {
    // 2 hours of 7: not half of the sleep, but all of the record.
    const existing = record('r', span('23:00', '01:00', 1));
    expect(findConflict(span('23:00', '06:00', 1), [existing])).toBe('r');
  });

  it('imports sleep although an hour of rest reaches into it', () => {
    const rest = record('r', span('22:30', '23:30'));
    expect(findConflict(span('23:00', '07:00', 1), [rest])).toBeNull();
  });

  it('imports a walk that only starts before a workout ends', () => {
    const gym = record('r', span('18:00', '19:00'));
    expect(findConflict(span('17:50', '18:05'), [gym])).toBeNull();
  });

  it('skips a walk during a workout', () => {
    const gym = record('r', span('18:00', '19:00'));
    expect(findConflict(span('18:10', '18:20'), [gym])).toBe('r');
  });

  it('imports a hike although a short walk was recorded in it', () => {
    const walk = record('r', span('14:30', '15:00'));
    expect(findConflict(span('10:00', '16:00'), [walk])).toBeNull();
  });

  it('counts the time that was measured, not the breaks', () => {
    // A record from 9 to 17 that measured only the first and the last hour.
    const existing = record('r', span('09:00', '10:00'), span('16:00', '17:00'));
    expect(findConflict(span('11:00', '15:00'), [existing])).toBeNull();
    expect(findConflict(span('09:10', '09:50'), [existing])).toBe('r');
  });

  it('adds up several records, and names the one that shares the most', () => {
    const a = record('a', span('10:00', '10:20'));
    const b = record('b', span('10:20', '11:00'));
    expect(findConflict(span('10:00', '11:30'), [a, b])).toBe('b');
  });

  it('imports when nothing overlaps', () => {
    const existing = record('r', span('08:00', '09:00'));
    expect(findConflict(span('09:00', '10:00'), [existing])).toBeNull();
    expect(findConflict(span('09:00', '10:00'), [])).toBeNull();
  });
});

describe('coverage', () => {
  it('is the covered share of the item', () => {
    const existing = record('r', span('09:00', '09:30'));
    expect(coverage(span('09:00', '10:00'), [existing])).toBe(0.5);
  });
});
