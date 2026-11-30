import { describe, expect, it } from 'vitest';
import {
  RecordPool,
  activityOf,
  classify,
  compareForEvaluation,
  evaluate,
} from '../../src/imports/evaluate';
import type {
  ImportConfig,
  LedgerData,
  LedgerState,
  ValidItem,
} from '../../src/imports/model';
import { span } from '../times';

const night = span('23:00', '07:00', 1);

function sleep(over: Partial<ValidItem['src']> = {}): ValidItem {
  return {
    id: 'gha_1',
    kind: 'sleep',
    src: { ...night, deleted: false, priority: 0, ...over },
  };
}

function ledger(state: LedgerState, over: Partial<LedgerData> = {}): LedgerData {
  const data: LedgerData = {
    source: 's',
    kind: 'sleep',
    externalId: 'gha_1',
    state,
    src: { ...night, deleted: false, priority: 0 },
    ...over,
  };
  if (state === 'imported') {
    data.rid = 'r1';
    data.written = { aid: 'sleepAid', ...night, ...over.written };
  }
  return data;
}

const untouched = {
  aid: 'sleepAid',
  ...night,
  duration: night.endMs - night.startMs,
  hasSubs: false,
};

describe('classify', () => {
  it('evaluates what is new, pending, skipped or was removed', () => {
    expect(classify(sleep(), null, null)).toBe('evaluate');
    for (const state of [
      'pending',
      'skipped_overlap',
      'skipped_unmapped',
      'removed_upstream',
      'rejected',
    ] as const) {
      expect(classify(sleep(), ledger(state), null)).toBe('evaluate');
    }
  });

  it('never brings back what the source deleted', () => {
    const deleted = sleep({ deleted: true });
    expect(classify(deleted, null, null)).toBe('ignore');
    expect(classify(deleted, ledger('rejected'), null)).toBe('ignore');
    for (const state of ['pending', 'skipped_overlap', 'removed_upstream'] as const) {
      expect(classify(deleted, ledger(state), null)).toBe('remove');
    }
    expect(classify(deleted, ledger('imported'), untouched)).toBe('remove_record');
  });

  it('leaves alone what the user deleted', () => {
    expect(classify(sleep(), ledger('imported'), null)).toBe('keep_user_delete');
    expect(classify(sleep({ deleted: true }), ledger('imported'), null)).toBe(
      'keep_user_delete'
    );
    expect(classify(sleep(), ledger('user_deleted'), null)).toBe('keep');
  });

  it('leaves alone what the user edited', () => {
    const edits = [
      { ...untouched, aid: 'other' },
      { ...untouched, startMs: untouched.startMs + 60000 },
      { ...untouched, endMs: untouched.endMs - 60000 },
      { ...untouched, duration: untouched.duration - 1 },
      { ...untouched, hasSubs: true },
    ];
    for (const record of edits) {
      expect(classify(sleep(), ledger('imported'), record)).toBe('keep_user_edit');
      expect(classify(sleep({ deleted: true }), ledger('imported'), record)).toBe(
        'keep_user_edit'
      );
    }
    expect(classify(sleep(), ledger('detached'), untouched)).toBe('keep');
  });

  it('follows the source when it changes the times', () => {
    expect(classify(sleep(), ledger('imported'), untouched)).toBe('unchanged');
    expect(
      classify(sleep({ endMs: night.endMs + 600000 }), ledger('imported'), untouched)
    ).toBe('update');
  });
});

const config: ImportConfig = {
  enabled: true,
  sleepAid: 'sleepAid',
  exerciseDefaultAid: 'exerciseAid',
  exerciseAids: { running: 'runAid', swimming: 'goneAid' },
};
const activities = {
  sleepAid: { cid: 'rest' },
  exerciseAid: { cid: 'exercise' },
  runAid: { cid: 'exercise' },
};

describe('activityOf', () => {
  it('maps sleep and the types of exercise', () => {
    expect(activityOf('sleep', undefined, config, activities)).toEqual({
      aid: 'sleepAid',
      cid: 'rest',
    });
    expect(activityOf('exercise', 'running', config, activities)?.aid).toBe('runAid');
    expect(activityOf('exercise', 'walking', config, activities)?.aid).toBe(
      'exerciseAid'
    );
  });

  it('falls back to the default when the activity of a type is gone', () => {
    expect(activityOf('exercise', 'swimming', config, activities)?.aid).toBe(
      'exerciseAid'
    );
  });

  it('does not take inherited properties for activities', () => {
    expect(activityOf('exercise', 'constructor', config, activities)?.aid).toBe(
      'exerciseAid'
    );
    expect(
      activityOf('sleep', undefined, { ...config, sleepAid: 'toString' }, activities)
    ).toBeNull();
  });

  it('maps to nothing when there is no usable activity', () => {
    expect(activityOf('sleep', undefined, { ...config, sleepAid: null }, activities)).toBeNull();
    expect(activityOf('sleep', undefined, config, {})).toBeNull();
  });
});

describe('evaluate', () => {
  it('keeps a session pending while the import is disabled', () => {
    const pool = new RecordPool();
    expect(evaluate(sleep(), { ...config, enabled: false }, activities, pool)).toEqual({
      state: 'pending',
    });
  });

  it('skips what has no activity', () => {
    const pool = new RecordPool();
    expect(evaluate(sleep(), { ...config, sleepAid: null }, activities, pool)).toEqual({
      state: 'skipped_unmapped',
    });
  });

  it('skips what a record of the same category covers, and only that', () => {
    const pool = new RecordPool();
    pool.add({ rid: 'work', cid: 'work', frames: [night] });
    expect(evaluate(sleep(), config, activities, pool)).toEqual({
      state: 'imported',
      aid: 'sleepAid',
      cid: 'rest',
    });
    pool.add({ rid: 'nap', cid: 'rest', frames: [night] });
    expect(evaluate(sleep(), config, activities, pool)).toEqual({
      state: 'skipped_overlap',
      conflictRid: 'nap',
    });
    pool.remove('nap');
    expect(evaluate(sleep(), config, activities, pool).state).toBe('imported');
  });
});

describe('compareForEvaluation', () => {
  it('puts the higher priority first, then the earlier start', () => {
    const entries = [
      { id: 'c', src: { priority: 0, startMs: 1 } },
      { id: 'b', src: { priority: 1, startMs: 9 } },
      { id: 'a', src: { priority: 1, startMs: 5 } },
    ];
    expect(entries.sort(compareForEvaluation).map((e) => e.id)).toEqual(['a', 'b', 'c']);
  });
});
