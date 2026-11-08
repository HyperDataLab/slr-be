import 'dotenv/config';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, '..');
const firebaseConfig = JSON.parse(readFileSync(path.join(rootDir, 'firebase.json'), 'utf8'));
const tsxCli = path.join(rootDir, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const firestorePort = firebaseConfig.emulators?.firestore?.port;
const authPort = firebaseConfig.emulators?.auth?.port;

if (!Number.isInteger(firestorePort) || !Number.isInteger(authPort)) {
  throw new Error('firebase.json must configure both Firestore and Auth emulators before running npm run seed.');
}

const env = {
  ...process.env,
  FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST || `127.0.0.1:${firestorePort}`,
  FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST || `127.0.0.1:${authPort}`,
};

function assertLoopback(name, value) {
  const host = value.replace(/^https?:\/\//, '').split(':')[0].replace(/^\[|\]$/g, '');
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error(`${name} must target a local emulator for npm run seed; received a non-loopback host.`);
  }
}

function canConnect(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    const timer = setTimeout(() => socket.destroy(), 1000);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

function runSeed(file, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [tsxCli, path.join(rootDir, file), ...args], {
      cwd: rootDir,
      env,
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${file} exited with ${signal ? `signal ${signal}` : `code ${code}`}`));
    });
  });
}

async function main() {
  if (!existsSync(tsxCli)) throw new Error('Local tsx is missing. Run npm install before seeding.');
  assertLoopback('FIRESTORE_EMULATOR_HOST', env.FIRESTORE_EMULATOR_HOST);
  assertLoopback('FIREBASE_AUTH_EMULATOR_HOST', env.FIREBASE_AUTH_EMULATOR_HOST);

  const firestoreReady = await canConnect(firestorePort);
  const authReady = await canConnect(authPort);
  if (!firestoreReady || !authReady) {
    throw new Error('Firebase emulators are not ready. Start them with npm run emulators, then run npm run seed in another terminal.');
  }

  console.log('Seeding base data, rich UI demo source, and Phase B Steps 3 and 4 into the local Firebase Emulators...');
  await runSeed('src/scripts/seed.ts');
  await runSeed('src/scripts/seed-slr-artifacts-demo.ts', ['rich']);
  await runSeed('src/scripts/seed-phase-b-steps.ts', ['3']);
  await runSeed('src/scripts/seed-phase-b-steps.ts', ['4']);
  await runSeed('src/scripts/seed-completed-demo.ts');
  console.log('Seed completed: Phase B Step 3 and Step 4, plus a fully populated completed demo project, are ready.');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
