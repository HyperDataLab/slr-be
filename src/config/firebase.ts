import admin from 'firebase-admin';
import fs from 'fs';
import path from 'path';
import { env } from './env.js';
import { logger } from './logger.js';

if (!admin.apps.length) {
  try {
    const serviceAccountPath = path.resolve(process.cwd(), 'service-account.json');
    
    // 1. Explicit Email/Key from env
    if (env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY) {
      admin.initializeApp({
        credential: admin.credential.cert({
          projectId: env.FIREBASE_PROJECT_ID,
          clientEmail: env.FIREBASE_CLIENT_EMAIL,
          privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
        }),
        storageBucket: env.FIREBASE_STORAGE_BUCKET,
      });
      logger.info('Firebase Admin initialized with explicit env credentials');
    } 
    // 2. Service Account JSON file in backend/
    else if (fs.existsSync(serviceAccountPath)) {
      const serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
        storageBucket: env.FIREBASE_STORAGE_BUCKET || `${serviceAccount.project_id}.appspot.com`,
      });
      logger.info('Firebase Admin initialized with service-account.json file');
    }
    // 3. Emulators or GOOGLE_APPLICATION_CREDENTIALS fallback
    else {
      admin.initializeApp({
        projectId: env.FIREBASE_PROJECT_ID,
        storageBucket: env.FIREBASE_STORAGE_BUCKET,
      });
      logger.info(`Firebase Admin initialized with default/emulator mode. Project ID: ${env.FIREBASE_PROJECT_ID}`);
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
