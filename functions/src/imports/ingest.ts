// Takes sessions from a source, and turns them into records.

import {
  FieldValue,
  type Firestore,
  Timestamp,
  type Transaction,
} from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
import {
  type ItemStatus,
  type LedgerData,
  type ValidItem,
  ledgerId,
} from './model';
import { type ParsedItem, parseRequest } from './validate';
import { classify, compareForEvaluation } from './evaluate';
import { Run, factsOf, ledgerOf, refsOf } from './store';
import { type ParsedToken, parseAuthorization, sameHash } from './token';
import { reevaluateConflicts } from './reprocess';

export interface ItemResult {
  id: unknown;
  status: ItemStatus;
  reason?: string;
}

// The token is not valid (any more), or the account is being deleted.
export class UnauthorizedError extends Error {}

const lastUsedIntervalMs = 24 * 60 * 60 * 1000;

interface Outcome {
  results: ItemResult[];
  // Records that were deleted because the source deleted their sessions.
  removedRids: string[];
}

async function ingestInTransaction(
  db: Firestore,
  tx: Transaction,
  token: ParsedToken,
  source: string,
  items: ParsedItem[]
): Promise<Outcome> {
  const refs = refsOf(db, token.uid);
  // Read again in the transaction: the token may have been revoked, and the
  // account deleted, since the request came in.
  const tokenSnapshot = await tx.get(refs.token);
  if (!sameHash(tokenSnapshot.data()?.hash, token.hash)) {
    throw new UnauthorizedError();
  }
  const run = await Run.start(db, tx, token.uid);
  if (!run) throw new UnauthorizedError();

  // All the reads come first, as a transaction requires.
  const keys = items.map((parsed) => {
    const key = parsed.ok ? parsed.item : parsed.key;
    return key ? ledgerId(source, key.kind, key.id) : null;
  });
  const ledgerIds = keys.filter((key): key is string => key !== null);
  const ledgers = new Map<string, LedgerData | null>();
  if (ledgerIds.length > 0) {
    const snapshots = await tx.getAll(
      ...ledgerIds.map((id) => refs.imports.doc(id))
    );
    snapshots.forEach((s) => ledgers.set(s.id, ledgerOf(s)));
  }
  const rids = [...ledgers.values()]
    .filter((l) => l?.state === 'imported' && l.rid)
    .map((l) => l!.rid!);
  const records = new Map<string, ReturnType<typeof factsOf>>();
  if (rids.length > 0) {
    const snapshots = await tx.getAll(...rids.map((r) => refs.records.doc(r)));
    snapshots.forEach((s) => records.set(s.id, factsOf(s, token.uid)));
  }

  const results = items.map(
    (parsed): ItemResult =>
      parsed.ok
        ? { id: parsed.item.id, status: 'ignored' }
        : { id: parsed.id, status: parsed.status, reason: parsed.reason }
  );
  const removedRids = [] as string[];
  const toEvaluate = [] as { index: number; item: ValidItem }[];
  const actions = items.map((parsed, index) => {
    if (!parsed.ok) return null;
    const ledger = ledgers.get(keys[index]!) ?? null;
    const record = ledger?.rid ? (records.get(ledger.rid) ?? null) : null;
    const action = classify(parsed.item, ledger, record);
    if (action === 'evaluate') toEvaluate.push({ index, item: parsed.item });
    return { action, ledger, record };
  });
  if (run.config.enabled) {
    await run.loadPool(toEvaluate.map((e) => e.item.src));
  }

  // The writes. What the source deleted or changed goes first, so that the
  // sessions decided after it see the records as they will be.
  items.forEach((parsed, index) => {
    const id = keys[index];
    if (!parsed.ok) {
      // Note a rejection, unless that would hide what is known already.
      if (id && parsed.key && !ledgers.get(id)) {
        run.setLedger(id, {
          source,
          kind: parsed.key.kind,
          externalId: parsed.key.id,
          state: 'rejected',
          reason: parsed.reason,
        });
      }
      return;
    }
    const { action, ledger, record } = actions[index]!;
    const { item } = parsed;
    const base = { source, kind: item.kind, externalId: item.id };
    switch (action) {
      case 'keep_user_delete':
        run.setLedger(id!, { ...ledger!, state: 'user_deleted', src: item.src });
        results[index].status = 'kept_user_delete';
        break;
      case 'keep_user_edit':
        run.setLedger(id!, { ...ledger!, state: 'detached', src: item.src });
        results[index].status = 'kept_user_edit';
        break;
      case 'keep':
        run.noteSrc(id!, ledger!.src, item.src);
        results[index].status =
          ledger!.state === 'user_deleted'
            ? 'kept_user_delete'
            : 'kept_user_edit';
        break;
      case 'ignore':
        break;
      case 'remove_record':
        run.deleteRecord(ledger!.rid!, record!);
        removedRids.push(ledger!.rid!);
        run.setLedger(id!, { ...base, state: 'removed_upstream', src: item.src });
        results[index].status = 'removed';
        break;
      case 'remove':
        run.setLedger(id!, { ...base, state: 'removed_upstream', src: item.src });
        results[index].status = 'removed';
        break;
      case 'unchanged':
        run.noteSrc(id!, ledger!.src, item.src);
        results[index].status = 'unchanged';
        break;
      case 'update':
        run.updateRecord(ledger!.rid!, record!, item.src);
        run.setLedger(id!, {
          ...ledger!,
          src: item.src,
          written: {
            aid: record!.aid,
            startMs: item.src.startMs,
            endMs: item.src.endMs,
          },
        });
        results[index].status = 'updated';
        break;
      case 'evaluate':
        break;
    }
  });
  toEvaluate.sort((a, b) => compareForEvaluation(a.item, b.item));
  for (const { index, item } of toEvaluate) {
    const ledger = ledgers.get(keys[index]!) ?? null;
    results[index].status = run.decide(source, item, ledger).status;
  }
  run.flush();

  const lastUsedAt = tokenSnapshot.data()?.lastUsedAt;
  if (
    !(lastUsedAt instanceof Timestamp) ||
    Date.now() - lastUsedAt.toMillis() > lastUsedIntervalMs
  ) {
    tx.update(refs.token, { lastUsedAt: FieldValue.serverTimestamp() });
  }
  return { results, removedRids };
}

// The items of a request are decided in one transaction: all of them take
// effect, or none does and the source sends them again.
export async function ingest(
  db: Firestore,
  token: ParsedToken,
  source: string,
  items: ParsedItem[]
): Promise<ItemResult[]> {
  const outcome = await db.runTransaction((tx) =>
    ingestInTransaction(db, tx, token, source, items)
  );
  if (outcome.removedRids.length > 0) {
    // What these records kept from being imported may be imported now. It is
    // not part of the request: if it fails, the user can still ask for it.
    try {
      await reevaluateConflicts(db, token.uid, outcome.removedRids);
    } catch (e) {
      logger.error('Failed to reevaluate what removed records covered.', e);
    }
  }
  return outcome.results;
}

// Whether trying again may succeed. Firestore reports the gRPC status as a
// number, and newer SDKs as a name.
export function isTransient(e: unknown) {
  const code = (e as { code?: unknown } | null)?.code;
  // DEADLINE_EXCEEDED, RESOURCE_EXHAUSTED, ABORTED, UNAVAILABLE.
  if (typeof code === 'number') return [4, 8, 10, 14].includes(code);
  if (typeof code === 'string') {
    return /deadline-exceeded|resource-exhausted|aborted|unavailable/.test(
      code
    );
  }
  return false;
}

// Like ingest(), but an item that fails every time does not fail the others:
// it would otherwise be sent again forever, with everything behind it.
async function ingestIsolating(
  db: Firestore,
  token: ParsedToken,
  source: string,
  items: ParsedItem[]
): Promise<ItemResult[]> {
  try {
    return await ingest(db, token, source, items);
  } catch (e) {
    if (e instanceof UnauthorizedError || isTransient(e)) throw e;
    logger.error('Failed to ingest a request. Trying item by item.', e);
  }
  const results = [] as ItemResult[];
  for (const item of items) {
    try {
      results.push(...(await ingest(db, token, source, [item])));
    } catch (e) {
      if (e instanceof UnauthorizedError || isTransient(e)) throw e;
      const id = item.ok ? item.item.id : item.id;
      logger.error('Failed to ingest an item.', { id, source }, e);
      results.push({ id, status: 'rejected', reason: 'internal error' });
    }
  }
  return results;
}

// The parts of the request and the response of an HTTP function that are
// used here.
export interface HttpRequest {
  method: string;
  headers: { [name: string]: string | string[] | undefined };
  body: unknown;
}

export interface HttpResponse {
  status(code: number): HttpResponse;
  json(body: unknown): unknown;
}

export async function handleIngestRequest(
  db: Firestore,
  req: HttpRequest,
  res: HttpResponse
) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method not allowed' });
    return;
  }
  const token = parseAuthorization(req.headers.authorization);
  if (!token) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }
  const parsed = parseRequest(req.body, Date.now());
  try {
    // An invalid request is told apart from an invalid token only to who
    // holds a valid token.
    const tokenSnapshot = await refsOf(db, token.uid).token.get();
    if (!sameHash(tokenSnapshot.data()?.hash, token.hash)) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const results = await ingestIsolating(
      db,
      token,
      parsed.source,
      parsed.items
    );
    res.status(200).json({ results });
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      res.status(401).json({ error: 'unauthorized' });
    } else if (isTransient(e)) {
      logger.warn('Failed to ingest a request for now.', e);
      res.status(503).json({ error: 'unavailable' });
    } else {
      // Only reading the token gets here: it cannot be blamed on an item.
      logger.error('Failed to ingest a request.', e);
      res.status(500).json({ error: 'internal' });
    }
  }
}
