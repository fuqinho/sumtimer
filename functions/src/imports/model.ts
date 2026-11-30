// Types and constants of the import of records from external sources.
// docs/health-import-design.md describes the whole design.

import { createHash } from 'node:crypto';

export type Kind = 'sleep' | 'exercise';
export const kinds: readonly Kind[] = ['sleep', 'exercise'];

export interface Interval {
  startMs: number;
  endMs: number;
}

// What a source last told about one of its sessions.
export interface ItemSrc extends Interval {
  type?: string;
  title?: string;
  deleted: boolean;
  // A higher priority is evaluated first, and so wins over what overlaps it.
  priority: number;
}

export interface ValidItem {
  id: string;
  kind: Kind;
  src: ItemSrc;
}

export type LedgerState =
  // Received, but not turned into a record yet: the import is disabled.
  | 'pending'
  // The record `rid` was created from it.
  | 'imported'
  // A record that is already there covers it.
  | 'skipped_overlap'
  // There is no activity to put it in.
  | 'skipped_unmapped'
  // The source deleted it.
  | 'removed_upstream'
  // The user deleted the record. Final.
  | 'user_deleted'
  // The user edited the record, which is the user's own from then on. Final.
  | 'detached'
  // The item was invalid when it first came.
  | 'rejected';

// States that are evaluated again by reprocessImports.
export const reevaluableStates: readonly LedgerState[] = [
  'pending',
  'skipped_overlap',
  'skipped_unmapped',
  'removed_upstream',
];

export interface Written extends Interval {
  aid: string;
}

// users/{uid}/imports/{ledgerId}
export interface LedgerData {
  source: string;
  kind: Kind;
  externalId: string;
  state: LedgerState;
  // Missing only when the state is 'rejected'.
  src?: ItemSrc;
  // The record created from it, and what was written to that record.
  rid?: string;
  written?: Written;
  // The record that covers it, when the state is 'skipped_overlap'.
  conflictRid?: string;
  // Why it was rejected.
  reason?: string;
}

// users/{uid}/integrations/external, which the client writes.
export interface ImportConfig {
  enabled: boolean;
  sleepAid: string | null;
  exerciseDefaultAid: string | null;
  exerciseAids: { [type: string]: string };
}

// The part of cache/{uid} that the import reads.
export interface CachedActivities {
  [aid: string]: { cid?: string } | undefined;
}

export type ItemStatus =
  | 'imported'
  | 'updated'
  | 'unchanged'
  | 'removed'
  | 'pending'
  | 'skipped_overlap'
  | 'skipped_unmapped'
  | 'kept_user_edit'
  | 'kept_user_delete'
  | 'ignored'
  | 'rejected'
  | 'unsupported';

export const maxItemsPerRequest = 50;
export const maxDurationMs = 24 * 60 * 60 * 1000;
export const minDurationMs = 1000;
export const maxAgeMs = 10 * 365 * 24 * 60 * 60 * 1000;
export const maxFutureMs = 10 * 60 * 1000;
export const maxTitleLength = 200;
// A record longer than this is not found as a candidate of an overlap.
export const maxRecordSpanMs = 48 * 60 * 60 * 1000;

// The kind is part of the id, as ids of different kinds may collide.
export function ledgerId(source: string, kind: Kind, externalId: string) {
  return createHash('sha256')
    .update(`${source}:${kind}:${externalId}`)
    .digest('hex');
}

export function hasOwn(obj: object, key: string) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}
