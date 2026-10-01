import { spawn } from 'child_process';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(rootDir, '.env') });

const jdkDir = path.join(rootDir, '.jdk21');
const jdkBin = path.join(jdkDir, 'bin');
const projectId = process.env.FIREBASE_PROJECT_ID || 'systematic-literature-re-52b46';
const emulatorDataDir = '.firebase-emulator-data';

const env = {
  ...process.env,
  JAVA_HOME: jdkDir,
  PATH: `${jdkBin}${path.delimiter}${process.env.PATH || ''}`,
};

const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const child = spawn(
  npxCmd,
  [
    'firebase',
    'emulators:start',
    '--project', projectId,
    '--import', emulatorDataDir,
    '--export-on-exit', emulatorDataDir,
  ],
  { stdio: 'inherit', env, cwd: rootDir, shell: true }
);

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
