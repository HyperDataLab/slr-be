import { auth, db } from '../config/firebase.js';
import { env } from '../config/env.js';

const projectId = process.argv[2] || 'uGyEd8DWoWpKVCDeHWan';
const reviewers = Array.from({ length: 5 }, (_, index) => {
  const number = index + 1;
  return {
    uid: `reviewer_test_${number}`,
    email: `reviewer${number}@slr.local`,
    displayName: `Test Reviewer ${number}`,
  };
});

const ensureAuthUser = async (reviewer: (typeof reviewers)[number]) => {
  try {
    return await auth.getUser(reviewer.uid);
  } catch {
    try {
      return await auth.createUser({
        uid: reviewer.uid,
        email: reviewer.email,
        displayName: reviewer.displayName,
        password: env.SEED_REVIEWER_PASSWORD,
      });
    } catch {
      // The configured Firebase project may not have Identity Toolkit enabled.
      // DEV_AUTH still uses these stable UIDs for local password login.
      return { uid: reviewer.uid } as const;
    }
  }
};

const main = async () => {
  if (!env.SEED_REVIEWER_PASSWORD) {
    throw new Error('SEED_REVIEWER_PASSWORD must be set before creating test reviewers');
  }

  const projectRef = db.collection('projects').doc(projectId);
  const projectSnapshot = await projectRef.get();
  if (!projectSnapshot.exists) {
    throw new Error(`Project ${projectId} does not exist`);
  }

  const existingProject = projectSnapshot.data() as { memberUserIds?: string[] };
  const existingMemberIds = Array.isArray(existingProject.memberUserIds)
    ? existingProject.memberUserIds
    : [];
  const now = new Date().toISOString();

  for (const reviewer of reviewers) {
    const authUser = await ensureAuthUser(reviewer);
    const userRef = db.collection('users').doc(authUser.uid);
    const memberRef = projectRef.collection('members').doc(authUser.uid);

    await userRef.set({
      uid: authUser.uid,
      email: reviewer.email,
      displayName: reviewer.displayName,
      username: reviewer.email.split('@')[0],
      globalRole: 'USER',
      updatedAt: now,
    }, { merge: true });

    await memberRef.set({
      userId: authUser.uid,
      role: 'REVIEWER',
      email: reviewer.email,
      fullName: reviewer.displayName,
      joinedAt: now,
      updatedAt: now,
    }, { merge: true });
  }

  await projectRef.update({
    memberUserIds: Array.from(new Set([...existingMemberIds, ...reviewers.map((reviewer) => reviewer.uid)])),
    updatedAt: now,
  });

  console.log(JSON.stringify({
    projectId,
    users: reviewers.map(({ email, displayName }) => ({ email, displayName })),
    role: 'REVIEWER',
  }, null, 2));
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
