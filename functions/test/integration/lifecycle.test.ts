import { beforeEach, describe, expect, it } from 'vitest';
import { purgeImports } from '../../src/imports/purge';
import { applyImports, previewImports } from '../../src/imports/reprocess';
import { refsOf } from '../../src/imports/store';
import { supersedeImports } from '../../src/imports/supersede';
import {
  addManualRecord,
  clearFirestore,
  db,
  ledger,
  records,
  seedUser,
  send,
  totals,
  uid,
} from './harness';

const hour = 3600000;
const min = 60000;
const day = 24 * hour;
const base = Math.floor(Date.now() / hour) * hour - 10 * day;
const nightOf = (n: number) => ({
  startMs: base + n * day,
  endMs: base + n * day + 8 * hour,
});
const budgetMs = 60000;

let token: string;
beforeEach(async () => {
  await clearFirestore();
  token = await seedUser();
});

const config = () => refsOf(db, uid).config;

describe('what was received while the import was disabled', () => {
  beforeEach(async () => {
    await config().update({ enabled: false });
    // Three nights, the second of which the user recorded with the timer, and
    // a walk during work.
    await addManualRecord('sleepAid', nightOf(1).startMs + 10 * min, nightOf(1).endMs);
    await addManualRecord('workAid', nightOf(2).startMs + 10 * hour, nightOf(2).startMs + 14 * hour);
    expect(
      await send(
        token,
        { id: 'n0', ...nightOf(0) },
        { id: 'n1', ...nightOf(1) },
        { id: 'n2', ...nightOf(2) },
        {
          id: 'walk',
          kind: 'exercise',
          type: 'walking',
          startMs: nightOf(2).startMs + 11 * hour,
          endMs: nightOf(2).startMs + 11 * hour + 20 * min,
        }
      )
    ).toEqual(['pending', 'pending', 'pending', 'pending']);
  });

  it('is previewed without writing anything', async () => {
    const preview = await previewImports(db, uid);
    expect(preview).toMatchObject({
      counts: {
        sleep: { imported: 2, skipped_overlap: 1 },
        exercise: { imported: 1 },
      },
      exerciseTypes: { walking: 1 },
      // The walk lies in a record of work.
      coveredElsewhere: 1,
      fromMs: nightOf(0).startMs,
    });
    expect(preview?.coveredElsewhereSamples[0]).toMatchObject({ type: 'walking' });
    // The types are counted also once the sessions are imported.
    await config().update({ enabled: true });
    await applyImports(db, uid, null, budgetMs);
    expect((await previewImports(db, uid))?.exerciseTypes).toEqual({ walking: 1 });
  });

  it('does not write anything when it is previewed', async () => {
    await previewImports(db, uid);
    expect(await records()).toHaveLength(2);
    expect((await ledger('n0'))?.state).toBe('pending');
  });

  it('stays pending when it is applied before the import is enabled', async () => {
    const applied = await applyImports(db, uid, null, budgetMs);
    expect(applied).toEqual({ counts: { pending: 4 }, next: null });
    expect(await records()).toHaveLength(2);
  });

  it('is imported once the import is enabled and applied', async () => {
    await config().update({ enabled: true });
    const applied = await applyImports(db, uid, null, budgetMs);
    expect(applied).toEqual({
      counts: { imported: 3, skipped_overlap: 1 },
      next: null,
    });
    expect(await records()).toHaveLength(5);
    expect(await totals('sleepAid')).toEqual([16 * hour, 2]);
    expect(await totals('walk.aid')).toEqual([20 * min, 1]);
    expect((await ledger('n1'))?.state).toBe('skipped_overlap');

    // Applying again changes nothing.
    expect(await applyImports(db, uid, null, budgetMs)).toEqual({
      counts: { skipped_overlap: 1 },
      next: null,
    });
    expect(await records()).toHaveLength(5);
  });

  it('is imported after the record that covered it is deleted', async () => {
    await config().update({ enabled: true });
    await applyImports(db, uid, null, budgetMs);
    const manual = (await records()).find((r) => !r.ext && r.aid === 'sleepAid');
    await db.collection('records').doc(manual!.rid).delete();

    expect((await applyImports(db, uid, null, budgetMs)).counts).toEqual({
      imported: 1,
    });
    expect((await ledger('n1'))?.state).toBe('imported');
  });
});

describe('many sessions', () => {
  it('are applied in several calls when the time runs out', async () => {
    await config().update({ enabled: false });
    const walk = (n: number) => ({
      id: `w${n}`,
      kind: 'exercise',
      type: 'walking',
      startMs: base + n * hour,
      endMs: base + n * hour + 20 * min,
    });
    const walks = Array.from({ length: 60 }, (_, n) => walk(n));
    await send(token, ...walks.slice(0, 50));
    await send(token, ...walks.slice(50));
    await config().update({ enabled: true });

    // No time at all: a call does one chunk, and tells where to go on.
    const first = await applyImports(db, uid, null, -1);
    expect(first.counts).toEqual({ imported: 50 });
    expect(first.next).toEqual({ priority: 0, startMs: walk(49).startMs, id: 'w49' });
    const second = await applyImports(db, uid, first.next, -1);
    expect(second).toEqual({ counts: { imported: 10 }, next: null });
    expect(await records()).toHaveLength(60);
    expect(await totals('walk.aid')).toEqual([60 * 20 * min, 60]);
  });
});

describe('a session that got no activity', () => {
  it('is imported after the settings are fixed', async () => {
    await config().update({ sleepAid: null });
    expect(await send(token, { id: 'n0', ...nightOf(0) })).toEqual([
      'skipped_unmapped',
    ]);
    await config().update({ sleepAid: 'sleepAid' });
    expect((await applyImports(db, uid, null, budgetMs)).counts).toEqual({
      imported: 1,
    });
  });
});

describe('a record the user makes', () => {
  it('replaces the imported record it covers', async () => {
    // The detected sleep comes first, the timer is stopped after it.
    await send(token, { id: 'n0', ...nightOf(0) });
    const rid = await addManualRecord(
      'sleepAid',
      nightOf(0).startMs - 15 * min,
      nightOf(0).endMs + 20 * min
    );
    expect(await supersedeImports(db, rid)).toBe(1);

    const left = await records();
    expect(left.map((r) => r.rid)).toEqual([rid]);
    expect(await ledger('n0')).toMatchObject({
      state: 'skipped_overlap',
      conflictRid: rid,
    });
    // The manual record was added without the client, so only the import
    // counted.
    expect(await totals('sleepAid')).toEqual([0, 0]);
    // The source sending the session again does not bring the record back.
    expect(await send(token, { id: 'n0', ...nightOf(0) })).toEqual([
      'skipped_overlap',
    ]);
  });

  it('leaves alone what it does not cover', async () => {
    await send(
      token,
      { id: 'n0', ...nightOf(0) },
      {
        id: 'walk',
        kind: 'exercise',
        type: 'walking',
        startMs: nightOf(0).startMs + 10 * hour,
        endMs: nightOf(0).startMs + 11 * hour,
      }
    );
    // Rest that reaches into the sleep, and work during the walk.
    const rest = await addManualRecord(
      'restAid',
      nightOf(0).startMs - 30 * min,
      nightOf(0).startMs + 30 * min
    );
    const work = await addManualRecord(
      'workAid',
      nightOf(0).startMs + 9 * hour,
      nightOf(0).startMs + 12 * hour
    );
    expect(await supersedeImports(db, rest)).toBe(0);
    expect(await supersedeImports(db, work)).toBe(0);
    expect(await records()).toHaveLength(4);
  });

  it('leaves alone an imported record that the user edited', async () => {
    await send(token, { id: 'n0', ...nightOf(0) });
    const [imported] = await records();
    await db.collection('records').doc(imported.rid).update({ aid: 'restAid' });
    const rid = await addManualRecord('sleepAid', nightOf(0).startMs, nightOf(0).endMs);
    expect(await supersedeImports(db, rid)).toBe(0);
    expect(await records()).toHaveLength(2);
  });

  it('does nothing when the record is an imported one, or is gone', async () => {
    await send(token, { id: 'n0', ...nightOf(0) }, { id: 'n1', ...nightOf(1) });
    const [imported] = await records();
    expect(await supersedeImports(db, imported.rid)).toBe(0);
    expect(await supersedeImports(db, 'gone')).toBe(0);
    expect(await records()).toHaveLength(2);
  });
});

describe('taking the import back', () => {
  it('deletes the imported records, and keeps the ones the user edited', async () => {
    const manual = await addManualRecord('workAid', nightOf(3).startMs, nightOf(3).endMs);
    await send(
      token,
      { id: 'n0', ...nightOf(0) },
      { id: 'n1', ...nightOf(1) },
      { id: 'n2', ...nightOf(2) }
    );
    const imported = await records();
    await db.collection('records').doc(imported[1].rid).update({ aid: 'restAid' });
    await db.collection('records').doc(imported[2].rid).delete();

    expect(await purgeImports(db, uid, budgetMs)).toEqual({
      purged: 1,
      kept: 1,
      done: true,
    });
    const left = await records();
    expect(left.map((r) => r.rid).sort()).toEqual([imported[1].rid, manual].sort());
    // Three were counted, and one was taken back. The edit and the deletion
    // above were made without the client, which would have counted them.
    expect(await totals('sleepAid')).toEqual([16 * hour, 2]);
    expect((await config().get()).data()?.enabled).toBe(false);
    expect((await ledger('n0'))?.state).toBe('pending');
    expect((await ledger('n1'))?.state).toBe('detached');
    expect((await ledger('n2'))?.state).toBe('user_deleted');
  });

  it('lets the same sessions be imported again', async () => {
    await send(token, { id: 'n0', ...nightOf(0) }, { id: 'n1', ...nightOf(1) });
    await purgeImports(db, uid, budgetMs);
    expect(await records()).toHaveLength(0);
    expect(await totals('sleepAid')).toEqual([0, 0]);

    await config().update({ enabled: true });
    expect((await applyImports(db, uid, null, budgetMs)).counts).toEqual({
      imported: 2,
    });
    expect(await totals('sleepAid')).toEqual([16 * hour, 2]);
  });
});
