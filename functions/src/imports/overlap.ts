// Decides whether records that are already there cover a session.

import type { Interval } from './model';

export interface Candidate {
  rid: string;
  // The time that was measured: the frames of a record with breaks, or the
  // whole of a record without.
  frames: Interval[];
}

// A session is skipped when this much of it is already recorded,
export const coveredShare = 0.5;
// or when this much of a record lies in it,
export const candidateShare = 0.5;
// provided that the records cover at least this much of the session. Without
// this, an hour of rest would keep a night of sleep from being imported.
export const minCoveredShare = 0.25;

function clip(frame: Interval, to: Interval): Interval | null {
  const startMs = Math.max(frame.startMs, to.startMs);
  const endMs = Math.min(frame.endMs, to.endMs);
  return startMs < endMs ? { startMs, endMs } : null;
}

// The total length of the intervals, counting what they share once.
export function unionLength(intervals: Interval[]) {
  const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs);
  let total = 0;
  let curEnd = -Infinity;
  for (const iv of sorted) {
    if (iv.endMs <= curEnd) continue;
    total += iv.endMs - Math.max(iv.startMs, curEnd);
    curEnd = iv.endMs;
  }
  return total;
}

function clipAll(frames: Interval[], to: Interval) {
  const res = [] as Interval[];
  for (const frame of frames) {
    const clipped = clip(frame, to);
    if (clipped) res.push(clipped);
  }
  return res;
}

// How much of the item the candidates cover together, from 0 to 1.
export function coverage(item: Interval, candidates: Candidate[]) {
  const length = item.endMs - item.startMs;
  if (length <= 0) return 0;
  const clipped = candidates.flatMap((c) => clipAll(c.frames, item));
  return unionLength(clipped) / length;
}

// Returns the record that covers the item, or null when the item should be
// imported.
export function findConflict(
  item: Interval,
  candidates: Candidate[]
): string | null {
  const length = item.endMs - item.startMs;
  if (length <= 0) return null;

  let largest = null as { rid: string; shared: number } | null;
  let mostlyInside = null as { rid: string; shared: number } | null;
  const allClipped = [] as Interval[];
  for (const candidate of candidates) {
    const clipped = clipAll(candidate.frames, item);
    if (clipped.length === 0) continue;
    allClipped.push(...clipped);
    const shared = unionLength(clipped);
    if (!largest || shared > largest.shared) {
      largest = { rid: candidate.rid, shared };
    }
    const measured = unionLength(candidate.frames);
    if (
      measured > 0 &&
      shared >= candidateShare * measured &&
      (!mostlyInside || shared > mostlyInside.shared)
    ) {
      mostlyInside = { rid: candidate.rid, shared };
    }
  }
  if (!largest) return null;

  const covered = unionLength(allClipped) / length;
  if (covered >= coveredShare) return largest.rid;
  if (mostlyInside && covered >= minCoveredShare) return mostlyInside.rid;
  return null;
}
