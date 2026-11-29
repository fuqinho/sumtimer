import { describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import type { RecordDocumentData } from '@/types/documents';
import { useUtil } from '../util';

// useUtil() calls useI18n(), which only works inside a component's setup().
vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => `t(${key})` }),
}));

const {
  startOfDay,
  startOfWeek,
  startOfMonth,
  maxDate,
  minDate,
  fitDate,
  computeDuration,
  hourStr,
  durationStr,
  lcl,
} = useUtil();

const minuteMs = 60 * 1000;
const hourMs = 60 * minuteMs;

function ts(hour: number, minute = 0) {
  return Timestamp.fromDate(new Date(2023, 2, 15, hour, minute, 0));
}

function record(
  start: Timestamp,
  end: Timestamp,
  subs?: { start: Timestamp; end: Timestamp }[]
): RecordDocumentData {
  const rec: RecordDocumentData = {
    uid: 'uid',
    aid: 'aid',
    start,
    end,
    duration: end.toMillis() - start.toMillis(),
  };
  if (subs) rec.subs = subs;
  return rec;
}

describe('util', () => {
  it('returns max date', () => {
    const d1 = new Date(2000, 1, 1, 0, 0, 0);
    const d2 = new Date(2000, 1, 1, 0, 0, 1);

    expect(maxDate(d1, d2)).toBe(d2);
    expect(maxDate(d2, d1)).toBe(d2);
    expect(maxDate(d1, d1)).toBe(d1);
  });

  it('returns min date', () => {
    const d1 = new Date(2000, 1, 1, 0, 0, 0);
    const d2 = new Date(2000, 1, 1, 0, 0, 1);

    expect(minDate(d1, d2)).toBe(d1);
    expect(minDate(d2, d1)).toBe(d1);
    expect(minDate(d2, d2)).toBe(d2);
  });

  it('fits date between', () => {
    const start = new Date(2000, 1, 1, 6, 0, 0);
    const end = new Date(2000, 1, 1, 12, 0, 0);
    const d1 = new Date(2000, 1, 1, 3, 0, 0);
    const d2 = new Date(2000, 1, 1, 8, 0, 0);
    const d3 = new Date(2000, 1, 1, 13, 0, 0);

    expect(fitDate(d1, start, end)).toBe(start);
    expect(fitDate(d2, start, end)).toBe(d2);
    expect(fitDate(d3, start, end)).toBe(end);
  });

  it('starts a day at 5:00', () => {
    // 2023-03-15 is a Wednesday.
    expect(startOfDay(new Date(2023, 2, 15, 12, 30, 0))).toEqual(
      new Date(2023, 2, 15, 5, 0, 0)
    );
    expect(startOfDay(new Date(2023, 2, 15, 5, 0, 0))).toEqual(
      new Date(2023, 2, 15, 5, 0, 0)
    );
    // Before 5:00 still belongs to the previous day.
    expect(startOfDay(new Date(2023, 2, 15, 4, 59, 59))).toEqual(
      new Date(2023, 2, 14, 5, 0, 0)
    );
  });

  it('starts a week on Monday 5:00', () => {
    expect(startOfWeek(new Date(2023, 2, 15, 12, 0, 0))).toEqual(
      new Date(2023, 2, 13, 5, 0, 0)
    );
    expect(startOfWeek(new Date(2023, 2, 19, 23, 0, 0))).toEqual(
      new Date(2023, 2, 13, 5, 0, 0)
    );
    expect(startOfWeek(new Date(2023, 2, 13, 5, 0, 0))).toEqual(
      new Date(2023, 2, 13, 5, 0, 0)
    );
    // Monday before 5:00 still belongs to the previous week.
    expect(startOfWeek(new Date(2023, 2, 13, 4, 0, 0))).toEqual(
      new Date(2023, 2, 6, 5, 0, 0)
    );
  });

  it('starts a month on the 1st at 5:00', () => {
    expect(startOfMonth(new Date(2023, 2, 15, 12, 0, 0))).toEqual(
      new Date(2023, 2, 1, 5, 0, 0)
    );
    expect(startOfMonth(new Date(2023, 11, 31, 23, 59, 59))).toEqual(
      new Date(2023, 11, 1, 5, 0, 0)
    );
  });

  it('computes duration of a record without breaks', () => {
    const rec = record(ts(10), ts(12, 30));

    expect(computeDuration(rec)).toBe(2.5 * hourMs);
  });

  it('computes duration of a record with breaks', () => {
    const rec = record(ts(10), ts(15), [
      { start: ts(10), end: ts(11) },
      { start: ts(13), end: ts(13, 30) },
      { start: ts(14, 45), end: ts(15) },
    ]);

    expect(computeDuration(rec)).toBe(105 * minuteMs);
  });

  it('clips duration to the given range', () => {
    const from = new Date(2023, 2, 15, 11, 0, 0);
    const to = new Date(2023, 2, 15, 14, 0, 0);

    expect(computeDuration(record(ts(10), ts(12, 30)), from, to)).toBe(
      90 * minuteMs
    );
    // Entirely outside of the range.
    expect(computeDuration(record(ts(8), ts(9)), from, to)).toBe(0);

    const withBreaks = record(ts(10), ts(15), [
      { start: ts(10), end: ts(11, 30) },
      { start: ts(13), end: ts(13, 30) },
      { start: ts(13, 45), end: ts(15) },
    ]);
    expect(computeDuration(withBreaks, from, to)).toBe(75 * minuteMs);
  });

  it('formats hours with one decimal place', () => {
    expect(hourStr(0)).toBe('0.0');
    expect(hourStr(90 * minuteMs)).toBe('1.5');
  });

  it('formats duration', () => {
    expect(durationStr(0)).toBe('0:00');
    expect(durationStr(3 * 1000)).toBe('0:03');
    expect(durationStr((21 * 60 + 34) * 1000)).toBe('21:34');
    expect(durationStr(hourMs + 2 * minuteMs + 3 * 1000)).toBe('1:02:03');
    expect(durationStr(124 * hourMs + 7 * minuteMs)).toBe('124:07:00');
  });

  it('localizes only preset labels', () => {
    expect(lcl('lcl$catWork')).toBe('t(catWork)');
    expect(lcl('My category')).toBe('My category');
  });
});
