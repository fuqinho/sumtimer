// The token a source sends records with. It lets its holder create records
// from sessions, and change or delete the records it created, for one user.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { refsOf } from './store';

// The uid is in the token, so that the token leads to one document without a
// query. 32 random bytes are 43 characters in base64url.
const tokenPattern = /^st1\.([A-Za-z0-9_-]{1,128})\.([A-Za-z0-9_-]{43})$/;
const uidPattern = /^[A-Za-z0-9_-]{1,128}$/;

export function hashOf(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export interface ParsedToken {
  uid: string;
  hash: string;
}

// Reads nothing: a request without a well-formed token costs no read.
export function parseAuthorization(header: unknown): ParsedToken | null {
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  const match = tokenPattern.exec(token);
  return match ? { uid: match[1], hash: hashOf(token) } : null;
}

export function sameHash(a: unknown, b: string) {
  if (typeof a !== 'string' || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export async function isValidToken(db: Firestore, token: ParsedToken) {
  const snapshot = await refsOf(db, token.uid).token.get();
  return sameHash(snapshot.data()?.hash, token.hash);
}

// Replaces the token of the user. Returns the new one, which is not stored.
export async function createIngestToken(db: Firestore, uid: string) {
  if (!uidPattern.test(uid)) {
    throw new Error('The uid cannot be part of a token.');
  }
  const token = `st1.${uid}.${randomBytes(32).toString('base64url')}`;
  const refs = refsOf(db, uid);
  const batch = db.batch();
  batch.set(refs.token, {
    hash: hashOf(token),
    createdAt: FieldValue.serverTimestamp(),
  });
  // The client cannot read the token, so the settings tell it that there is
  // one. Nothing relies on this but what the settings page shows.
  batch.set(
    refs.config,
    { tokenIssuedAt: FieldValue.serverTimestamp() },
    { merge: true }
  );
  await batch.commit();
  return token;
}

export async function revokeIngestToken(db: Firestore, uid: string) {
  const refs = refsOf(db, uid);
  const batch = db.batch();
  batch.delete(refs.token);
  batch.set(refs.config, { tokenIssuedAt: FieldValue.delete() }, { merge: true });
  await batch.commit();
}
