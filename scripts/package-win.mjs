import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build the portable ZIP on Windows with x64 Node.js.');
}

const root = fileURLToPath(new URL('../', import.meta.url));
const release = path.join(root, 'release');
const manifest = name => JSON.parse(fs.readFileSync(path.join(root, name, 'package.json'), 'utf8'));
const { version } = manifest('');
const name = `VisualBrew-${version}-win-x64`;
fs.mkdirSync(release, { recursive: true });
const stage = fs.mkdtempSync(path.join(release, 'stage-'));
const portable = path.join(stage, name);
const runtime = path.join(portable, 'runtime');
const app = path.join(runtime, 'resources/app');

function copy(source, target, filter) {
  fs.cpSync(path.join(root, source), target, { recursive: true, filter });
}

try {
  copy('node_modules/electron/dist', runtime, file => path.basename(file) !== 'default_app.asar');
  // Electron treats "electron.exe" as a development host even with resources/app present.
  fs.renameSync(path.join(runtime, 'electron.exe'), path.join(runtime, 'VisualBrewRuntime.exe'));
  copy('LICENSE', path.join(portable, 'LICENSE'));
  copy('docs/windows-trial.md', path.join(portable, 'README.txt'));
  copy('skills/visualbrew/SKILL.md', path.join(app, 'skills/visualbrew/SKILL.md'));
  for (const dir of ['dist', 'dist-electron', 'assets']) {
    copy('apps/desktop/' + dir, path.join(app, dir), file => !file.endsWith('.map'));
  }
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({
    name: 'VisualBrew', version, type: 'module', main: manifest('apps/desktop').main,
  }));

  // Copy built workspaces as real directories. npm workspace junctions would point back to the checkout.
  for (const [pkg, target] of [['cli', 'packages/cli'], ['core', 'node_modules/@visualbrew/core']]) {
    copy(`packages/${pkg}/package.json`, path.join(app, target, 'package.json'));
    copy(`packages/${pkg}/dist`, path.join(app, target, 'dist'),
      file => fs.statSync(file).isDirectory() || file.endsWith('.js'));
  }

  // Follow the locked, hoisted production dependencies, including sharp's platform-specific DLLs.
  const modules = new Set([...Object.keys(manifest('packages/core').dependencies), '@img/sharp-win32-x64']);
  for (const module of modules) {
    const dir = 'node_modules/' + module;
    copy(dir, path.join(app, dir));
    for (const dependency of Object.keys(manifest(dir).dependencies ?? {})) modules.add(dependency);
  }
  for (const module of ['react', 'react-dom', 'scheduler', 'lucide-react']) {
    copy(`node_modules/${module}/LICENSE`, path.join(portable, 'licenses', module + '.txt'));
  }

  execFileSync(process.execPath, [path.join(root, 'scripts/build-win-launcher.mjs'), '--portable', portable],
    { stdio: 'inherit' });
  const zip = path.join(stage, name + '.zip');
  execFileSync(path.join(process.env.SystemRoot, 'System32/tar.exe'),
    ['-a', '-cf', path.basename(zip), name], { cwd: stage });
  const output = path.join(release, name + '.zip');
  fs.renameSync(zip, output);
  console.log('Windows portable ZIP:', output);
} finally {
  fs.rmSync(stage, { recursive: true, force: true, maxRetries: 5 });
}
