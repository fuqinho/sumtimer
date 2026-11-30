// The import of records from external sources, such as sleep and exercise
// that a watch detected. docs/health-import-design.md has the design.

import { computed, ref, watch } from 'vue';
import { defineStore, storeToRefs } from 'pinia';
import { getApp } from 'firebase/app';
import {
  collection,
  deleteField,
  doc,
  type DocumentReference,
  getCountFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  Timestamp,
  type Unsubscribe,
  where,
} from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import type { ImportConfigData } from '@/types/documents';
import { functionsRegion } from '@/common/constants';
import { useAuthStore } from '@/stores/auth-store';

// What became of the sessions that a source sent.
export const importStates = [
  'imported',
  'pending',
  'skipped_overlap',
  'skipped_unmapped',
  'rejected',
] as const;
export type ImportState = (typeof importStates)[number];
export type ImportCounts = { [state in ImportState]?: number };

export interface ImportSample {
  kind: string;
  type?: string;
  title?: string;
  startMs: number;
  endMs: number;
}

export interface ImportPreview {
  counts: { sleep: ImportCounts; exercise: ImportCounts };
  exerciseTypes: { [type: string]: number };
  coveredElsewhere: number;
  coveredElsewhereSamples: ImportSample[];
  fromMs: number | null;
  toMs: number | null;
}

interface ApplyResult {
  counts: ImportCounts;
  next: unknown;
}

interface PurgeResult {
  purged: number;
  kept: number;
  done: boolean;
}

export const useImportStore = defineStore('imports', () => {
  const authStore = useAuthStore();
  const { uid } = storeToRefs(authStore);

  const functions = getFunctions(getApp(), functionsRegion);
  const callCreateToken = httpsCallable<void, { token: string }>(
    functions,
    'createImportToken'
  );
  const callRevokeToken = httpsCallable<void, void>(
    functions,
    'revokeImportToken'
  );
  const callPreview = httpsCallable<void, ImportPreview | null>(
    functions,
    'previewPendingImports'
  );
  const callApply = httpsCallable<{ after: unknown }, ApplyResult>(
    functions,
    'applyPendingImports'
  );
  const callPurge = httpsCallable<void, PurgeResult>(
    functions,
    'purgeImportedRecords'
  );

  // Null until the settings are loaded.
  const config = ref(null as ImportConfigData | null);

  const docRef = computed(
    () =>
      doc(
        getFirestore(),
        'users',
        uid.value,
        'integrations',
        'external'
      ) as DocumentReference<ImportConfigData>
  );
  const ledger = computed(() =>
    collection(getFirestore(), 'users', uid.value, 'imports')
  );

  // The activities that imported records go to.
  const targets = computed(() => {
    const aids = new Set<string>();
    if (config.value?.sleepAid) aids.add(config.value.sleepAid);
    if (config.value?.exerciseDefaultAid) {
      aids.add(config.value.exerciseDefaultAid);
    }
    Object.values(config.value?.exerciseAids || {}).forEach((a) => aids.add(a));
    return aids;
  });

  // Where a source sends records to.
  const endpoint = computed(() => {
    const projectId = getApp().options.projectId;
    return import.meta.env.VITE_USE_EMULATOR
      ? `http://localhost:5001/${projectId}/${functionsRegion}/ingestExternalRecords`
      : `https://${functionsRegion}-${projectId}.cloudfunctions.net/ingestExternalRecords`;
  });

  let unsubscribe = null as Unsubscribe | null;
  onUpdateUid();
  watch(uid, onUpdateUid);

  function onUpdateUid() {
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
    config.value = null;
    if (uid.value) {
      unsubscribe = onSnapshot(docRef.value, (snapshot) => {
        config.value = snapshot.data() || {};
      });
    }
  }

  function isTarget(aid: string) {
    return targets.value.has(aid);
  }

  async function saveConfig(change: Partial<ImportConfigData>) {
    await setDoc(docRef.value, change, { merge: true });
  }

  // Sets the activity of a type of exercise, or clears it with null.
  async function setExerciseAid(type: string, aid: string | null) {
    await setDoc(
      docRef.value,
      { exerciseAids: { [type]: aid || deleteField() } },
      { merge: true }
    );
  }

  // Replaces the token that a source sends records with. The token is
  // returned only here: it cannot be read again.
  async function issueToken() {
    return (await callCreateToken()).data.token;
  }

  async function revokeToken() {
    await callRevokeToken();
  }

  // Tells what enabling the import would do with what was received so far.
  async function preview() {
    return (await callPreview()).data;
  }

  // Imports what was received but has no record yet. The server does it in
  // steps, as there may be a lot.
  async function apply() {
    const counts = {} as ImportCounts;
    let after = null as unknown;
    do {
      const result = (await callApply({ after })).data;
      for (const [state, n] of Object.entries(result.counts)) {
        const key = state as ImportState;
        counts[key] = (counts[key] || 0) + (n || 0);
      }
      after = result.next;
    } while (after);
    return counts;
  }

  // Disables the import, and deletes the imported records that were not
  // edited since.
  async function purge() {
    const total = { purged: 0, kept: 0 };
    for (;;) {
      const result = (await callPurge()).data;
      total.purged += result.purged;
      total.kept += result.kept;
      if (result.done) return total;
    }
  }

  async function loadCounts() {
    const counts = {} as ImportCounts;
    await Promise.all(
      importStates.map(async (state) => {
        const snapshot = await getCountFromServer(
          query(ledger.value, where('state', '==', state))
        );
        counts[state] = snapshot.data().count;
      })
    );
    return counts;
  }

  // When a source last sent something that was news.
  async function loadLastReceived(): Promise<Date | null> {
    const snapshot = await getDocs(
      query(ledger.value, orderBy('updatedAt', 'desc'), limit(1))
    );
    const updatedAt = snapshot.docs[0]?.data().updatedAt;
    return updatedAt instanceof Timestamp ? updatedAt.toDate() : null;
  }

  return {
    config,
    endpoint,
    isTarget,
    saveConfig,
    setExerciseAid,
    issueToken,
    revokeToken,
    preview,
    apply,
    purge,
    loadCounts,
    loadLastReceived,
  };
});
