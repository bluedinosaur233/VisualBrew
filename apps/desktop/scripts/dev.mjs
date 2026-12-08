import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function runCmd(cmd, args, opts = {}) {
  return spawn(cmd, args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    ...opts,
  });
}

// 1. Build Electron main/preload first
const buildProc = runCmd('node', ['scripts/build-electron.mjs']);
await new Promise((resolve, reject) => {
  buildProc.on('exit', (code) =>
    code === 0 ? resolve() : reject(new Error(`Electron build exited with ${code}`))
  );
});

// 2. Start Vite dev server
const viteProc = runCmd('npx', ['vite', '--port', '5173']);

// Wait briefly for Vite port 5173 to respond
for (let i = 0; i < 40; i++) {
  try {
    const res = await fetch('http://127.0.0.1:5173');
    if (res.ok) break;
  } catch {
    // Wait and retry
  }
  await new Promise((r) => setTimeout(r, 250));
}

// 3. Launch Electron pointing at Vite dev server
const electronProc = runCmd('npx', ['electron', '.'], {
  env: {
    ...process.env,
    VITE_DEV_SERVER_URL: 'http://127.0.0.1:5173',
  },
});

electronProc.on('exit', () => {
  viteProc.kill();
  process.exit(0);
});
