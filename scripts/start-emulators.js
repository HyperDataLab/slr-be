import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const jdkDir = path.join(rootDir, '.jdk21');
const jdkBin = path.join(jdkDir, 'bin');

const env = {
  ...process.env,
  JAVA_HOME: jdkDir,
  PATH: `${jdkBin}${path.delimiter}${process.env.PATH || ''}`,
};

const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const child = spawn(
  npxCmd,
  ['firebase', 'emulators:start', '--project', 'hyperdatalab-slr'],
  { stdio: 'inherit', env, cwd: rootDir, shell: true }
);

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
