// What the import reads from and writes to Firestore.

import {
  type DocumentData,
  type DocumentSnapshot,
  FieldPath,
  FieldValue,
  type Firestore,
  type Query,
  type QuerySnapshot,
  Timestamp,
  type Transaction,
} from 'firebase-admin/firestore';
import {
  type CachedActivities,
  type ImportConfig,
  type Interval,
  type ItemSrc,
  type ItemStatus,
  type Kind,
  type LedgerData,
  type LedgerState,
  type ValidItem,
  hasOwn,
  kinds,
  ledgerId,
  maxRecordSpanMs,
} from './model';
import { type RecordFacts, RecordPool, evaluate } from './evaluate';

export function refsOf(db: Firestore, uid: string) {
  const user = db.collection('users').doc(uid);
  return {
    token: user.collection('private').doc('ingestToken'),
    config: user.collection('integrations').doc('external'),
    imports: user.collection('imports'),
    cache: db.collection('cache').doc(uid),
    records: db.collection('records'),
  };
}

// The client writes this document, so nothing about it is taken for granted.
export function parseConfig(data: DocumentData | undefined): ImportConfig {
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  const exerciseAids = {} as { [type: string]: string };
  const rawAids = data?.exerciseAids;
  if (typeof rawAids === 'object' && rawAids !== null) {
    for (const [type, aid] of Object.entries(rawAids)) {
      if (typeof aid === 'string' && aid) exerciseAids[type] = aid;
    }
  }
  return {
    enabled: data?.enabled === true,
    sleepAid: str(data?.sleepAid),
    exerciseDefaultAid: str(data?.exerciseDefaultAid),
    exerciseAids,
  };
}

function millis(value: unknown): number | null {
  return value instanceof Timestamp ? value.toMillis() : null;
}

// The frames of a record: the time that was measured.
export function framesOf(data: DocumentData): Interval[] {
  const frames = [] as Interval[];
  if (Array.isArray(data.subs) && data.subs.length > 0) {
    for (const sub of data.subs) {
      const startMs = millis(sub?.start);
      const endMs = millis(sub?.end);
      if (startMs !== null && endMs !== null && startMs < endMs) {
        frames.push({ startMs, endMs });
      }
    }
    return frames;
  }
  const startMs = millis(data.start);
  const endMs = millis(data.end);
  if (startMs !== null && endMs !== null && startMs < endMs) {
    frames.push({ startMs, endMs });
  }
  return frames;
}

// Null when the record is gone, or is not a record of the user.
export function factsOf(
  snapshot: DocumentSnapshot,
  uid: string
): RecordFacts | null {
  const data = snapshot.data();
  if (!data || data.uid !== uid) return null;
  const startMs = millis(data.start);
  const endMs = millis(data.end);
  if (typeof data.aid !== 'string' || startMs === null || endMs === null) {
    return null;
  }
  return {
    aid: data.aid,
    startMs,
    endMs,
    duration: typeof data.duration === 'number' ? data.duration : NaN,
    hasSubs: Array.isArray(data.subs) && data.subs.length > 0,
  };
}

const ledgerStates: readonly LedgerState[] = [
  'pending',
  'imported',
  'skipped_overlap',
  'skipped_unmapped',
  'removed_upstream',
  'user_deleted',
  'detached',
  'rejected',
];

export function ledgerOf(snapshot: DocumentSnapshot): LedgerData | null {
  const data = snapshot.data();
  if (!data || !ledgerStates.includes(data.state)) return null;
  return data as LedgerData;
}

// The session a ledger entry stands for, or null when it has none to decide
// about.
export function itemOf(ledger: LedgerData): ValidItem | null {
  if (!ledger.src || !kinds.includes(ledger.kind)) return null;
  return { id: ledger.externalId, kind: ledger.kind, src: ledger.src };
}

// Firestore refuses undefined values.
function cleanSrc(src: ItemSrc): ItemSrc {
  const res: ItemSrc = {
    startMs: src.startMs,
    endMs: src.endMs,
    deleted: src.deleted,
    priority: src.priority,
  };
  if (src.type !== undefined) res.type = src.type;
  if (src.title !== undefined) res.title = src.title;
  return res;
}

export function sameSrc(a: ItemSrc, b: ItemSrc) {
  return (
    a.startMs === b.startMs &&
    a.endMs === b.endMs &&
    a.deleted === b.deleted &&
    a.priority === b.priority &&
    a.type === b.type &&
    a.title === b.title
  );
}

function cleanLedger(data: LedgerData): DocumentData {
  const res: DocumentData = {
    source: data.source,
    kind: data.kind,
    externalId: data.externalId,
    state: data.state,
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (data.src) res.src = cleanSrc(data.src);
  if (data.rid !== undefined) res.rid = data.rid;
  if (data.written) res.written = { ...data.written };
  if (data.conflictRid !== undefined) res.conflictRid = data.conflictRid;
  if (data.reason !== undefined) res.reason = data.reason;
  return res;
}

interface Reader {
  get(query: Query): Promise<QuerySnapshot>;
}

// One run of the import for one user: a transaction, or a preview that
// writes nothing when `tx` is null.
export class Run {
  readonly pool = new RecordPool();
  readonly refs;
  private cacheDelta = new Map<string, { duration: number; count: number }>();
  private previewCount = 0;

  private constructor(
    readonly db: Firestore,
    readonly tx: Transaction | null,
    readonly uid: string,
    readonly config: ImportConfig,
    readonly activities: CachedActivities
  ) {
    this.refs = refsOf(db, uid);
  }

  // Null when the user has no cache, which is the case once the account is
  // being deleted.
  static async start(
    db: Firestore,
    tx: Transaction | null,
    uid: string,
    override?: Partial<ImportConfig>
  ): Promise<Run | null> {
    const refs = refsOf(db, uid);
    const [cache, config] = tx
      ? await tx.getAll(refs.cache, refs.config)
      : await db.getAll(refs.cache, refs.config);
    if (!cache.exists) return null;
    const activities = cache.data()?.activities;
    return new Run(
      db,
      tx,
      uid,
      { ...parseConfig(config.data()), ...override },
      typeof activities === 'object' && activities !== null ? activities : {}
    );
  }

  private get reader(): Reader {
    const tx = this.tx;
    return tx ? { get: (q) => tx.get(q) } : { get: (q) => q.get() };
  }

  private categoryOf(aid: unknown) {
    if (typeof aid !== 'string' || !hasOwn(this.activities, aid)) return null;
    const cid = this.activities[aid]?.cid;
    return typeof cid === 'string' && cid ? cid : null;
  }

  // Loads the records that may overlap the given sessions.
  async loadPool(sessions: Interval[]) {
    if (sessions.length === 0) return;
    // A record that overlaps a session ends after the session starts, and not
    // later than its own length after the session ends.
    const ranges = sessions
      .map((s) => ({ startMs: s.startMs, endMs: s.endMs + maxRecordSpanMs }))
      .sort((a, b) => a.startMs - b.startMs);
    const merged = [] as Interval[];
    for (const range of ranges) {
      const last = merged[merged.length - 1];
      if (last && range.startMs <= last.endMs) {
        last.endMs = Math.max(last.endMs, range.endMs);
      } else {
        merged.push({ ...range });
      }
    }
    const snapshots = await Promise.all(
      merged.map((range) =>
        this.reader.get(
          this.refs.records
            .where('uid', '==', this.uid)
            .where('end', '>', Timestamp.fromMillis(range.startMs))
            .where('end', '<=', Timestamp.fromMillis(range.endMs))
        )
      )
    );
    for (const snapshot of snapshots) {
      for (const doc of snapshot.docs) {
        this.pool.add({
          rid: doc.id,
          cid: this.categoryOf(doc.data().aid),
          frames: framesOf(doc.data()),
        });
      }
    }
  }

  private addToCache(aid: string, duration: number, count: number) {
    // An activity that is not in the cache has no totals to keep.
    if (!hasOwn(this.activities, aid) || !Number.isFinite(duration)) return;
    const delta = this.cacheDelta.get(aid) ?? { duration: 0, count: 0 };
    delta.duration += duration;
    delta.count += count;
    this.cacheDelta.set(aid, delta);
  }

  setLedger(id: string, data: LedgerData) {
    this.tx?.set(this.refs.imports.doc(id), cleanLedger(data));
  }

  // Notes what the source said last, when that is news.
  noteSrc(id: string, previous: ItemSrc | undefined, src: ItemSrc) {
    if (previous && sameSrc(previous, src)) return;
    this.tx?.update(this.refs.imports.doc(id), {
      src: cleanSrc(src),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  private createRecord(
    source: string,
    item: ValidItem,
    aid: string,
    cid: string
  ) {
    const { startMs, endMs, title } = item.src;
    let rid = `preview-${this.previewCount++}`;
    if (this.tx) {
      const ref = this.refs.records.doc();
      rid = ref.id;
      const data: DocumentData = {
        uid: this.uid,
        aid,
        start: Timestamp.fromMillis(startMs),
        end: Timestamp.fromMillis(endMs),
        duration: endMs - startMs,
        ext: { src: source, id: item.id, kind: item.kind },
      };
      if (title) data.memo = title;
      this.tx.set(ref, data);
    }
    this.addToCache(aid, endMs - startMs, 1);
    this.pool.add({ rid, cid, frames: [{ startMs, endMs }] });
    return rid;
  }

  updateRecord(rid: string, facts: RecordFacts, src: ItemSrc) {
    this.tx?.update(this.refs.records.doc(rid), {
      start: Timestamp.fromMillis(src.startMs),
      end: Timestamp.fromMillis(src.endMs),
      duration: src.endMs - src.startMs,
    });
    this.addToCache(facts.aid, src.endMs - src.startMs - facts.duration, 0);
    this.pool.setFrames(rid, [{ startMs: src.startMs, endMs: src.endMs }]);
  }

  deleteRecord(rid: string, facts: RecordFacts) {
    this.tx?.delete(this.refs.records.doc(rid));
    this.addToCache(facts.aid, -facts.duration, -1);
    this.pool.remove(rid);
  }

  // Decides about a session that has no record, and writes the outcome.
  // `previous` is its ledger entry so far.
  decide(
    source: string,
    item: ValidItem,
    previous: LedgerData | null
  ): { status: ItemStatus; cid?: string } {
    const id = ledgerId(source, item.kind, item.id);
    const base = {
      source,
      kind: item.kind as Kind,
      externalId: item.id,
      src: item.src,
    };
    const decision = evaluate(item, this.config, this.activities, this.pool);
    if (decision.state === 'imported') {
      const rid = this.createRecord(source, item, decision.aid, decision.cid);
      this.setLedger(id, {
        ...base,
        state: 'imported',
        rid,
        written: {
          aid: decision.aid,
          startMs: item.src.startMs,
          endMs: item.src.endMs,
        },
      });
      return { status: 'imported', cid: decision.cid };
    }
    const next: LedgerData = { ...base, state: decision.state };
    if (decision.state === 'skipped_overlap') {
      next.conflictRid = decision.conflictRid;
    }
    // Deciding the same again writes nothing.
    const same =
      previous &&
      previous.state === next.state &&
      previous.conflictRid === next.conflictRid &&
      previous.src &&
      sameSrc(previous.src, item.src);
    if (!same) this.setLedger(id, next);
    return { status: decision.state };
  }

  // Writes the totals of the activities. Call it once, after everything else.
  flush() {
    if (!this.tx) return;
    const updates = [] as (FieldPath | FieldValue)[];
    for (const [aid, delta] of this.cacheDelta) {
      // The id of an activity may hold a dot, hence the field paths.
      if (delta.duration !== 0) {
        updates.push(
          new FieldPath('activities', aid, 'duration'),
          FieldValue.increment(delta.duration)
        );
      }
      if (delta.count !== 0) {
        updates.push(
          new FieldPath('activities', aid, 'count'),
          FieldValue.increment(delta.count)
        );
      }
    }
    if (updates.length === 0) return;
    const [field, value, ...rest] = updates;
    this.tx.update(this.refs.cache, field as FieldPath, value, ...rest);
  }
}
