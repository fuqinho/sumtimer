// A user in the Firestore emulator, and a source that sends for that user.

import { getApps, initializeApp } from 'firebase-admin/app';
import { Timestamp, getFirestore } from 'firebase-admin/firestore';
import { handleIngestRequest } from '../../src/imports/ingest';
import { ledgerId } from '../../src/imports/model';
import { createIngestToken } from '../../src/imports/token';
import { refsOf } from '../../src/imports/store';

const projectId = 'demo-sumtimer';
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('These tests need the Firestore emulator.');
}
if (getApps().length === 0) initializeApp({ projectId });

export const db = getFirestore();
export const uid = 'user1';
export const source = 'healthconnector';

export async function clearFirestore() {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  const res = await fetch(
    `http://${host}/emulator/v1/projects/${projectId}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
  if (!res.ok) throw new Error('Failed to clear the emulator.');
}

// Activities: sleep and rest in one category, two of exercise, one of work.
// The id of one holds a dot, as an id made by a client may.
export const activities = {
  sleepAid: 'rest',
  restAid: 'rest',
  'walk.aid': 'exercise',
  runAid: 'exercise',
  workAid: 'work',
};

export async function seedUser(config: object = {}) {
  const cached = {} as Record<string, object>;
  for (const [aid, cid] of Object.entries(activities)) {
    cached[aid] = {
      label: aid,
      cid,
      duration: 0,
      count: 0,
      updated: Timestamp.now(),
    };
  }
  const refs = refsOf(db, uid);
  await refs.cache.set({ categories: {}, activities: cached });
  await refs.config.set({
    enabled: true,
    sleepAid: 'sleepAid',
    exerciseDefaultAid: 'walk.aid',
    exerciseAids: { running: 'runAid' },
    ...config,
  });
  return createIngestToken(db, uid);
}

export interface Sent {
  id: string;
  kind?: string;
  type?: string;
  startMs: number;
  endMs: number;
  title?: string;
  deleted?: boolean;
  priority?: number;
}

export function toWire(item: Sent) {
  const { startMs, endMs, ...rest } = item;
  return {
    kind: 'sleep',
    ...rest,
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
  };
}

// Sends a request as the source would. Returns the status code and the body.
export async function post(token: string, body: unknown, method = 'POST') {
  const answer = { code: 0, body: null as unknown };
  const res = {
    status(code: number) {
      answer.code = code;
      return res;
    },
    json(body: unknown) {
      answer.body = body;
    },
  };
  await handleIngestRequest(
    db,
    { method, headers: { authorization: `Bearer ${token}` }, body },
    res
  );
  return answer;
}

// Sends sessions, and returns the status of each.
export async function send(token: string, ...items: Sent[]) {
  const answer = await post(token, {
    version: 1,
    source,
    items: items.map(toWire),
  });
  if (answer.code !== 200) {
    throw new Error(`HTTP ${answer.code}: ${JSON.stringify(answer.body)}`);
  }
  const { results } = answer.body as { results: { status: string }[] };
  return results.map((r) => r.status);
}

export async function ledger(id: string, kind: 'sleep' | 'exercise' = 'sleep') {
  const snapshot = await refsOf(db, uid)
    .imports.doc(ledgerId(source, kind, id))
    .get();
  return snapshot.data();
}

// The records of the user, by the time they end.
export async function records() {
  const snapshot = await db
    .collection('records')
    .where('uid', '==', uid)
    .orderBy('end')
    .get();
  return snapshot.docs.map((doc) => ({ rid: doc.id, ...doc.data() })) as {
    rid: string;
    aid: string;
    start: Timestamp;
    end: Timestamp;
    duration: number;
    memo?: string;
    ext?: { src: string; id: string; kind: string };
  }[];
}

// A record as the timer of the app creates it.
export async function addManualRecord(
  aid: string,
  startMs: number,
  endMs: number
) {
  const ref = db.collection('records').doc();
  await ref.set({
    uid,
    aid,
    start: Timestamp.fromMillis(startMs),
    end: Timestamp.fromMillis(endMs),
    duration: endMs - startMs,
  });
  return ref.id;
}

// The totals of an activity in the cache, as [duration, count].
export async function totals(aid: string) {
  const snapshot = await refsOf(db, uid).cache.get();
  const activity = snapshot.data()?.activities[aid];
  return [activity.duration, activity.count];
}
