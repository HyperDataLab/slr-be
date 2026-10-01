import dns from 'node:dns';
dns.setDefaultResultOrder('ipv4first');
process.env.GRPC_DNS_RESOLVER = 'native';

import admin from 'firebase-admin';
import fs from 'fs';
import path from 'path';
import { env } from './env.js';
import { logger } from './logger.js';

if (!admin.apps.length) {
  try {
    const serviceAccountPath = path.resolve(process.cwd(), 'service-account.json');
    
    const defaultBucket = env.FIREBASE_STORAGE_BUCKET || `${env.FIREBASE_PROJECT_ID}.appspot.com`;

    // 1. Explicit Email/Key from env
    if (env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY) {
      admin.initializeApp({
        credential: admin.credential.cert({
          projectId: env.FIREBASE_PROJECT_ID,
          clientEmail: env.FIREBASE_CLIENT_EMAIL,
          privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
        }),
        storageBucket: defaultBucket,
      });
      logger.info(`Firebase Admin initialized with explicit env credentials. Storage Bucket: ${defaultBucket}`);
    } 
    // 2. Service Account JSON file in backend/
    else if (fs.existsSync(serviceAccountPath)) {
      const serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));
      const accountBucket = env.FIREBASE_STORAGE_BUCKET || `${serviceAccount.project_id}.appspot.com`;
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
        storageBucket: accountBucket,
      });
      logger.info(`Firebase Admin initialized with service-account.json file. Storage Bucket: ${accountBucket}`);
    }
    // 3. Emulators or GOOGLE_APPLICATION_CREDENTIALS fallback
    else {
      admin.initializeApp({
        projectId: env.FIREBASE_PROJECT_ID,
        storageBucket: defaultBucket,
      });
      logger.info(`Firebase Admin initialized with default/emulator mode. Storage Bucket: ${defaultBucket}`);
    }
  } catch (error) {
    logger.error({ err: error }, 'Failed to initialize Firebase Admin');
  }
}

export const db: admin.firestore.Firestore = admin.firestore();
export const auth: admin.auth.Auth = admin.auth();
export const storage: admin.storage.Storage = admin.storage();

// Configure Firestore settings
db.settings({
  ignoreUndefinedProperties: true,
});
