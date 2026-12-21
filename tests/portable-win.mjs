// Run after npm run package:win. Only this test runner needs Node on the build machine.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const version = JSON.parse(fs.readFileSync('package.json')).version;
const zip = path.resolve(`release/VisualBrew-${version}-win-x64.zip`);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-trial-'));
const profile = path.join(temp, 'profile');
const library = path.join(profile, '本地 素材库');
const system = path.join(process.env.SystemRoot, 'System32');
const env = {
  ...process.env, USERPROFILE: profile, HOME: profile, TEMP: temp, TMP: temp,
  APPDATA: path.join(profile, 'Roaming'), LOCALAPPDATA: path.join(profile, 'Local'),
  Path: [system, path.join(system, 'WindowsPowerShell/v1.0')].join(';'),
};
for (const key of Object.keys(env)) {
  if (/^(VISUALBREW_|ELECTRON_|NODE_|npm_|VITE_)/i.test(key) || key !== 'Path' && /^path$/i.test(key)) delete env[key];
}
const options = { env, cwd: temp, windowsHide: true, encoding: 'utf8', timeout: 30000 };
const start = Date.now();
const log = step => console.log(((Date.now() - start) / 1000).toFixed(2) + 's ' + step);

function extract(label) {
  const dir = path.join(temp, label);
  fs.mkdirSync(dir);
  // Avoid passing Unicode paths through Windows tar's code-page-dependent argv.
  const archive = fs.openSync(zip, 'r');
  try {
    execFileSync('tar.exe', ['-xf', '-'], { ...options, cwd: dir, stdio: [archive, 'pipe', 'pipe'] });
  } finally {
    fs.closeSync(archive);
  }
  return path.join(dir, path.basename(zip, '.zip'));
}

function run(dir, ...args) {
  const result = spawnSync(path.join(dir, 'vbrew.exe'), [...args, '--json'], options);
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return JSON.parse(result.stdout);
}

async function desktop(dir, upgrade) {
  // Instrument only the disposable extraction. Exercise the real launcher, preload, UI and IPC,
  // substituting the folder picker and system clipboard so the user's desktop stays untouched.
  const app = path.join(dir, 'runtime/resources/app');
  const main = path.join(app, 'dist-electron/main.mjs');
  const result = path.join(dir, 'result.json');
  fs.copyFileSync('tests/portable-driver.mjs', path.join(app, 'driver.mjs'));
  fs.writeFileSync(main, "import '../driver.mjs';\n" + fs.readFileSync(main, 'utf8'));
  execFileSync(path.join(dir, 'VisualBrew.exe'), [], {
    ...options, env: { ...env, TRIAL_RESULT: result, TRIAL_LIBRARY: library, TRIAL_UPGRADE: String(upgrade) },
    stdio: 'ignore',
  });
  for (let n = 0; n < 400; n++) {
    await sleep(100);
    if (!fs.existsSync(result)) continue;
    const { pid, error, copied } = JSON.parse(fs.readFileSync(result));
    try { process.kill(pid, 0); } catch (e) {
      if (e.code !== 'ESRCH') throw e;
      assert.ifError(error);
      return copied;
    }
  }
  throw new Error('Packaged desktop did not finish');
}

try {
  for (const dir of [profile, env.APPDATA, env.LOCALAPPDATA, library]) fs.mkdirSync(dir);
  for (const name of ['node', 'git', 'npm', 'vbrew', 'ffmpeg', 'ffprobe', 'yt-dlp']) {
    assert.equal(spawnSync('where.exe', [name], options).status, 1, name + ' should be unavailable');
  }
  const first = extract("试用 A's");
  log('ZIP extracted');
  const copied = await desktop(first, false);
  log('Image imported, searched and copied. Desktop exited');
  const command = copied.match(/`(& '[^\r\n]+?vbrew\.exe' get ([\w-]+) --json)`/);
  assert.ok(command, copied);
  const [, invocation, id] = command;
  assert.equal(invocation, "& '" + path.join(first, 'vbrew.exe').replaceAll("'", "''") + "' get " + id + ' --json');
  const script = '[Console]::OutputEncoding = [Text.UTF8Encoding]::new(); ' + invocation + '; exit $LASTEXITCODE';
  const card = JSON.parse(execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
  ], { ...options, stdio: 'pipe' }));
  assert.equal(card.card.frontmatter.id, id);
  assert.ok(card.paths.original.startsWith(library + path.sep));
  assert.deepEqual(fs.readFileSync(card.paths.original), fs.readFileSync('apps/desktop/assets/icon.png'));
  log('First reference verified via copied PowerShell command');
  assert.equal(run(first, 'setup-agent', 'status').outdated_count, 0);
  assert.equal(run(first, 'search', '--q', '蓝色 海岸').items[0].id, id);
  assert.equal(spawnSync(path.join(first, 'vbrew.exe'), ['get', '--json'], options).status, 1);

  const second = extract('换包 B');
  assert.equal(run(second, 'setup-agent', 'status').outdated_count, 1);
  assert.equal(run(second, 'get', id).paths.original, card.paths.original);
  await desktop(second, true);
  const status = run(second, 'setup-agent', 'status');
  assert.equal(status.installed_count, 1);
  assert.equal(status.outdated_count, 0);
  assert.ok(fs.readFileSync(path.join(profile, '.codex/skills/visualbrew/SKILL.md'), 'utf8')
    .includes(path.join(second, 'vbrew.exe')));
  assert.equal(run(second, 'doctor').library_path, library);
  log('Fresh extraction reopened library and updated Skill');
} finally {
  await fs.promises.rm(temp, { recursive: true, force: true, maxRetries: 6 })
    .catch(error => console.warn('Could not remove test directory:', error));
}
