// Decides again about the sessions that have no record: the ones received
// while the import was disabled, and the ones that were skipped.

import type { Firestore } from 'firebase-admin/firestore';
import {
  type ItemStatus,
  type Kind,
  type LedgerData,
  type ValidItem,
  reevaluableStates,
} from './model';
import {
  compareForEvaluation,
  coveredByOtherCategories,
} from './evaluate';
import { Run, itemOf, ledgerOf, refsOf } from './store';

interface Entry {
  ledgerId: string;
  source: string;
  item: ValidItem;
  ledger: LedgerData;
}

// Where a run stopped: the entries after it in the order of evaluation are
// still to do.
export interface Cursor {
  priority: number;
  startMs: number;
  id: string;
}

const chunkSize = 50;

function isReevaluable(ledger: LedgerData | null): ledger is LedgerData {
  return (
    !!ledger &&
    reevaluableStates.includes(ledger.state) &&
    !!ledger.src &&
    !ledger.src.deleted
  );
}

function toEntry(ledgerId: string, ledger: LedgerData | null): Entry | null {
  if (!isReevaluable(ledger)) return null;
  const item = itemOf(ledger);
  return item ? { ledgerId, source: ledger.source, item, ledger } : null;
}

async function listEntries(db: Firestore, uid: string): Promise<Entry[]> {
  const snapshot = await refsOf(db, uid)
    .imports.where('state', 'in', [...reevaluableStates])
    .get();
  const entries = [] as Entry[];
  for (const doc of snapshot.docs) {
    const entry = toEntry(doc.id, ledgerOf(doc));
    if (entry) entries.push(entry);
  }
  return entries.sort((a, b) => compareForEvaluation(a.item, b.item));
}

export type Counts = { [status in ItemStatus]?: number };

function count(counts: Counts, status: ItemStatus) {
  counts[status] = (counts[status] ?? 0) + 1;
}

// Decides about the given ledger entries in one transaction. Returns null
// when the user has no data (any more).
async function reprocessChunk(
  db: Firestore,
  uid: string,
  ledgerIds: string[]
): Promise<Counts | null> {
  if (ledgerIds.length === 0) return {};
  return db.runTransaction(async (tx) => {
    const run = await Run.start(db, tx, uid);
    if (!run) return null;
    const snapshots = await tx.getAll(
      ...ledgerIds.map((id) => run.refs.imports.doc(id))
    );
    // Read again in the transaction: an entry may have been decided since
    // it was listed.
    const entries = [] as Entry[];
    for (const snapshot of snapshots) {
      const entry = toEntry(snapshot.id, ledgerOf(snapshot));
      if (entry) entries.push(entry);
    }
    entries.sort((a, b) => compareForEvaluation(a.item, b.item));
    if (run.config.enabled) await run.loadPool(entries.map((e) => e.item.src));

    const counts = {} as Counts;
    for (const entry of entries) {
      count(counts, run.decide(entry.source, entry.item, entry.ledger).status);
    }
    run.flush();
    return counts;
  });
}

export interface ApplyResult {
  counts: Counts;
  // Null when everything is done. Otherwise, call again with it.
  next: Cursor | null;
}

// Turns what can be imported into records, for as long as the time allows.
export async function applyImports(
  db: Firestore,
  uid: string,
  after: Cursor | null,
  budgetMs: number
): Promise<ApplyResult> {
  const deadline = Date.now() + budgetMs;
  let entries = await listEntries(db, uid);
  if (after) {
    const cursor = { id: after.id, src: after };
    entries = entries.filter((e) => compareForEvaluation(e.item, cursor) > 0);
  }
  const counts = {} as Counts;
  for (let i = 0; i < entries.length; i += chunkSize) {
    if (i > 0 && Date.now() > deadline) {
      const last = entries[i - 1].item;
      return {
        counts,
        next: {
          priority: last.src.priority,
          startMs: last.src.startMs,
          id: last.id,
        },
      };
    }
    const chunk = entries.slice(i, i + chunkSize);
    const chunkCounts = await reprocessChunk(
      db,
      uid,
      chunk.map((e) => e.ledgerId)
    );
    if (!chunkCounts) break;
    for (const [status, n] of Object.entries(chunkCounts)) {
      counts[status as ItemStatus] = (counts[status as ItemStatus] ?? 0) + n;
    }
  }
  return { counts, next: null };
}

// Decides again about what the given records kept from being imported, now
// that the records are gone.
export async function reevaluateConflicts(
  db: Firestore,
  uid: string,
  rids: string[]
) {
  const ledgerIds = [] as string[];
  // An 'in' filter takes up to 30 values.
  for (let i = 0; i < rids.length; i += 30) {
    const snapshot = await refsOf(db, uid)
      .imports.where('conflictRid', 'in', rids.slice(i, i + 30))
      .get();
    for (const doc of snapshot.docs) {
      if (ledgerOf(doc)?.state === 'skipped_overlap') ledgerIds.push(doc.id);
    }
  }
  for (let i = 0; i < ledgerIds.length; i += chunkSize) {
    await reprocessChunk(db, uid, ledgerIds.slice(i, i + chunkSize));
  }
}

interface Sample {
  kind: Kind;
  type?: string;
  title?: string;
  startMs: number;
  endMs: number;
}

export interface Preview {
  // What would happen to the sessions, by kind.
  counts: { [kind in Kind]: Counts };
  // How many sessions were received of each type of exercise, whatever
  // became of them: the settings offer an activity for each type.
  exerciseTypes: { [type: string]: number };
  // Sessions that would be imported although records of other categories
  // cover most of them.
  coveredElsewhere: number;
  coveredElsewhereSamples: Sample[];
  // The times of the earliest and the latest session.
  fromMs: number | null;
  toMs: number | null;
}

const maxSamples = 20;

// Tells what applyImports() would do if the import was enabled, without
// writing anything.
export async function previewImports(
  db: Firestore,
  uid: string
): Promise<Preview | null> {
  const run = await Run.start(db, null, uid, { enabled: true });
  if (!run) return null;
  const entries = await listEntries(db, uid);
  await run.loadPool(entries.map((e) => e.item.src));

  const exerciseTypes = {} as { [type: string]: number };
  const exercise = await run.refs.imports
    .where('kind', '==', 'exercise')
    .select('src.type')
    .get();
  for (const doc of exercise.docs) {
    const type = doc.get('src.type');
    if (typeof type === 'string') {
      exerciseTypes[type] = (exerciseTypes[type] ?? 0) + 1;
    }
  }

  const preview: Preview = {
    counts: { sleep: {}, exercise: {} },
    exerciseTypes,
    coveredElsewhere: 0,
    coveredElsewhereSamples: [],
    fromMs: null,
    toMs: null,
  };
  for (const { source, item } of entries) {
    const { src } = item;
    preview.fromMs = Math.min(preview.fromMs ?? src.startMs, src.startMs);
    preview.toMs = Math.max(preview.toMs ?? src.endMs, src.endMs);
    const decision = run.decide(source, item, null);
    count(preview.counts[item.kind], decision.status);
    if (decision.cid && coveredByOtherCategories(item, decision.cid, run.pool)) {
      preview.coveredElsewhere++;
      if (preview.coveredElsewhereSamples.length < maxSamples) {
        const sample: Sample = {
          kind: item.kind,
          startMs: src.startMs,
          endMs: src.endMs,
        };
        if (src.type) sample.type = src.type;
        if (src.title) sample.title = src.title;
        preview.coveredElsewhereSamples.push(sample);
      }
    }
  }
  return preview;
}
