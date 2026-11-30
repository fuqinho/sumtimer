// Takes back what the import created, so that it can be done again with other
// settings.

import type { Firestore } from 'firebase-admin/firestore';
import { isUntouched } from './evaluate';
import { Run, factsOf, ledgerOf, refsOf } from './store';

const chunkSize = 50;

export interface PurgeResult {
  // Records that were deleted.
  purged: number;
  // Records that stay because the user edited them.
  kept: number;
  // False when the time ran out. Call again then.
  done: boolean;
}

// Deletes the imported records that the user did not edit, and makes their
// sessions pending again. The import is disabled first: it would otherwise
// bring the records right back.
export async function purgeImports(
  db: Firestore,
  uid: string,
  budgetMs: number
): Promise<PurgeResult> {
  const deadline = Date.now() + budgetMs;
  const refs = refsOf(db, uid);
  await refs.config.set({ enabled: false }, { merge: true });

  const result: PurgeResult = { purged: 0, kept: 0, done: false };
  for (;;) {
    // Every entry that is handled leaves the 'imported' state, so the list
    // gets shorter each time.
    const listed = await refs.imports
      .where('state', '==', 'imported')
      .limit(chunkSize)
      .get();
    if (listed.empty) break;
    const handled = await db.runTransaction(async (tx) => {
      const run = await Run.start(db, tx, uid);
      if (!run) return null;
      const snapshots = await tx.getAll(...listed.docs.map((d) => d.ref));
      const ledgers = snapshots
        .map((s) => ({ id: s.id, ledger: ledgerOf(s) }))
        .filter((e) => e.ledger?.state === 'imported');
      const rids = ledgers.map((e) => e.ledger!.rid).filter((r) => !!r);
      const records = new Map<string, ReturnType<typeof factsOf>>();
      if (rids.length > 0) {
        const recordSnapshots = await tx.getAll(
          ...rids.map((rid) => refs.records.doc(rid!))
        );
        recordSnapshots.forEach((s) => records.set(s.id, factsOf(s, uid)));
      }

      const counts = { purged: 0, kept: 0 };
      for (const { id, ledger } of ledgers) {
        const { rid, written, source, kind, externalId, src } = ledger!;
        const record = rid ? (records.get(rid) ?? null) : null;
        if (!record || !written) {
          run.setLedger(id, { ...ledger!, state: 'user_deleted' });
        } else if (!isUntouched(record, written)) {
          run.setLedger(id, { ...ledger!, state: 'detached' });
          counts.kept++;
        } else {
          run.deleteRecord(rid!, record);
          run.setLedger(id, { source, kind, externalId, src, state: 'pending' });
          counts.purged++;
        }
      }
      run.flush();
      return counts;
    });
    if (!handled) break;
    result.purged += handled.purged;
    result.kept += handled.kept;
    if (Date.now() > deadline) return result;
  }
  result.done = true;
  return result;
}
