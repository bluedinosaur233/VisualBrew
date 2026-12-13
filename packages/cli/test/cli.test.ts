import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI_ENTRY = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../dist/index.js'
);

function runVbrew(
  args: string[],
  envExtra: Record<string, string> = {}
): { stdout: string; stderr: string; status: number } {
  try {
    const stdout = execFileSync(process.execPath, [CLI_ENTRY, ...args], {
      encoding: 'utf8',
      env: { ...process.env, ...envExtra },
    });
    return { stdout, stderr: '', status: 0 };
  } catch (err) {
    const e = err as {
      stdout?: string;
      stderr?: string;
      status?: number;
    };
    return {
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? '',
      status: e.status ?? 1,
    };
  }
}

test('CLI full workflow: add web + video clip -> inbox -> concurrent enrich + conflict -> delete sqlite + reindex -> search', () => {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-cli-test-'));
  const recipeFile = path.join(lib, 'recipe.md');
  try {
    // 1. Add web card offline -> web_capture: pending_desktop
    const addWeb = runVbrew([
      'add',
      'https://linear.app/features',
      '--note',
      '暗黑网格灵感',
      '--library',
      lib,
      '--json',
    ]);
    assert.equal(addWeb.status, 0, addWeb.stderr);
    const webJson = JSON.parse(addWeb.stdout);
    assert.equal(webJson.type, 'web');
    assert.equal(webJson.web_capture, 'pending_desktop');

    // 2. Add video clip card -> persists clip_range
    const addVideo = runVbrew([
      'add',
      'https://www.bilibili.com/video/BV1e2etest',
      '--clip-range',
      '00:12-00:25',
      '--note',
      '初始视频备注',
      '--library',
      lib,
      '--json',
    ]);
    assert.equal(addVideo.status, 0, addVideo.stderr);
    const videoJson = JSON.parse(addVideo.stdout);
    assert.equal(videoJson.type, 'video');
    assert.equal(videoJson.video_mode, 'clip');
    assert.equal(videoJson.clip_range, '00:12-00:25');

    // 3. List inbox
    const inboxRes = runVbrew(['inbox', '--library', lib, '--json']);
    assert.equal(inboxRes.status, 0);
    const inboxJson = JSON.parse(inboxRes.stdout);
    assert.equal(inboxJson.count, 2);

    // 4. Simulate concurrent user edit to user_note while Agent analyzes
    const agentGet = JSON.parse(
      runVbrew(['get', videoJson.id, '--library', lib, '--json']).stdout
    );
    const oldRecipeHash = agentGet.recipe_hash;

    const userUpdate = runVbrew([
      'update',
      videoJson.id,
      '--note',
      '用户并发修改后的新备注：开头10秒字浮出来特别帅',
      '--library',
      lib,
      '--json',
    ]);
    assert.equal(userUpdate.status, 0);

    // 5. Agent enriches with recipe-file & expected-recipe-hash -> succeeds & preserves user_note
    fs.writeFileSync(
      recipeFile,
      '### 视觉基调\n- 背景 `#0A0A0F`\n- 强调紫光 `#7C3AED`\n',
      'utf8'
    );
    const enrichRes = runVbrew([
      'enrich',
      videoJson.id,
      '--title',
      '黑底微光数据叙事动效宣传片',
      '--tags',
      '暗黑科技,Linear风,Kinetic Typography',
      '--mood',
      '克制,高级感',
      '--plain-memory',
      '黑底配淡淡紫色光晕的宣传视频，白色大字弹性弹出，整体像Linear发布会',
      '--colors',
      '#0A0A0F,#7C3AED',
      '--recipe-file',
      recipeFile,
      '--expected-recipe-hash',
      oldRecipeHash,
      '--library',
      lib,
      '--json',
    ]);
    assert.equal(enrichRes.status, 0, enrichRes.stdout + enrichRes.stderr);
    const enrichedJson = JSON.parse(enrichRes.stdout);
    assert.equal(enrichedJson.card.frontmatter.status, 'ready');
    assert.equal(
      enrichedJson.card.frontmatter.user_note,
      '用户并发修改后的新备注：开头10秒字浮出来特别帅'
    );

    // 6. Conflict check: user edits vibe_recipe, Agent tries stale expected-recipe-hash -> exit 2 + CONFLICT JSON
    const staleHash = enrichedJson.recipe_hash;
    assert.equal(
      runVbrew([
        'update',
        videoJson.id,
        '--recipe',
        '用户手改的配方内容',
        '--library',
        lib,
        '--json',
      ]).status,
      0
    );
    const conflictRes = runVbrew([
      'enrich',
      videoJson.id,
      '--recipe',
      'Agent 旧分析覆盖尝试',
      '--expected-recipe-hash',
      staleHash,
      '--library',
      lib,
      '--json',
    ]);
    assert.equal(conflictRes.status, 2);
    const conflictJson = JSON.parse(conflictRes.stdout);
    assert.equal(conflictJson.code, 'CONFLICT');

    // 7. Delete index.sqlite and run vbrew reindex
    const dbFile = path.join(lib, '.visualbrew', 'index.sqlite');
    for (const s of ['', '-wal', '-shm']) {
      if (fs.existsSync(dbFile + s)) fs.unlinkSync(dbFile + s);
    }
    const reindexRes = runVbrew(['reindex', '--library', lib, '--json']);
    assert.equal(reindexRes.status, 0);
    const reindexJson = JSON.parse(reindexRes.stdout);
    assert.equal(reindexJson.total, 2);

    // 8. Fuzzy search by plain memory + color
    const searchRes = runVbrew([
      'search',
      '--q',
      '黑底 紫光 Linear',
      '--color',
      'purple',
      '--library',
      lib,
      '--json',
    ]);
    assert.equal(searchRes.status, 0);
    const searchJson = JSON.parse(searchRes.stdout);
    assert.equal(searchJson.count, 1);
    assert.equal(searchJson.items[0].id, videoJson.id);
    assert.equal(searchJson.items[0].clip_range, '00:12-00:25');
  } finally {
    fs.rmSync(lib, { recursive: true, force: true });
  }
});

test('CLI terms, search and user edits use the same vocabulary', () => {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-vocabulary-'));
  function cli(...args: string[]) {
    const result = runVbrew([...args, '--library', lib, '--json']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return JSON.parse(result.stdout);
  }
  try {
    const [term] = cli('terms', 'Dolly Out').terms;
    assert.equal(term.zh, '镜头后拉');
    assert.equal(term.id, 'camera.dolly-out');
    assert.equal(cli('terms', '模型新词').count, 0);
    assert.deepEqual(fs.readdirSync(lib), []);
    const { id } = cli('add', 'https://example.org/');
    const initial = cli('enrich', id, '--concepts', '镜头后拉');
    assert.equal(cli('search', '--q', 'Dolly Out').items[0].concept_match.id, term.id);
    cli('update', id, '--concepts', '后拉观感', '--expected-revision', String(initial.card.frontmatter.revision));
    cli('enrich', id, '--concepts', 'camera.dolly-out');
    cli('reindex');
    assert.equal(cli('search', '--q', 'Dolly Out').count, 0);
    assert.deepEqual(cli('get', id).card.frontmatter.candidate_concepts, ['后拉观感']);
    assert.equal(cli('search', '--q', '界面缩小、周围卡片出现').items[0].concept_match.status, 'candidate');
  } finally {
    fs.rmSync(lib, { recursive: true, force: true });
  }
});

test('CLI setup-agent installs SKILL.md to all target agent directories cleanly', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-home-'));
  const fakeCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-cwd-'));
  try {
    const res = runVbrew([
      'setup-agent',
      'all',
      '--home-dir',
      fakeHome,
      '--cwd',
      fakeCwd,
      '--json',
    ]);
    assert.equal(res.status, 0, res.stderr);
    const payload = JSON.parse(res.stdout);
    assert.equal(payload.entries.length, 4);
    for (const entry of payload.entries) {
      assert.equal(entry.installed, true);
      assert.equal(fs.existsSync(entry.destination), true);
      const content = fs.readFileSync(entry.destination, 'utf8');
      assert.match(content, /name: visualbrew/);
      assert.match(content, /pending_desktop/);
      assert.match(content, /CONFLICT/);
      assert.match(content, /vbrew terms --json/);
      assert.match(content, /camera\.pull-back-look/);
      assert.match(content, /rendered_fonts/);
      assert.match(content, /concept_reviews/);
    }
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(fakeCwd, { recursive: true, force: true });
  }
});
