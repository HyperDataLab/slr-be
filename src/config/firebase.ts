import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { env } from './env.js';
import { createLogger } from './logger.js';

const logger = createLogger('DATABASE');

dns.setDefaultResultOrder('ipv4first');
process.env.GRPC_DNS_RESOLVER = 'native';

const defaultBucket =
  env.FIREBASE_STORAGE_BUCKET || `${env.FIREBASE_PROJECT_ID}.appspot.com`;

let firebaseApp = getApps()[0];

if (!firebaseApp) {
  const serviceAccountPath = path.resolve(process.cwd(), 'service-account.json');

  if (env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY) {
    firebaseApp = initializeApp({
      credential: cert({
        projectId: env.FIREBASE_PROJECT_ID,
        clientEmail: env.FIREBASE_CLIENT_EMAIL,
        privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
      }),
      projectId: env.FIREBASE_PROJECT_ID,
      storageBucket: defaultBucket,
    });
    logger.info(`Firebase Admin initialized with environment credentials. Storage bucket: ${defaultBucket}`);
  } else if (fs.existsSync(serviceAccountPath)) {
    const serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));
    const accountBucket =
      env.FIREBASE_STORAGE_BUCKET || `${serviceAccount.project_id}.appspot.com`;

    firebaseApp = initializeApp({
      credential: cert(serviceAccount),
      storageBucket: accountBucket,
    });
    logger.info(`Firebase Admin initialized with service-account.json. Storage bucket: ${accountBucket}`);
  } else {
    firebaseApp = initializeApp({
      projectId: env.FIREBASE_PROJECT_ID,
      storageBucket: defaultBucket,
    });
    logger.info(`Firebase Admin initialized in default/emulator mode. Storage bucket: ${defaultBucket}`);
  }
}

export const db = getFirestore(firebaseApp);
export const auth = getAuth(firebaseApp);
export const storage = getStorage(firebaseApp);

db.settings({
  ignoreUndefinedProperties: true,
});
