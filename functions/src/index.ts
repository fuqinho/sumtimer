// These are 2nd gen functions, which is what the Node.js 24 runtime requires.
import { setGlobalOptions } from 'firebase-functions/v2';
import {
  type CallableRequest,
  HttpsError,
  onCall,
  onRequest,
} from 'firebase-functions/v2/https';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import {
  onUserCreated,
  onUserDeleted,
  type User,
} from 'firebase-functions/v2/identity';
import * as logger from 'firebase-functions/logger';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { handleIngestRequest } from './imports/ingest';
import { purgeImports } from './imports/purge';
import {
  type Cursor,
  applyImports,
  previewImports,
} from './imports/reprocess';
import { supersedeImports } from './imports/supersede';
import { createIngestToken, revokeIngestToken } from './imports/token';

// Start writing Firebase Functions
// https://firebase.google.com/docs/functions/typescript

initializeApp();

const presetCategories = [
  {
    label: 'lcl$catWork',
    color: '#ef5350',
    order: 1,
    activities: [{ label: 'lcl$actGeneralWork' }],
  },
  {
    label: 'lcl$catStudy',
    color: '#42a5f5',
    order: 2,
    activities: [{ label: 'lcl$actGeneralStudy' }],
  },
  {
    label: 'lcl$catExercise',
    color: '#66bb6a',
    order: 3,
    activities: [{ label: 'lcl$actWalking' }, { label: 'lcl$actRunning' }],
  },
  {
    label: 'lcl$catEntertainment',
    color: '#ffa000',
    order: 4,
    activities: [{ label: 'lcl$actVideoGame' }],
  },
  {
    label: 'lcl$catRest',
    color: '#9575cd',
    order: 5,
    activities: [{ label: 'lcl$actSleep' }],
  },
  {
    label: 'lcl$catOthers',
    color: '#8d6e63',
    order: 6,
    activities: [
      { label: 'lcl$actHouseCleaning' },
      { label: 'lcl$actShopping' },
    ],
  },
];

async function onCreateUser(user: User) {
  try {
    logger.log(
      'Adding preset for a new user. uid:' +
        user.uid +
        ' name:' +
        user.displayName
    );
    const userDoc = {
      displayName: user.displayName || '',
      email: user.email || '',
    };
    const userDocRef = getFirestore().collection('users').doc(user.uid);
    await userDocRef.create(userDoc);

    const categoryCollection = getFirestore().collection('categories');
    const activityCollection = getFirestore().collection('activities');
    const cacheDoc = {
      categories: {} as {
        [key: string]: {
          label: string;
          color: string;
          order: number;
          duration: number;
        };
      },
      activities: {} as {
        [key: string]: {
          label: string;
          cid: string;
          duration: number;
          count: number;
          updated: Timestamp;
        };
      },
    };
    for (let i = presetCategories.length - 1; i >= 0; i--) {
      const category = presetCategories[i];
      const categoryDoc = {
        uid: user.uid,
        label: category.label,
        color: category.color,
        order: category.order,
      };
      const newCategoryRef = categoryCollection.doc();
      await newCategoryRef.set(categoryDoc);

      cacheDoc.categories[newCategoryRef.id] = {
        label: categoryDoc.label,
        color: categoryDoc.color,
        order: categoryDoc.order,
        duration: 0,
      };

      for (const activity of category.activities) {
        const activityDoc = {
          uid: user.uid,
          label: activity.label,
          cid: newCategoryRef.id,
          updated: Timestamp.now(),
        };
        const newActivityRef = activityCollection.doc();
        await newActivityRef.set(activityDoc);

        cacheDoc.activities[newActivityRef.id] = {
          label: activityDoc.label,
          cid: activityDoc.cid,
          duration: 0,
          count: 0,
          updated: activityDoc.updated,
        };
      }

      const cacheDocRef = getFirestore().collection('cache').doc(user.uid);
      await cacheDocRef.set(cacheDoc);
    }
    logger.log('Successfully added presert for ' + user.uid);
  } catch (e) {
    logger.error('Failed to write preset data for a new user.', e);
  }
}

async function onDeleteUser(user: User) {
  try {
    logger.log(
      'Deleting data for a leaving user. uid:' +
        user.uid +
        ' name:' +
        user.displayName
    );

    // The token goes first, so that nothing is imported into what is being
    // deleted.
    await revokeIngestToken(getFirestore(), user.uid);

    const records = await getFirestore()
      .collection('records')
      .where('uid', '==', user.uid)
      .get();
    for (const doc of records.docs) {
      await doc.ref.delete();
    }

    const activities = await getFirestore()
      .collection('activities')
      .where('uid', '==', user.uid)
      .get();
    for (const doc of activities.docs) {
      await doc.ref.delete();
    }

    const categories = await getFirestore()
      .collection('categories')
      .where('uid', '==', user.uid)
      .get();
    for (const doc of categories.docs) {
      await doc.ref.delete();
    }

    await getFirestore().collection('cache').doc(user.uid).delete();
    // With the collections under it: the settings and the ledger of imports.
    await getFirestore().recursiveDelete(
      getFirestore().collection('users').doc(user.uid)
    );
    await getFirestore().collection('ongoings').doc(user.uid).delete();

    logger.log('Successfully deleted data for ' + user.uid);
  } catch (e) {
    logger.error('Failed to delete data for uid: ' + user.uid, e);
  }
}

// Osaka as default in dev.
setGlobalOptions({ region: 'asia-northeast2' });

// The names differ from the ones of the 1st gen functions that these replaced
// (addPresetForNewUser, deleteDetaForUser and createCustomToken): a function
// cannot be turned from 1st gen into 2nd gen under the same name.
export const addPresetOnUserCreated = onUserCreated((event) =>
  onCreateUser(event.data)
);
export const deleteDataOnUserDeleted = onUserDeleted((event) =>
  onDeleteUser(event.data)
);
export const issueCustomToken = onCall((request) => {
  if (!request.auth) return '';
  return getAuth().createCustomToken(request.auth.uid);
});

// ---------------------------------------------------------------------------
// Import of records from external sources. See docs/health-import-design.md.

function uidOf(request: CallableRequest) {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in first.');
  }
  return request.auth.uid;
}

function cursorOf(value: unknown): Cursor | null {
  const cursor = value as Partial<Cursor> | null | undefined;
  if (
    typeof cursor?.priority !== 'number' ||
    typeof cursor.startMs !== 'number' ||
    typeof cursor.id !== 'string'
  ) {
    return null;
  }
  return { priority: cursor.priority, startMs: cursor.startMs, id: cursor.id };
}

// How long a call works before it returns for the client to call again.
const callBudgetMs = 40 * 1000;

// A source sends sessions here with the token of a user. The function is
// public, and the token is what authorizes a request.
export const ingestExternalRecords = onRequest(
  { invoker: 'public', maxInstances: 2, timeoutSeconds: 60, memory: '512MiB' },
  (req, res) => handleIngestRequest(getFirestore(), req, res)
);

export const createImportToken = onCall(async (request) => ({
  token: await createIngestToken(getFirestore(), uidOf(request)),
}));

export const revokeImportToken = onCall(async (request) => {
  await revokeIngestToken(getFirestore(), uidOf(request));
});

export const previewPendingImports = onCall(
  { timeoutSeconds: 120, memory: '512MiB' },
  (request) => previewImports(getFirestore(), uidOf(request))
);

export const applyPendingImports = onCall(
  { timeoutSeconds: 120 },
  (request) =>
    applyImports(
      getFirestore(),
      uidOf(request),
      cursorOf(request.data?.after),
      callBudgetMs
    )
);

export const purgeImportedRecords = onCall(
  { timeoutSeconds: 120 },
  (request) => purgeImports(getFirestore(), uidOf(request), callBudgetMs)
);

export const supersedeImportsOnRecordCreated = onDocumentCreated(
  'records/{rid}',
  async (event) => {
    await supersedeImports(getFirestore(), event.params.rid);
  }
);
