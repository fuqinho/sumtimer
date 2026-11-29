// These are 1st gen functions: the triggers on creating and deleting a user
// are bound to them, so the v1 API is used throughout.
import * as functions from 'firebase-functions/v1';
import type { UserRecord } from 'firebase-functions/v1/auth';
import * as logger from 'firebase-functions/logger';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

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

async function onCreateUser(user: UserRecord) {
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

async function onDeleteUser(user: UserRecord) {
  try {
    logger.log(
      'Deleting data for a leaving user. uid:' +
        user.uid +
        ' name:' +
        user.displayName
    );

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
    await getFirestore().collection('users').doc(user.uid).delete();
    await getFirestore().collection('ongoings').doc(user.uid).delete();

    logger.log('Successfully deleted data for ' + user.uid);
  } catch (e) {
    logger.error('Failed to delete data for uid: ' + user.uid, e);
  }
}

const region = 'asia-northeast2'; // Osaka as default in dev.
export const addPresetForNewUser = functions
  .region(region)
  .auth.user()
  .onCreate(onCreateUser);
export const deleteDetaForUser = functions
  .region(region)
  .auth.user()
  .onDelete(onDeleteUser);
export const createCustomToken = functions
  .region(region)
  .https.onCall((data, context) => {
    if (!context.auth) return '';
    return getAuth().createCustomToken(context.auth.uid);
  });
