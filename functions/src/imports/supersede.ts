// A record the user made wins over the imported records it overlaps, also
// when it is made after them: sleep that was detected is often imported
// before the user stops the timer that measured the same sleep.

import { type Firestore, Timestamp } from 'firebase-admin/firestore';
import { type Kind, kinds, ledgerId, maxDurationMs } from './model';
import { isUntouched } from './evaluate';
import { findConflict } from './overlap';
import { Run, factsOf, framesOf, ledgerOf } from './store';

// Deletes the imported records that the given new record covers. Returns
// how many.
export async function supersedeImports(db: Firestore, rid: string) {
  return db.runTransaction(async (tx) => {
    const created = await tx.get(db.collection('records').doc(rid));
    const data = created.data();
    // Imported records do not supersede each other.
    if (!data || data.ext || typeof data.uid !== 'string') return 0;
    if (!(data.start instanceof Timestamp) || !(data.end instanceof Timestamp))
      return 0;
    const uid = data.uid;
    const run = await Run.start(db, tx, uid);
    if (!run) return 0;
    const cid = run.activities[data.aid]?.cid;
    if (!cid) return 0;
    const candidate = { rid, frames: framesOf(data) };

    // An imported record is at most maxDurationMs long.
    const around = await tx.get(
      run.refs.records
        .where('uid', '==', uid)
        .where('end', '>', data.start)
        .where(
          'end',
          '<=',
          Timestamp.fromMillis(data.end.toMillis() + maxDurationMs)
        )
    );
    const imported = around.docs.flatMap((doc) => {
      const ext = doc.data().ext;
      if (
        doc.id === rid ||
        typeof ext?.src !== 'string' ||
        typeof ext?.id !== 'string' ||
        !kinds.includes(ext?.kind) ||
        run.activities[doc.data().aid]?.cid !== cid
      ) {
        return [];
      }
      const facts = factsOf(doc, uid);
      const id = ledgerId(ext.src, ext.kind as Kind, ext.id);
      return facts ? [{ rid: doc.id, facts, ledgerId: id }] : [];
    });
    if (imported.length === 0) return 0;
    const ledgers = await tx.getAll(
      ...imported.map((r) => run.refs.imports.doc(r.ledgerId))
    );

    let superseded = 0;
    imported.forEach((record, i) => {
      const ledger = ledgerOf(ledgers[i]);
      // A record that the user edited is the user's own, and stays.
      if (
        !ledger ||
        ledger.state !== 'imported' ||
        ledger.rid !== record.rid ||
        !ledger.written ||
        !isUntouched(record.facts, ledger.written)
      ) {
        return;
      }
      if (!findConflict(record.facts, [candidate])) return;
      run.deleteRecord(record.rid, record.facts);
      const { source, kind, externalId, src } = ledger;
      run.setLedger(record.ledgerId, {
        source,
        kind,
        externalId,
        src,
        state: 'skipped_overlap',
        conflictRid: rid,
      });
      superseded++;
    });
    run.flush();
    return superseded;
  });
}
