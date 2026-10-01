import { db } from '../config/firebase.js';
import { env } from '../config/env.js';
import { getDevAuthAccounts } from '../modules/auth/dev-auth.js';

if (env.NODE_ENV === 'production') {
  throw new Error('Development user seeding is disabled in production');
}

const main = async () => {
  const now = new Date().toISOString();
  const accounts = getDevAuthAccounts();

  for (const account of accounts) {
    const userRef = db.collection('users').doc(account.uid);
    const current = await userRef.get();
    const username = account.email.split('@')[0];

    await userRef.set({
      uid: account.uid,
      email: account.email,
      displayName: account.displayName,
      fullName: account.displayName,
      username,
      globalRole: account.globalRole,
      isActive: true,
      createdAt: current.data()?.createdAt || now,
      updatedAt: now,
    }, { merge: true });
  }

  const roleCounts = accounts.reduce<Record<string, number>>((counts, account) => {
    counts[account.globalRole] = (counts[account.globalRole] || 0) + 1;
    return counts;
  }, {});

  console.log(JSON.stringify({ synced: accounts.length, roleCounts }));
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
