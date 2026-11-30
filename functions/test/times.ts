// Times for tests: `at('23:00')` on a fixed day, `at('07:00', 1)` the day
// after.
const day0 = Date.UTC(2026, 10, 20);

export function at(time: string, day = 0) {
  const [h, m] = time.split(':').map(Number);
  return day0 + day * 86400000 + (h * 60 + m) * 60000;
}

export function span(start: string, end: string, endDay = 0) {
  return { startMs: at(start), endMs: at(end, endDay) };
}

export const now = at('12:00', 2);
