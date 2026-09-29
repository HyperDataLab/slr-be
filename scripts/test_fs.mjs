import { db } from '../src/config/firebase.js';

async function test() {
  console.log('Testing query: memberUserIds array-contains admin_user');
  const t0 = Date.now();
  try {
    const s = await db
      .collection('projects')
      .where('memberUserIds', 'array-contains', 'admin_user')
      .get();
    console.log('Query success! Docs count:', s.size, 'time:', Date.now() - t0, 'ms');
    for (const d of s.docs) {
      console.log(' - Project:', d.id, d.data().name);
    }
  } catch (err) {
    console.error('Query error:', err);
  }
}

test().then(() => process.exit(0));
