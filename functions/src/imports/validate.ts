// Validation of an ingest request. Nothing here touches Firestore, and
// whatever passes is safe to build document ids and field values from.

import {
  type Kind,
  type ValidItem,
  kinds,
  maxAgeMs,
  maxDurationMs,
  maxFutureMs,
  maxItemsPerRequest,
  maxTitleLength,
  minDurationMs,
} from './model';

export type ParsedItem =
  | { ok: true; item: ValidItem }
  | {
      ok: false;
      // The id as it came, for the response.
      id: unknown;
      status: 'rejected' | 'unsupported';
      reason: string;
      // Set when the id and the kind are valid, so the rejection can be
      // noted in the ledger.
      key?: { id: string; kind: Kind };
    };

export type ParsedRequest =
  | { ok: true; source: string; items: ParsedItem[] }
  | { ok: false; error: string };

const sourcePattern = /^[a-z0-9_-]{1,32}$/;
const idPattern = /^[A-Za-z0-9_-]{1,128}$/;
const typePattern = /^[a-z0-9_]{1,64}$/;
// A time zone is required: a time without one would be read in the time zone
// of the server.
const timePattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseTime(value: unknown): number | null {
  if (typeof value !== 'string' || !timePattern.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function parseItem(raw: unknown, nowMs: number): ParsedItem {
  if (!isObject(raw)) {
    return { ok: false, id: null, status: 'rejected', reason: 'not an object' };
  }
  const id = raw.id;
  if (typeof id !== 'string' || !idPattern.test(id)) {
    return { ok: false, id, status: 'rejected', reason: 'invalid id' };
  }
  if (typeof raw.kind !== 'string' || !kinds.includes(raw.kind as Kind)) {
    return { ok: false, id, status: 'unsupported', reason: 'unknown kind' };
  }
  const kind = raw.kind as Kind;
  const reject = (reason: string): ParsedItem => ({
    ok: false,
    id,
    status: 'rejected',
    reason,
    key: { id, kind },
  });

  const startMs = parseTime(raw.start);
  const endMs = parseTime(raw.end);
  if (startMs === null) return reject('invalid start');
  if (endMs === null) return reject('invalid end');
  if (endMs - startMs < minDurationMs) return reject('too short');
  if (endMs - startMs > maxDurationMs) return reject('too long');
  if (startMs < nowMs - maxAgeMs) return reject('too old');
  if (endMs > nowMs + maxFutureMs) return reject('in the future');

  const item: ValidItem = {
    id,
    kind,
    src: { startMs, endMs, deleted: raw.deleted === true, priority: 0 },
  };
  // The type, the title and the priority are not worth losing a session for.
  if (kind === 'exercise') {
    const type =
      typeof raw.type === 'string' ? raw.type.toLowerCase() : 'other';
    item.src.type = typePattern.test(type) ? type : 'other';
  }
  if (typeof raw.title === 'string' && raw.title.trim()) {
    item.src.title = raw.title.trim().slice(0, maxTitleLength);
  }
  if (
    typeof raw.priority === 'number' &&
    Number.isInteger(raw.priority) &&
    raw.priority >= 0 &&
    raw.priority <= 9
  ) {
    item.src.priority = raw.priority;
  }
  return { ok: true, item };
}

export function parseRequest(body: unknown, nowMs: number): ParsedRequest {
  if (!isObject(body)) return { ok: false, error: 'body is not an object' };
  if (body.version !== 1) return { ok: false, error: 'unknown version' };
  if (typeof body.source !== 'string' || !sourcePattern.test(body.source)) {
    return { ok: false, error: 'invalid source' };
  }
  if (!Array.isArray(body.items)) {
    return { ok: false, error: 'items is not an array' };
  }
  if (body.items.length > maxItemsPerRequest) {
    return { ok: false, error: 'too many items' };
  }
  const seen = new Set<string>();
  const items = body.items.map((raw): ParsedItem => {
    const parsed = parseItem(raw, nowMs);
    if (!parsed.ok) return parsed;
    // One request decides once about each session.
    const key = `${parsed.item.kind}:${parsed.item.id}`;
    if (seen.has(key)) {
      return {
        ok: false,
        id: parsed.item.id,
        status: 'rejected',
        reason: 'duplicate id',
      };
    }
    seen.add(key);
    return parsed;
  });
  return { ok: true, source: body.source, items };
}
