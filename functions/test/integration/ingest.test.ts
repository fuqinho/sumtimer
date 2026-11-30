import { beforeEach, describe, expect, it } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { refsOf } from '../../src/imports/store';
import { revokeIngestToken } from '../../src/imports/token';
import {
  addManualRecord,
  clearFirestore,
  db,
  ledger,
  post,
  records,
  seedUser,
  send,
  source,
  toWire,
  totals,
  uid,
} from './harness';

const hour = 3600000;
const min = 60000;
// Last night, relative to now: the ingest refuses what lies in the future.
const base = Math.floor(Date.now() / hour) * hour - 48 * hour;
const night = { startMs: base, endMs: base + 8 * hour };

let token: string;
beforeEach(async () => {
  await clearFirestore();
  token = await seedUser();
});

describe('a new session', () => {
  it('becomes a record, and counts in the cache', async () => {
    expect(await send(token, { id: 'gha_1', ...night })).toEqual(['imported']);

    const [record] = await records();
    expect(record).toMatchObject({
      aid: 'sleepAid',
      duration: 8 * hour,
      ext: { src: source, id: 'gha_1', kind: 'sleep' },
    });
    expect(record.start.toMillis()).toBe(night.startMs);
    expect(record.end.toMillis()).toBe(night.endMs);
    expect(await totals('sleepAid')).toEqual([8 * hour, 1]);
    expect(await ledger('gha_1')).toMatchObject({
      state: 'imported',
      rid: record.rid,
      written: { aid: 'sleepAid', ...night },
    });
  });

  it('goes to the activity of its type, with its title as the memo', async () => {
    const walk = { startMs: base, endMs: base + 20 * min };
    const run = { startMs: base + hour, endMs: base + 2 * hour };
    expect(
      await send(
        token,
        { id: 'w', kind: 'exercise', type: 'walking', title: 'Walk', ...walk },
        { id: 'r', kind: 'exercise', type: 'running', ...run }
      )
    ).toEqual(['imported', 'imported']);

    const [walked, ran] = await records();
    expect(walked).toMatchObject({ aid: 'walk.aid', memo: 'Walk' });
    expect(ran.aid).toBe('runAid');
    expect(ran.memo).toBeUndefined();
    // The dot in the id of the activity is not taken for a path.
    expect(await totals('walk.aid')).toEqual([20 * min, 1]);
    expect(await totals('runAid')).toEqual([hour, 1]);
  });

  it('is not imported twice when it is sent again', async () => {
    await send(token, { id: 'gha_1', ...night });
    expect(await send(token, { id: 'gha_1', ...night })).toEqual(['unchanged']);
    expect(await records()).toHaveLength(1);
    expect(await totals('sleepAid')).toEqual([8 * hour, 1]);
  });

  it('with the same id as one of another kind is a session of its own', async () => {
    expect(
      await send(
        token,
        { id: '1', kind: 'sleep', ...night },
        { id: '1', kind: 'exercise', type: 'running', ...night }
      )
    ).toEqual(['imported', 'imported']);
    expect(await records()).toHaveLength(2);
  });
});

describe('what the source changes', () => {
  it('changes the record', async () => {
    await send(token, { id: 'gha_1', ...night });
    const later = { startMs: night.startMs, endMs: night.endMs + 30 * min };
    expect(await send(token, { id: 'gha_1', ...later })).toEqual(['updated']);

    const [record] = await records();
    expect(record.end.toMillis()).toBe(later.endMs);
    expect(record.duration).toBe(8 * hour + 30 * min);
    expect(await totals('sleepAid')).toEqual([8 * hour + 30 * min, 1]);
    expect(await send(token, { id: 'gha_1', ...later })).toEqual(['unchanged']);
  });

  it('deletes the record when the session is deleted, for good', async () => {
    await send(token, { id: 'gha_1', ...night });
    const deleted = { id: 'gha_1', ...night, deleted: true };
    expect(await send(token, deleted)).toEqual(['removed']);
    expect(await records()).toHaveLength(0);
    expect(await totals('sleepAid')).toEqual([0, 0]);

    // Sending the deletion again does not bring the record back.
    expect(await send(token, deleted)).toEqual(['removed']);
    expect(await records()).toHaveLength(0);
    expect((await ledger('gha_1'))?.state).toBe('removed_upstream');
  });

  it('ignores the deletion of what it never got', async () => {
    expect(await send(token, { id: 'gha_9', ...night, deleted: true })).toEqual([
      'ignored',
    ]);
    expect(await ledger('gha_9')).toBeUndefined();
  });
});

describe('what the user did to an imported record', () => {
  it('is kept when the user edited it', async () => {
    await send(token, { id: 'gha_1', ...night });
    const [record] = await records();
    const edited = Timestamp.fromMillis(night.startMs + 15 * min);
    await db.collection('records').doc(record.rid).update({
      start: edited,
      duration: 8 * hour - 15 * min,
    });

    const changed = { id: 'gha_1', startMs: night.startMs, endMs: night.endMs + hour };
    expect(await send(token, changed)).toEqual(['kept_user_edit']);
    expect(await send(token, { ...changed, deleted: true })).toEqual([
      'kept_user_edit',
    ]);
    const [after] = await records();
    expect(after.start.toMillis()).toBe(edited.toMillis());
    expect(after.end.toMillis()).toBe(night.endMs);
    expect((await ledger('gha_1'))?.state).toBe('detached');
  });

  it('is not an edit when only the memo changed', async () => {
    await send(token, { id: 'gha_1', ...night });
    const [record] = await records();
    await db.collection('records').doc(record.rid).update({ memo: 'slept well' });

    const later = { id: 'gha_1', startMs: night.startMs, endMs: night.endMs + hour };
    expect(await send(token, later)).toEqual(['updated']);
    const [after] = await records();
    expect(after.memo).toBe('slept well');
    expect(after.end.toMillis()).toBe(later.endMs);
  });

  it('stays deleted when the user deleted it', async () => {
    await send(token, { id: 'gha_1', ...night });
    const [record] = await records();
    await db.collection('records').doc(record.rid).delete();

    expect(await send(token, { id: 'gha_1', ...night })).toEqual([
      'kept_user_delete',
    ]);
    expect(await send(token, { id: 'gha_1', ...night, endMs: night.endMs + hour })).toEqual(
      ['kept_user_delete']
    );
    expect(await records()).toHaveLength(0);
    expect((await ledger('gha_1'))?.state).toBe('user_deleted');
  });
});

describe('a session that overlaps records', () => {
  it('is skipped when a record of the same category covers it', async () => {
    const rid = await addManualRecord(
      'sleepAid',
      night.startMs - 20 * min,
      night.endMs + 10 * min
    );
    expect(await send(token, { id: 'gha_1', ...night })).toEqual([
      'skipped_overlap',
    ]);
    expect(await records()).toHaveLength(1);
    expect(await ledger('gha_1')).toMatchObject({
      state: 'skipped_overlap',
      conflictRid: rid,
    });
    expect(await totals('sleepAid')).toEqual([0, 0]);
  });

  it('is skipped also when the record is of another activity of the category', async () => {
    await addManualRecord('restAid', night.startMs, night.endMs);
    expect(await send(token, { id: 'gha_1', ...night })).toEqual([
      'skipped_overlap',
    ]);
  });

  it('is imported when the record is of another category', async () => {
    await addManualRecord('workAid', night.startMs, night.endMs);
    expect(await send(token, { id: 'gha_1', ...night })).toEqual(['imported']);
  });

  it('is imported when a short record only reaches into it', async () => {
    await addManualRecord('restAid', night.startMs - 30 * min, night.startMs + 30 * min);
    expect(await send(token, { id: 'gha_1', ...night })).toEqual(['imported']);
  });

  it('yields to the session of a higher priority in the same request', async () => {
    const twin = { startMs: night.startMs - 2 * min, endMs: night.endMs + min };
    expect(
      await send(token, { id: 'legacy', ...twin }, { id: 'gha_1', ...night, priority: 1 })
    ).toEqual(['skipped_overlap', 'imported']);
    const [record] = await records();
    expect(record.ext?.id).toBe('gha_1');
  });

  it('is imported once the session that covered it is deleted', async () => {
    const twin = { startMs: night.startMs - 2 * min, endMs: night.endMs + min };
    await send(token, { id: 'legacy', ...twin });
    expect(await send(token, { id: 'gha_1', ...night })).toEqual(['skipped_overlap']);

    expect(await send(token, { id: 'legacy', ...twin, deleted: true })).toEqual([
      'removed',
    ]);
    const [record] = await records();
    expect(record.ext?.id).toBe('gha_1');
    expect((await ledger('gha_1'))?.state).toBe('imported');
    expect(await totals('sleepAid')).toEqual([8 * hour, 1]);
  });
});

describe('a session without a place', () => {
  it('waits while the import is disabled', async () => {
    await refsOf(db, uid).config.update({ enabled: false });
    expect(await send(token, { id: 'gha_1', ...night })).toEqual(['pending']);
    expect(await records()).toHaveLength(0);
    expect((await ledger('gha_1'))?.state).toBe('pending');
  });

  it('is skipped when there is no activity for it', async () => {
    await refsOf(db, uid).config.update({ sleepAid: 'goneAid' });
    expect(await send(token, { id: 'gha_1', ...night })).toEqual([
      'skipped_unmapped',
    ]);
    expect(await records()).toHaveLength(0);
  });
});

describe('a request', () => {
  const body = (items: unknown[]) => ({ version: 1, source, items });

  it('is refused without a valid token', async () => {
    const valid = body([toWire({ id: 'gha_1', ...night })]);
    expect((await post('nonsense', valid)).code).toBe(401);
    expect((await post(token.slice(0, -1) + 'x', valid)).code).toBe(401);
    expect((await post(token, valid, 'GET')).code).toBe(405);

    await revokeIngestToken(db, uid);
    expect((await post(token, valid)).code).toBe(401);
    expect(await records()).toHaveLength(0);
  });

  it('is refused when the token was replaced', async () => {
    const replaced = await seedUser();
    const valid = body([toWire({ id: 'gha_1', ...night })]);
    expect((await post(token, valid)).code).toBe(401);
    expect((await post(replaced, valid)).code).toBe(200);
  });

  it('is refused once the data of the user is gone', async () => {
    await refsOf(db, uid).cache.delete();
    const answer = await post(token, body([toWire({ id: 'gha_1', ...night })]));
    expect(answer.code).toBe(401);
    expect(await ledger('gha_1')).toBeUndefined();
  });

  it('is refused as a whole when it cannot be read', async () => {
    expect((await post(token, { version: 2, source, items: [] })).code).toBe(400);
    expect((await post(token, 'text')).code).toBe(400);
  });

  it('answers for an invalid item without failing the others', async () => {
    const answer = await post(
      token,
      body([
        { ...toWire({ id: 'bad', ...night }), start: '2026-11-22 10:00:00.000Z' },
        { ...toWire({ id: 'a/b', ...night }) },
        { ...toWire({ id: 'meal', ...night }), kind: 'meal' },
        toWire({ id: 'gha_1', ...night }),
      ])
    );
    expect(answer.code).toBe(200);
    expect(answer.body).toEqual({
      results: [
        { id: 'bad', status: 'rejected', reason: 'invalid start' },
        { id: 'a/b', status: 'rejected', reason: 'invalid id' },
        { id: 'meal', status: 'unsupported', reason: 'unknown kind' },
        { id: 'gha_1', status: 'imported' },
      ],
    });
    expect(await ledger('bad')).toMatchObject({
      state: 'rejected',
      reason: 'invalid start',
    });
  });

  it('does not let a rejection hide what was imported', async () => {
    await send(token, { id: 'gha_1', ...night });
    const answer = await post(
      token,
      body([{ ...toWire({ id: 'gha_1', ...night }), end: 'soon' }])
    );
    expect(answer.code).toBe(200);
    expect((await ledger('gha_1'))?.state).toBe('imported');
  });

  it('notes when the token was used', async () => {
    await send(token, { id: 'gha_1', ...night });
    const snapshot = await refsOf(db, uid).token.get();
    expect(snapshot.data()?.lastUsedAt).toBeInstanceOf(Timestamp);
  });
});
