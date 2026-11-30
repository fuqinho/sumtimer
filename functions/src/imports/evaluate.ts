// The decisions of the import. Nothing here touches Firestore.

import {
  type CachedActivities,
  type ImportConfig,
  type Interval,
  type Kind,
  type LedgerData,
  type ValidItem,
  type Written,
  hasOwn,
} from './model';
import { type Candidate, coverage, findConflict } from './overlap';

// The fields of a record that tell whether the user edited it.
export interface RecordFacts {
  aid: string;
  startMs: number;
  endMs: number;
  duration: number;
  hasSubs: boolean;
}

// Whether the record still is what the import wrote. A memo does not count.
export function isUntouched(record: RecordFacts, written: Written) {
  return (
    record.aid === written.aid &&
    record.startMs === written.startMs &&
    record.endMs === written.endMs &&
    record.duration === written.endMs - written.startMs &&
    !record.hasSubs
  );
}

export type Action =
  // The user deleted the record: it stays deleted.
  | 'keep_user_delete'
  // The user edited the record: it stays as it is.
  | 'keep_user_edit'
  // The ledger is in a final state: only what the source said is noted.
  | 'keep'
  // A deletion of what was never received.
  | 'ignore'
  // The source deleted what was imported: the record goes too.
  | 'remove_record'
  // The source deleted what was not imported.
  | 'remove'
  // Nothing to do to the record.
  | 'unchanged'
  // The source changed the times: so does the record.
  | 'update'
  // There is no record: decide whether to create one.
  | 'evaluate';

// The first rule that applies decides, which is why what the user did comes
// before what the source says, and a deletion before a creation.
// `record` is the record of an imported ledger, or null when it is gone.
export function classify(
  item: ValidItem,
  ledger: LedgerData | null,
  record: RecordFacts | null
): Action {
  if (ledger && ledger.state === 'imported') {
    if (!record || !ledger.written) return 'keep_user_delete';
    if (!isUntouched(record, ledger.written)) return 'keep_user_edit';
  }
  if (ledger && (ledger.state === 'user_deleted' || ledger.state === 'detached'))
    return 'keep';

  // Whatever was rejected before is seen as new.
  const known = ledger && ledger.state !== 'rejected' ? ledger : null;
  if (item.src.deleted) {
    if (!known) return 'ignore';
    return known.state === 'imported' ? 'remove_record' : 'remove';
  }
  if (known && known.state === 'imported' && known.written) {
    const sameTimes =
      known.written.startMs === item.src.startMs &&
      known.written.endMs === item.src.endMs;
    return sameTimes ? 'unchanged' : 'update';
  }
  return 'evaluate';
}

export interface PoolRecord extends Candidate {
  // The category of the record, or null when its activity is unknown.
  cid: string | null;
}

// The records around the sessions being decided, kept up to date with what
// the same run creates, changes and deletes.
export class RecordPool {
  private records = new Map<string, PoolRecord>();

  add(record: PoolRecord) {
    this.records.set(record.rid, record);
  }

  remove(rid: string) {
    this.records.delete(rid);
  }

  setFrames(rid: string, frames: Interval[]) {
    const record = this.records.get(rid);
    if (record) record.frames = frames;
  }

  inCategory(cid: string) {
    return [...this.records.values()].filter((r) => r.cid === cid);
  }

  notInCategory(cid: string) {
    return [...this.records.values()].filter((r) => r.cid !== cid);
  }
}

export function activityOf(
  kind: Kind,
  type: string | undefined,
  config: ImportConfig,
  activities: CachedActivities
): { aid: string; cid: string } | null {
  const usable = (aid: string | null | undefined) => {
    if (typeof aid !== 'string' || !hasOwn(activities, aid)) return null;
    const cid = activities[aid]?.cid;
    return typeof cid === 'string' && cid ? { aid, cid } : null;
  };
  if (kind === 'sleep') return usable(config.sleepAid);
  const own =
    type && hasOwn(config.exerciseAids, type) ? config.exerciseAids[type] : null;
  return usable(own) ?? usable(config.exerciseDefaultAid);
}

export type Decision =
  | { state: 'pending' }
  | { state: 'skipped_unmapped' }
  | { state: 'skipped_overlap'; conflictRid: string }
  | { state: 'imported'; aid: string; cid: string };

export function evaluate(
  item: ValidItem,
  config: ImportConfig,
  activities: CachedActivities,
  pool: RecordPool
): Decision {
  if (!config.enabled) return { state: 'pending' };
  const target = activityOf(item.kind, item.src.type, config, activities);
  if (!target) return { state: 'skipped_unmapped' };
  const conflictRid = findConflict(item.src, pool.inCategory(target.cid));
  if (conflictRid) return { state: 'skipped_overlap', conflictRid };
  return { state: 'imported', ...target };
}

// Whether records of other categories cover most of the session. They do not
// keep it from being imported, but a preview points them out: the user may
// have recorded the same thing under another category.
export function coveredByOtherCategories(
  item: ValidItem,
  cid: string,
  pool: RecordPool
) {
  return coverage(item.src, pool.notInCategory(cid)) >= 0.5;
}

// The order in which sessions are decided when several are at once: the
// first one wins over the ones that overlap it.
export function compareForEvaluation(
  a: { id: string; src: { priority: number; startMs: number } },
  b: { id: string; src: { priority: number; startMs: number } }
) {
  return (
    b.src.priority - a.src.priority ||
    a.src.startMs - b.src.startMs ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}
