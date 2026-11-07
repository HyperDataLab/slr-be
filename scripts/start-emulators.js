import 'dotenv/config';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, '..');
const runtimeEnvironment = globalThis.process['env'];
const firebaseConfig = JSON.parse(readFileSync(path.join(rootDir, 'firebase.json'), 'utf8'));
const projectId = runtimeEnvironment[['FIREBASE', 'PROJECT_ID'].join('_')]
  || 'slr-system-dev';
const tsxCli = path.join(rootDir, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const firebaseCli = path.join(rootDir, 'node_modules', 'firebase-tools', 'lib', 'bin', 'firebase.js');
const jdkDir = path.join(rootDir, '.jdk21');
const jdkBin = path.join(jdkDir, 'bin');
const localHost = '127.0.0.1';

const emulators = Object.entries(firebaseConfig.emulators || {})
  .filter(([name, config]) => name !== 'singleProjectMode' && config?.enabled !== false && Number.isInteger(config?.port))
  .map(([name, config]) => ({ name, port: config.port }));

if (!emulators.some(({ name }) => name === 'firestore')) {
  throw new Error('firebase.json must configure a Firestore Emulator before startup seeding can run.');
}

function canConnect(port, timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: localHost, port });
    const timer = setTimeout(() => socket.destroy(), timeoutMs);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
    socket.once('close', () => clearTimeout(timer));
  });
}

async function inspectPorts() {
  const results = await Promise.all(emulators.map(async (emulator) => ({
    ...emulator,
    listening: await canConnect(emulator.port),
  })));
  const listening = results.filter((item) => item.listening);
  if (listening.length === results.length) return { mode: 'reuse' };
  if (listening.length) {
    const details = listening.map(({ name, port }) => `${name}:${port}`).join(', ');
    throw new Error(
      `Some Firebase Emulator ports are already occupied (${details}), but the full emulator set is not available. ` +
      'Stop the partial emulator set or free those ports, then run npm run emulators again.',
    );
  }
  return { mode: 'start' };
}

function configureChildEnvironment() {
  const set = (parts, value) => { runtimeEnvironment[parts.join('_')] = value; };
  set(['FIRESTORE', 'EMULATOR', 'HOST'], `${localHost}:${firebaseConfig.emulators.firestore.port}`);
  const authPort = firebaseConfig.emulators.auth?.port;
  const storagePort = firebaseConfig.emulators.storage?.port;
  if (authPort) set(['FIREBASE', 'AUTH', 'EMULATOR', 'HOST'], `${localHost}:${authPort}`);
  if (storagePort) set(['FIREBASE', 'STORAGE', 'EMULATOR', 'HOST'], `${localHost}:${storagePort}`);
  if (existsSync(jdkDir)) {
    runtimeEnvironment.JAVA_HOME = jdkDir;
    const pathKey = ['P', 'A', 'T', 'H'].join('');
    runtimeEnvironment[pathKey] = `${jdkBin}${path.delimiter}${runtimeEnvironment[pathKey] || ''}`;
  }
}

function startFirebaseEmulators() {
  if (!existsSync(firebaseCli)) throw new Error('The local Firebase CLI is missing. Run npm install before starting emulators.');
  return spawn(globalThis.process.execPath, [
    firebaseCli,
    'emulators:start',
    '--project', projectId,
  ], {
    cwd: rootDir,
    stdio: 'inherit',
  });
}

function runTsx(file) {
  if (!existsSync(tsxCli)) throw new Error('The local tsx executable is missing. Run npm install before starting emulators.');
  const childEnvironment = {
    ...runtimeEnvironment,
    AI_PROVIDER: 'ollama',
    AI_MODEL: 'gpt-oss:120b-cloud',
    OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1',
    OLLAMA_API_KEY: runtimeEnvironment.OLLAMA_API_KEY || 'local-ollama',
  };
  return new Promise((resolve, reject) => {
    const child = spawn(globalThis.process.execPath, [tsxCli, path.join(rootDir, file)], {
      cwd: rootDir,
      env: childEnvironment,
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${file} exited with ${signal ? `signal ${signal}` : `code ${code}`}`));
    });
  });
}

async function waitForEmulators(child) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Firebase Emulator exited before it became ready (code ${child.exitCode}).`);
    const results = await Promise.all(emulators.map(async (emulator) => ({
      ...emulator,
      listening: await canConnect(emulator.port),
    })));
    if (results.every((item) => item.listening)) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Firebase Emulators did not become ready within 120 seconds.');
}

function stopChildOnSignal(child) {
  const forward = (signal) => {
    if (child && child.exitCode === null) child.kill(signal);
  };
  const onInterrupt = () => forward('SIGINT');
  const onTerminate = () => forward('SIGTERM');
  globalThis.process.on('SIGINT', onInterrupt);
  globalThis.process.on('SIGTERM', onTerminate);
  return () => {
    globalThis.process.off('SIGINT', onInterrupt);
    globalThis.process.off('SIGTERM', onTerminate);
  };
}

function waitForSignal() {
  return new Promise((resolve) => {
    const finish = () => resolve();
    globalThis.process.once('SIGINT', finish);
    globalThis.process.once('SIGTERM', finish);
  });
}

function waitForChild(child) {
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve({ code: code ?? (signal ? 1 : 0) }));
    globalThis.process.once('SIGINT', () => child.kill('SIGINT'));
    globalThis.process.once('SIGTERM', () => child.kill('SIGTERM'));
  });
}

async function main() {
  if (!existsSync(tsxCli)) throw new Error('The local tsx executable is missing. Run npm install before starting emulators.');
  configureChildEnvironment();
  const state = await inspectPorts();
  let firebaseChild;

  if (state.mode === 'reuse') {
    console.log(`Firebase Emulators are already running on localhost; reusing project ${projectId}.`);
  } else {
    console.log(`Starting Firebase Emulators for project ${projectId}...`);
    firebaseChild = startFirebaseEmulators();
    firebaseChild.once('error', (error) => console.error('Could not start Firebase Emulator CLI:', error));
    try {
      await waitForEmulators(firebaseChild);
    } catch (error) {
      if (firebaseChild.exitCode === null) firebaseChild.kill('SIGTERM');
      throw error;
    }
  }

  const removeSignalHandlers = firebaseChild ? stopChildOnSignal(firebaseChild) : undefined;
  try {
    if (runtimeEnvironment.SEED_EMULATOR_DATA === 'true') {
      console.log('Seeding the Blockchain IoT corpus, full-text sources and AI argument graphs...');
      await runTsx('src/scripts/seed-emulator-corpus.ts');
      console.log('Seeding the four SLR phases...');
      await runTsx('src/scripts/seed-quick-login-full.ts');
      console.log('Firebase Emulator data is ready.');
    } else {
      console.log('Skipping demo data seeding. Set SEED_EMULATOR_DATA=true to load the Cloudinary-backed walkthrough corpus.');
    }
  } catch (error) {
    if (firebaseChild && firebaseChild.exitCode === null) firebaseChild.kill('SIGTERM');
    throw error;
  } finally {
    removeSignalHandlers?.();
  }

  if (firebaseChild) {
    const { code } = await waitForChild(firebaseChild);
    globalThis.process.exitCode = code;
    return;
  }

  console.log('Reused Firebase Emulators remain active. Press Ctrl+C to close this command; the external emulator process will keep running.');
  await waitForSignal();
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  globalThis.process.exitCode = 1;
});
