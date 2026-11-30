import { DocumentData, Timestamp } from 'firebase/firestore';

export interface UserDocumentData extends DocumentData {
  displayName: string;
  email: string;
  locale?: string;
}

export interface CategoryDocumentData extends DocumentData {
  uid: string;
  label: string;
  color: string;
  order: number;
  weekGoal?: number;
}

export interface CategoryChange {
  label?: string;
  color?: string;
  order?: number;
  weekGoal?: number;
}

export interface TimestampSection {
  start: Timestamp;
  end: Timestamp;
}

export interface OngoingDocumentData extends DocumentData {
  aid: string;
  cid: string;
  recStart: Timestamp;
  curStart?: Timestamp;
  memo?: string;
  subs?: TimestampSection[];
  rid?: string;
}

export interface ActivityDocumentData extends DocumentData {
  uid: string;
  label: string;
  cid: string;
  updated: Timestamp;
}

export interface ActivityDoc {
  id: string;
  data: ActivityDocumentData;
}

export interface ActivityChange {
  label?: string;
  cid?: string;
  updated?: Timestamp;
}

export interface RecordDocumentData extends DocumentData {
  uid: string;
  aid: string;
  start: Timestamp;
  end: Timestamp;
  duration: number;
  subs?: TimestampSection[];
  memo?: string;
  // Set on a record that was imported from an external source.
  ext?: { src: string; id: string; kind: string };
}

export interface RecordDoc {
  id: string;
  data: RecordDocumentData;
}

export interface RecordChange {
  aid?: string;
  start?: Timestamp;
  end?: Timestamp;
  duration?: number;
  subs?: TimestampSection[];
  memo?: string;
}

export interface CachedCategoryData {
  label: string;
  color: string;
  order: number;
  weekGoal?: number;
}

export interface CachedCategory {
  id: string;
  data: CachedCategoryData;
}

export interface CachedActivityData {
  label: string;
  cid: string;
  duration: number;
  count: number;
  updated: Timestamp;
}

export interface CachedActivity {
  id: string;
  data: CachedActivityData;
}

export interface CacheDocumentData extends DocumentData {
  categories: {
    [key: string]: CachedCategoryData;
  };
  activities: {
    [key: string]: CachedActivityData;
  };
}

export interface ServerConfigData extends DocumentData {
  latestVersion: number;
  requiredVersion: number;
  signupDisabled: boolean;
}

// Settings of the import of records from external sources.
export interface ImportConfigData extends DocumentData {
  enabled?: boolean;
  // The activities that sleep and exercise are recorded as.
  sleepAid?: string | null;
  exerciseDefaultAid?: string | null;
  // The activities of single types of exercise.
  exerciseAids?: { [type: string]: string };
  // Set by the server while a token for sending records exists.
  tokenIssuedAt?: Timestamp;
}
