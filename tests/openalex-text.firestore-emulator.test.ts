import { afterEach, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { FirestoreOpenAlexTextPersistence } from '../src/modules/picoc-wizard/openalex-text.persistence.js';

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST ?? '';
const isLocalFirestoreEmulator = /^(localhost|127\.0\.0\.1):\d+$/.test(emulatorHost);
const describeEmulator = isLocalFirestoreEmulator ? describe : describe.skip;
const testApps: App[] = [];
const testDatabases: Firestore[] = [];

afterEach(async () => {
  for (const firestore of testDatabases.splice(0)) {
    await firestore.doc('systemRateLimits/openalexText').delete();
  }
  await Promise.all(testApps.splice(0).map((app) => deleteApp(app)));
});

describeEmulator('OpenAlex shared limiter with Firestore Emulator', () => {
  it('admits only one simultaneous request across independent Firestore clients', async () => {
    const appA = initializeApp({ projectId: 'demo-openalex-t03' }, `openalex-text-a-${Date.now()}`);
    const appB = initializeApp({ projectId: 'demo-openalex-t03' }, `openalex-text-b-${Date.now()}`);
    testApps.push(appA, appB);
    const firestoreA = getFirestore(appA);
    const firestoreB = getFirestore(appB);
    testDatabases.push(firestoreA, firestoreB);
    await firestoreA.doc('systemRateLimits/openalexText').delete();

    const first = new FirestoreOpenAlexTextPersistence(firestoreA);
    const second = new FirestoreOpenAlexTextPersistence(firestoreB);
    const nowMs = Date.now();
    const slots = await Promise.all([
      first.acquireRateSlot(nowMs),
      second.acquireRateSlot(nowMs),
    ]);

    expect(slots.filter(({ granted }) => granted)).toHaveLength(1);
    expect(slots.filter(({ granted }) => !granted)).toEqual([{ granted: false, retryAtMs: nowMs + 1000 }]);
  });
});
