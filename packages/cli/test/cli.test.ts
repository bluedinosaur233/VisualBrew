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

test('CLI light organize: ready without a recipe, keeps old recipe/prompt/notes, appends positions, records elapsed time and candidate concepts', () => {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-cli-light-'));
  const positionsFile = path.join(lib, 'positions.md');
  try {
    const addRes = runVbrew([
      'add',
      'https://www.bilibili.com/video/BV1lightcli',
      '--clip-range',
      '00:12-00:25',
      '--note',
      '轨道收拢那段',
      '--prompt',
      '原作者提示词原文',
      '--library',
      lib,
      '--json',
    ]);
    assert.equal(addRes.status, 0, addRes.stderr);
    const id = JSON.parse(addRes.stdout).id;

    // 旧卡：已有配方和用户手打的时间戳
    const seed = runVbrew([
      'update',
      id,
      '--recipe',
      '### 旧配方\n- 背景 `#0A0A0F`',
      '--timestamps',
      '- `00:03` 用户手打的时间点',
      '--library',
      lib,
      '--json',
    ]);
    assert.equal(seed.status, 0, seed.stderr);

    const before = JSON.parse(
      runVbrew(['get', id, '--library', lib, '--json']).stdout
    );

    // 轻整理：只补标题 / 记忆词 / 标签 / 位置 / 候选概念，不传配方
    fs.writeFileSync(
      positionsFile,
      '- `00:16` 轨道收拢\n- `00:03` 用户手打的时间点\n',
      'utf8'
    );
    const organize = runVbrew([
      'enrich',
      id,
      '--title',
      '轨道收拢后拉远的发布片',
      '--plain-memory',
      '最后镜头拉远，出现很多小窗口',
      '--tags',
      '轨道收拢,拉远',
      '--concepts',
      '镜头后拉,变焦拉远',
      '--timestamps-file',
      positionsFile,
      '--append-timestamps',
      '--elapsed-ms',
      '18500',
      '--expected-recipe-hash',
      before.recipe_hash,
      '--library',
      lib,
      '--json',
    ]);
    assert.equal(organize.status, 0, organize.stdout + organize.stderr);
    const organized = JSON.parse(organize.stdout);
    assert.equal(organized.card.frontmatter.status, 'ready');
    assert.equal(organized.card.frontmatter.has_vibe_recipe, true);
    assert.equal(organized.recipe_hash, before.recipe_hash);
    assert.equal(organized.card.vibe_recipe, before.card.vibe_recipe);
    assert.equal(organized.card.source_prompt, '原作者提示词原文');
    assert.equal(organized.card.frontmatter.user_note, '轨道收拢那段');
    assert.equal(
      organized.card.timestamps,
      '- `00:03` 用户手打的时间点\n- `00:16` 轨道收拢'
    );
    assert.deepEqual(organized.card.frontmatter.candidate_concepts, [
      '镜头后拉',
      '变焦拉远',
    ]);
    assert.equal(organized.card.frontmatter.organize_elapsed_ms, 18500);

    // 候选概念可检索
    const search = JSON.parse(
      runVbrew(['search', '--q', '变焦拉远', '--library', lib, '--json']).stdout
    );
    assert.equal(search.count, 1);
    assert.equal(search.items[0].id, id);

    // 没有配方、媒体还没抓样的卡也能标为已整理，并可直接读取引用
    const web = JSON.parse(
      runVbrew(['add', 'https://linear.app/features', '--library', lib, '--json'])
        .stdout
    );
    const webOrganized = runVbrew([
      'enrich',
      web.id,
      '--title',
      'Linear 功能页',
      '--plain-memory',
      '黑底网格',
      '--library',
      lib,
      '--json',
    ]);
    assert.equal(webOrganized.status, 0, webOrganized.stdout + webOrganized.stderr);
    const webJson = JSON.parse(webOrganized.stdout);
    assert.equal(webJson.card.frontmatter.status, 'ready');
    assert.equal(webJson.card.frontmatter.has_vibe_recipe, false);
    assert.equal(webJson.media_job.steps.web_capture.status, 'pending_desktop');
    assert.equal(runVbrew(['get', web.id, '--library', lib, '--json']).status, 0);

    // 非法耗时被拒绝
    const bad = runVbrew([
      'enrich',
      web.id,
      '--elapsed-ms',
      '-1',
      '--library',
      lib,
      '--json',
    ]);
    assert.equal(bad.status, 1);
    assert.equal(JSON.parse(bad.stdout).code, 'INVALID_ARGUMENT');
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
    cli('update', id, '--timestamps', '00:03.125 用户标记');
    cli('enrich', id, '--concepts', 'camera.dolly-out', '--elapsed-ms', '1250',
      '--timestamps', '00:03.500 界面缩小', '--append-timestamps');
    cli('reindex');
    assert.equal(cli('search', '--q', 'Dolly Out').count, 0);
    const { card } = cli('get', id);
    assert.deepEqual(card.frontmatter.candidate_concepts, ['后拉观感']);
    assert.equal(card.frontmatter.organize_elapsed_ms, 1250);
    assert.equal(card.timestamps, '00:03.125 用户标记\n00:03.500 界面缩小');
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
      assert.match(content, /--append-timestamps/);
      assert.match(content, /vbrew terms --json/);
      assert.match(content, /camera\.pull-back-look/);
      assert.match(content, /rendered_fonts/);
      assert.match(content, /concept_reviews/);
      assert.match(content, /vbrew breakdown <id> --start/);
      assert.match(content, /--run <run-id> --file/);
    }
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(fakeCwd, { recursive: true, force: true });
  }
});

test('CLI setup-agent sync restores an outdated install to the canonical SKILL.md and status reports up_to_date', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-home-sync-'));
  try {
    const install = runVbrew([
      'setup-agent',
      'codex',
      '--home-dir',
      fakeHome,
      '--json',
    ]);
    assert.equal(install.status, 0, install.stderr);
    const destination = JSON.parse(install.stdout).entries[0].destination;
    const canonical = fs.readFileSync(destination, 'utf8');

    // 模拟旧版本副本
    fs.writeFileSync(destination, canonical + '\n<!-- 旧版本残留 -->\n', 'utf8');
    const outdated = JSON.parse(
      runVbrew(['setup-agent', 'status', '--home-dir', fakeHome, '--json']).stdout
    );
    assert.equal(
      outdated.entries.find((e: { target: string }) => e.target === 'codex').status,
      'outdated'
    );
    assert.equal(outdated.outdated_count, 1);

    const sync = runVbrew([
      'setup-agent',
      'sync',
      '--home-dir',
      fakeHome,
      '--json',
    ]);
    assert.equal(sync.status, 0, sync.stderr);
    const syncJson = JSON.parse(sync.stdout);
    assert.equal(syncJson.entries.length, 1);
    assert.equal(syncJson.entries[0].target, 'codex');
    assert.equal(syncJson.entries[0].installed, true);
    assert.equal(fs.readFileSync(destination, 'utf8'), canonical);

    const after = JSON.parse(
      runVbrew(['setup-agent', 'status', '--home-dir', fakeHome, '--json']).stdout
    );
    assert.equal(
      after.entries.find((e: { target: string }) => e.target === 'codex').status,
      'up_to_date'
    );
    assert.equal(after.outdated_count, 0);
    assert.equal(
      after.source_skill_path.endsWith(
        path.join('skills', 'visualbrew', 'SKILL.md')
      ),
      true
    );
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('CLI search matches core ranking parity, prints match reasons, and resolves segment concepts', async () => {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-cli-search-'));
  try {
    const { createVisualBrewCore } = await import('@visualbrew/core');
    const core = createVisualBrewCore({ libraryPath: lib });
    try {
      const a = await core.add({ type: 'video', title: '发布片 A' });
      const idA = a.card.frontmatter.id;
      await core.update(idA, { duration_sec: 45 });
      await core.enrich(idA, {
        title: '暗黑紫光产品发布片',
        plain_memory: '黑底紫光，最后界面缩小、周围出现很多小窗口',
        tags: ['发布片', '暗黑紫光'],
        candidate_concepts: ['后拉观感'],
        dominant_colors: ['#0A0A0F', '#7C3AED'],
      });
      const segA = (
        await core.changeSegment(idA, {
          action: 'add',
          draft: {
            start_ms: 37000,
            end_ms: 42000,
            note: '界面缩小，周围出现一堆卡片，呈后拉观感',
            borrow: '单功能到全貌的节奏',
            avoid: '不要误标成镜头后拉',
            tags: ['后拉观感'],
          },
        })
      ).card.segments[0];

      const b = await core.add({ type: 'video', title: '硬件 3D 短片' });
      const idB = b.card.frontmatter.id;
      await core.update(idB, { duration_sec: 30 });
      await core.enrich(idB, {
        plain_memory: '虚拟相机后移，近远景透视变化',
        candidate_concepts: ['镜头后拉'],
        dominant_colors: ['#111827', '#38BDF8'],
      });

      const coreOrder = core.search({ q: '最后镜头拉远看到一堆卡片', sort: 'relevance' }).map((c) => c.id);
      const cliSearchJson = runVbrew([
        'search',
        '--q',
        '最后镜头拉远看到一堆卡片',
        '--sort',
        'relevance',
        '--library',
        lib,
        '--json',
      ]);
      assert.equal(cliSearchJson.status, 0, cliSearchJson.stderr);
      const parsed = JSON.parse(cliSearchJson.stdout);
      assert.deepEqual(
        parsed.items.map((c: { id: string }) => c.id),
        coreOrder
      );
      assert.equal(parsed.items[0].id, idA);
      assert.equal(parsed.items[0].segment_matches[0].id, segA.id);
      assert.ok(Array.isArray(parsed.items[0].match_reasons) && parsed.items[0].match_reasons.length > 0);

      // Human output shows match reasons and segment range
      const cliSearchHuman = runVbrew([
        'search',
        '--q',
        'Dolly Out',
        '--library',
        lib,
      ]);
      assert.equal(cliSearchHuman.status, 0, cliSearchHuman.stderr);
      assert.match(cliSearchHuman.stdout, /命中:.*镜头后拉/);
      assert.doesNotMatch(cliSearchHuman.stdout, new RegExp(idA));

      // `vbrew get <id> --segment <seg-id> --json` returns reverse-resolved concepts
      const segGet = runVbrew([
        'get',
        idA,
        '--segment',
        segA.id,
        '--library',
        lib,
        '--json',
      ]);
      assert.equal(segGet.status, 0, segGet.stderr);
      const segGetJson = JSON.parse(segGet.stdout);
      assert.deepEqual(
        segGetJson.concepts.map((c: { id: string }) => c.id),
        ['camera.pull-back-look']
      );
    } finally {
      core.close();
    }
  } finally {
    fs.rmSync(lib, { recursive: true, force: true });
  }
});
