import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  VisualBrewConflictError,
  VisualBrewCore,
  createVisualBrewCore,
  getLibraryIndexDbPath,
  getLibraryLocksDir,
  parseCardMarkdown,
  serializeCardMarkdown,
  withCardLock,
  type WebCaptureProvider,
} from '../src/index.js';

function makeTempLibrary(prefix = 'vbrew-core-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('card.md parse & serialize preserves standard sections, fenced code ##, custom sections and extra frontmatter', () => {
  const sample = `---
id: 20261206_opus55-motion-a1b2
title: "黑底微光数据叙事动效宣传片"
type: video
video_mode: full
clip_range: null
status: ready
source_url: "https://www.bilibili.com/video/BV1xxxxxx?t=12"
source_platform: bilibili
created_at: "2026-12-06T23:30:00+08:00"
updated_at: "2026-12-06T23:35:00+08:00"
revision: 3
duration_sec: 48
dominant_colors: ["#0A0A0F", "#7C3AED", "#E2E8F0"]
color_families: ["black", "purple"]
tags: ["暗黑科技", "动效视频", "Linear风"]
mood: ["克制", "高级感"]
user_note: "开头10秒字浮出来配紫色微光特别帅"
plain_memory: "黑底配淡淡紫色光晕的宣传视频，整体像Linear发布会"
has_source_prompt: true
has_vibe_recipe: true
my_custom_field: "keep-me"
---

## 原作者提示词 (Source Prompt)
\`\`\`md
## Not a top-level section
Create a dark motion video
\`\`\`

## AI 风格配方 (Vibe Recipe / DESIGN.md)
# Vibe Recipe: Full DESIGN.md

## 1. 视觉基调与色彩体系
- 背景基色：\`#0A0A0F\`
- 强调光效：\`#7C3AED\`

## 2. 节奏与动效法则（详细时间码见卡片 timestamps 字段）
- 00:00–00:08 标题弹性缓入

## 亮点时间点与笔记 (Timestamps)
- \`00:04\` 标题弹性入场 + 底部紫光渐显

## 我的自定义灵感笔记
这一段是用户手动加的，绝不能丢失。
`;

  const parsed = parseCardMarkdown(sample);
  assert.equal(parsed.frontmatter.id, '20261206_opus55-motion-a1b2');
  assert.equal(parsed.frontmatter.extra_frontmatter?.my_custom_field, 'keep-me');
  assert.match(parsed.source_prompt, /## Not a top-level section/);
  assert.match(parsed.vibe_recipe, /## 1\. 视觉基调与色彩体系/);
  assert.match(parsed.vibe_recipe, /## 2\. 节奏与动效法则/);
  assert.match(parsed.vibe_recipe, /#0A0A0F/);
  assert.match(parsed.timestamps, /底部紫光渐显/);
  assert.equal(parsed.custom_sections.length, 1);
  assert.equal(parsed.custom_sections[0].heading, '我的自定义灵感笔记');
  assert.match(parsed.custom_sections[0].content, /绝不能丢失/);

  const roundTrip = parseCardMarkdown(serializeCardMarkdown(parsed));
  assert.equal(roundTrip.frontmatter.extra_frontmatter?.my_custom_field, 'keep-me');
  assert.equal(roundTrip.source_prompt, parsed.source_prompt);
  assert.equal(roundTrip.vibe_recipe, parsed.vibe_recipe);
  assert.equal(roundTrip.timestamps, parsed.timestamps);
  assert.equal(roundTrip.custom_sections.length, 1);
  assert.equal(roundTrip.custom_sections[0].content, parsed.custom_sections[0].content);
  assert.equal(roundTrip.recipe_hash, parsed.recipe_hash);
});

test('add classifies web offline as pending_desktop and persists video clip_range in media_job.json', async () => {
  const lib = makeTempLibrary();
  const core = createVisualBrewCore({ libraryPath: lib });
  try {
    const webRec = await core.add({
      input: 'https://linear.app/features',
      user_note: '暗黑高对比卡片排版',
    });
    assert.equal(webRec.card.frontmatter.type, 'web');
    assert.equal(webRec.card.frontmatter.status, 'inbox');
    assert.equal(webRec.media_job.steps.web_capture.status, 'pending_desktop');
    assert.equal(webRec.media_job.steps.cover.status, 'pending');
    assert.equal(webRec.media_job.steps.original.status, 'skipped');

    const videoRec = await core.add({
      input: 'https://www.bilibili.com/video/BV1test12345',
      clip_range: '00:12-00:25',
      user_note: '开头微光转场',
    });
    assert.equal(videoRec.card.frontmatter.type, 'video');
    assert.equal(videoRec.card.frontmatter.source_platform, 'bilibili');
    assert.equal(videoRec.card.frontmatter.video_mode, 'clip');
    assert.equal(videoRec.card.frontmatter.clip_range, '00:12-00:25');
    assert.equal(videoRec.media_job.video_mode, 'clip');
    assert.equal(videoRec.media_job.clip_range, '00:12-00:25');
    assert.equal(videoRec.media_job.steps.original.status, 'pending');
    assert.equal(videoRec.media_job.steps.storyboard.status, 'pending');
  } finally {
    core.close();
    fs.rmSync(lib, { recursive: true, force: true });
  }
});

test('concurrent enrich preserves user_note & custom sections, and detects CONFLICT when vibe_recipe changes', async () => {
  const lib = makeTempLibrary();
  const core = createVisualBrewCore({ libraryPath: lib });
  try {
    const created = await core.add({
      input: 'https://www.bilibili.com/video/BV1concurrent',
      title: 'Initial Video',
      user_note: '初始备注',
      source_prompt: 'Original creator prompt text',
    });
    const id = created.card.frontmatter.id;

    // Manually add a custom Markdown section to card.md
    const rawMd = fs.readFileSync(created.paths.cardMd, 'utf8');
    fs.writeFileSync(
      created.paths.cardMd,
      rawMd + '\n## 用户手写补充\n自定义内容必须保留\n',
      'utf8'
    );

    // Agent reads card and captures recipe_hash
    const agentView = core.get(id);
    const oldRecipeHash = agentView.recipe_hash;

    // Meanwhile user updates user_note in desktop UI
    await core.update(id, {
      user_note: '用户在Agent分析期间修改的新备注：开头10秒字浮出来特别帅',
    });

    // Agent enriches using oldRecipeHash -> MUST succeed because vibe_recipe did not change!
    const enriched = await core.enrich(
      id,
      {
        title: '黑底微光数据叙事动效宣传片',
        tags: ['暗黑科技', 'Linear风', 'Kinetic Typography'],
        mood: ['克制', '高级感'],
        plain_memory:
          '黑底配淡淡紫色光晕的宣传视频，白色大字弹性弹出，整体像Linear发布会',
        dominant_colors: ['#0A0A0F', '#7C3AED', '#E2E8F0'],
        vibe_recipe: '### 视觉基调\n- 背景 `#0A0A0F`\n- 紫光 `#7C3AED`',
        timestamps: '- `00:04` 底部紫光渐显',
      },
      { expectedRecipeHash: oldRecipeHash }
    );

    assert.equal(enriched.card.frontmatter.status, 'ready');
    assert.equal(
      enriched.card.frontmatter.user_note,
      '用户在Agent分析期间修改的新备注：开头10秒字浮出来特别帅'
    );
    assert.equal(enriched.card.source_prompt, 'Original creator prompt text');
    assert.equal(enriched.card.custom_sections.length, 1);
    assert.equal(enriched.card.custom_sections[0].heading, '用户手写补充');
    assert.ok(enriched.card.frontmatter.color_families.includes('black'));
    assert.ok(enriched.card.frontmatter.color_families.includes('purple'));

    // Now test true conflict: Agent reads recipe_hash, user edits vibe_recipe, Agent tries to enrich
    const beforeConflict = core.get(id);
    await core.update(id, {
      vibe_recipe: '### 用户手改后的配方\n- 改为纯暗绿基调',
    });

    await assert.rejects(
      async () => {
        await core.enrich(
          id,
          { vibe_recipe: '### Agent 旧版本覆盖尝试' },
          { expectedRecipeHash: beforeConflict.recipe_hash }
        );
      },
      (err: unknown) => {
        assert.ok(err instanceof VisualBrewConflictError);
        assert.equal(err.code, 'CONFLICT');
        assert.match(err.latestCard.vibe_recipe, /用户手改后的配方/);
        return true;
      }
    );

    // Ensure disk still has user's edited vibe_recipe intact
    const afterConflict = core.get(id);
    assert.match(afterConflict.card.vibe_recipe, /用户手改后的配方/);
  } finally {
    core.close();
    fs.rmSync(lib, { recursive: true, force: true });
  }
});

test('light organize marks a card ready without a recipe and preserves prompt, old recipe, notes, timestamps and custom sections', async () => {
  const lib = makeTempLibrary();
  const core = createVisualBrewCore({ libraryPath: lib });
  try {
    const created = await core.add({
      input: 'https://www.bilibili.com/video/BV1lightorganize',
      clip_range: '00:12-00:25',
      user_note: '轨道收拢那段很喜欢',
      source_prompt: '原作者提示词原文',
    });
    const id = created.card.frontmatter.id;

    // 旧卡：已有配方、时间戳和用户手写段落
    await core.update(id, {
      vibe_recipe: '### 旧配方\n- 背景 `#0A0A0F`',
      timestamps: '- `00:03` 用户手打的时间点',
    });
    const rawMd = fs.readFileSync(created.paths.cardMd, 'utf8');
    fs.writeFileSync(
      created.paths.cardMd,
      rawMd + '\n## 用户手写补充\n这一段不能丢\n',
      'utf8'
    );

    const before = core.get(id);
    const oldRecipeHash = before.recipe_hash;

    const organized = await core.enrich(
      id,
      {
        title: '轨道收拢后拉远的发布片',
        plain_memory: '最后镜头拉远，出现很多小窗口',
        tags: ['轨道收拢', '拉远'],
        candidate_concepts: ['镜头后拉', '变焦拉远'],
        timestamps: '- `00:16` 轨道收拢\n- `00:03` 用户手打的时间点',
        organize_elapsed_ms: 18500,
      },
      { expectedRecipeHash: oldRecipeHash, appendTimestamps: true }
    );

    assert.equal(organized.card.frontmatter.status, 'ready');
    assert.equal(organized.card.frontmatter.has_vibe_recipe, true);
    assert.equal(organized.recipe_hash, oldRecipeHash);
    assert.equal(organized.card.vibe_recipe, before.card.vibe_recipe);
    assert.equal(organized.card.source_prompt, '原作者提示词原文');
    assert.equal(organized.card.frontmatter.user_note, '轨道收拢那段很喜欢');
    assert.equal(
      organized.card.timestamps,
      '- `00:03` 用户手打的时间点\n- `00:16` 轨道收拢'
    );
    assert.equal(organized.card.custom_sections.length, 1);
    assert.equal(organized.card.custom_sections[0].heading, '用户手写补充');
    assert.deepEqual(organized.card.frontmatter.candidate_concepts, [
      '镜头后拉',
      '变焦拉远',
    ]);
    assert.equal(organized.card.frontmatter.organize_elapsed_ms, 18500);

    // 再次轻整理：同样的位置不会重复追加，已有行原样保留
    const again = await core.enrich(
      id,
      { timestamps: '- `00:16` 轨道收拢' },
      { appendTimestamps: true }
    );
    assert.equal(again.card.timestamps, organized.card.timestamps);

    // 候选概念可以被检索到
    const hits = core.search({ q: '变焦拉远' });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].id, id);
    assert.deepEqual(hits[0].candidate_concepts, ['镜头后拉', '变焦拉远']);

    // 没有配方的卡也能标为已整理
    const fresh = await core.add({ input: 'https://linear.app/features' });
    const freshId = fresh.card.frontmatter.id;
    const organizedNoRecipe = await core.enrich(freshId, {
      title: 'Linear 功能页',
      plain_memory: '黑底网格',
    });
    assert.equal(organizedNoRecipe.card.frontmatter.status, 'ready');
    assert.equal(organizedNoRecipe.card.frontmatter.has_vibe_recipe, false);
    assert.equal(organizedNoRecipe.card.vibe_recipe, '');
    assert.equal(organizedNoRecipe.card.frontmatter.organize_elapsed_ms, null);
    assert.deepEqual(organizedNoRecipe.card.frontmatter.candidate_concepts, []);

    // 非法耗时被拒绝，不写盘
    await assert.rejects(
      () => core.enrich(freshId, { organize_elapsed_ms: -5 }),
      /non-negative/
    );
    assert.equal(core.get(freshId).card.frontmatter.organize_elapsed_ms, null);
  } finally {
    core.close();
    fs.rmSync(lib, { recursive: true, force: true });
  }
});

test('SQLite deletion, full reindex, incremental self-heal, and CJK fuzzy + color search', async () => {
  const lib = makeTempLibrary();
  const core = createVisualBrewCore({ libraryPath: lib });
  try {
    const rec = await core.add({
      input: 'https://www.bilibili.com/video/BV1searchtest',
      clip_range: '00:12-00:25',
      user_note: '紫光质感超棒',
    });
    const id = rec.card.frontmatter.id;

    await core.enrich(id, {
      title: '黑底微光数据叙事动效宣传片',
      tags: ['暗黑科技', 'Linear风'],
      plain_memory:
        '黑底配淡淡紫色光晕的宣传视频，白色大字弹性弹出，整体像苹果或Linear发布会',
      dominant_colors: ['#0A0A0F', '#7C3AED'],
      vibe_recipe: '背景深炭黑，紫色微光渐变',
      timestamps: '- `00:04` 底部紫光渐显',
    });

    // Delete SQLite database completely (including WAL/SHM if present)
    core.close();
    const dbPath = getLibraryIndexDbPath(lib);
    for (const suffix of ['', '-wal', '-shm']) {
      const f = dbPath + suffix;
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    assert.equal(fs.existsSync(dbPath), false);

    // Reopen and rebuild index from plain-text folders
    const core2 = new VisualBrewCore({ libraryPath: lib });
    try {
      const rebuild = core2.syncIndex({ full: true });
      assert.equal(rebuild.mode, 'full');
      assert.equal(rebuild.total, 1);

      // Search by fuzzy plain memory + CJK + English
      const byQuery = core2.search({ q: '黑底 紫光 Linear' });
      assert.equal(byQuery.length, 1);
      assert.equal(byQuery[0].id, id);
      assert.equal(byQuery[0].clip_range, '00:12-00:25');
      assert.equal(byQuery[0].user_note, '紫光质感超棒');

      // Search by color family (English and Chinese alias)
      assert.equal(core2.search({ color: 'purple' }).length, 1);
      assert.equal(core2.search({ color: '紫' }).length, 1);
      assert.equal(core2.search({ color: 'green' }).length, 0);

      // Direct manual edit on card.md triggers incremental self-heal on next search
      const mdPath = byQuery[0].paths.cardMd;
      const modified = fs
        .readFileSync(mdPath, 'utf8')
        .replace('紫光质感超棒', '手动外部修改后的关键词XYZ999');
      // Bump mtime explicitly in case filesystem timestamp granularity is coarse
      fs.writeFileSync(mdPath, modified, 'utf8');
      const future = new Date(Date.now() + 2000);
      fs.utimesSync(mdPath, future, future);

      const healed = core2.search({ q: 'XYZ999' });
      assert.equal(healed.length, 1);
      assert.equal(healed[0].id, id);
    } finally {
      core2.close();
    }
  } finally {
    fs.rmSync(lib, { recursive: true, force: true });
  }
});

test('index built before candidate_concepts existed is migrated in place', async () => {
  const lib = makeTempLibrary();
  const core = createVisualBrewCore({ libraryPath: lib });
  let id = '';
  try {
    const rec = await core.add({ type: 'prompt', title: '旧索引卡', tags: ['旧'] });
    id = rec.card.frontmatter.id;
  } finally {
    core.close();
  }

  // 模拟旧版本索引：去掉新列
  const db = new DatabaseSync(getLibraryIndexDbPath(lib));
  try {
    db.exec('ALTER TABLE cards DROP COLUMN candidate_concepts_json;');
  } finally {
    db.close();
  }

  const reopened = createVisualBrewCore({ libraryPath: lib });
  try {
    const hits = reopened.search({ q: '旧索引卡' });
    assert.equal(hits.length, 1);
    assert.deepEqual(hits[0].candidate_concepts, []);

    const enriched = await reopened.enrich(id, {
      candidate_concepts: ['变焦拉远'],
    });
    assert.deepEqual(enriched.card.frontmatter.candidate_concepts, ['变焦拉远']);
    assert.equal(reopened.search({ q: '变焦拉远' }).length, 1);
  } finally {
    reopened.close();
    fs.rmSync(lib, { recursive: true, force: true });
  }
});

test('cross-process lock recovers stale lock files automatically', async () => {
  const lib = makeTempLibrary();
  const core = createVisualBrewCore({ libraryPath: lib });
  try {
    const locksDir = getLibraryLocksDir(lib);
    const fakeLockPath = path.join(locksDir, 'stale-card.lock');
    // Dead PID + old timestamp
    fs.writeFileSync(
      fakeLockPath,
      JSON.stringify({
        pid: 99999999,
        token: 'dead-token',
        hostname: os.hostname(),
        createdAt: Date.now() - 120_000,
      }),
      'utf8'
    );

    let ran = false;
    await withCardLock(lib, 'stale-card', () => {
      ran = true;
    });
    assert.equal(ran, true);
    assert.equal(fs.existsSync(fakeLockPath), false);
  } finally {
    core.close();
    fs.rmSync(lib, { recursive: true, force: true });
  }
});

test('WebCaptureProvider dependency inversion resumes pending_desktop idempotently without re-running done steps', async () => {
  const lib = makeTempLibrary();
  let captureCalls = 0;
  let coverCalls = 0;

  const mockProvider: WebCaptureProvider = {
    name: 'mock-electron',
    async capture(opts) {
      captureCalls++;
      // Write a tiny valid 1x1 PNG
      const tinyPng = Buffer.from(
        '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763606060000000040001f61738550000000049454e44ae426082',
        'hex'
      );
      fs.writeFileSync(opts.outputScreenshotPath, tinyPng);
      const tokens = {
        url: opts.url,
        final_url: opts.url,
        title: 'Linear – Plan and build products',
        description: 'Purpose-built for modern product development',
        colors: ['#0A0A0F', '#7C3AED'],
        background_colors: ['#0A0A0F'],
        text_colors: ['#F8FAFC'],
        fonts: ['Inter'],
        viewport: { width: 1440, height: 900 },
        captured_at: new Date().toISOString(),
      };
      fs.writeFileSync(opts.outputTokensPath, JSON.stringify(tokens, null, 2));
      return {
        screenshotPath: opts.outputScreenshotPath,
        tokensPath: opts.outputTokensPath,
        tokens,
      };
    },
  };

  // Phase 1: CLI mode (no webCaptureProvider)
  const cliCore = createVisualBrewCore({ libraryPath: lib });
  let webCardId = '';
  try {
    const rec = await cliCore.add({ input: 'https://linear.app' });
    webCardId = rec.card.frontmatter.id;
    assert.equal(rec.media_job.steps.web_capture.status, 'pending_desktop');

    // Processing in CLI mode leaves web_capture as pending_desktop
    await cliCore.processMedia({ cardId: webCardId });
    assert.equal(
      cliCore.get(webCardId).media_job.steps.web_capture.status,
      'pending_desktop'
    );
  } finally {
    cliCore.close();
  }

  // Phase 2: Desktop mode (with WebCaptureProvider injected)
  const desktopCore = createVisualBrewCore({
    libraryPath: lib,
    webCaptureProvider: mockProvider,
    mediaHandlers: {
      async cover(ctx) {
        coverCalls++;
        const dest = path.join(ctx.derivedDir, 'cover.webp');
        fs.writeFileSync(dest, Buffer.from('fake-webp-bytes'));
        return { outputRelativePath: 'derived/cover.webp', status: 'done' };
      },
    },
  });
  try {
    const firstRun = await desktopCore.processMedia();
    assert.equal(firstRun.processed.length, 1);
    assert.deepEqual(firstRun.processed[0].executed_steps, [
      'web_capture',
      'cover',
    ]);
    assert.equal(captureCalls, 1);
    assert.equal(coverCalls, 1);

    const updated = desktopCore.get(webCardId);
    assert.equal(updated.card.frontmatter.title, 'Linear – Plan and build products');
    assert.ok(updated.paths.original?.endsWith('original.png'));
    assert.ok(updated.paths.webTokens?.endsWith('web_tokens.json'));
    assert.ok(updated.paths.cover?.endsWith('cover.webp'));

    // Re-running processMedia must be idempotent: 0 steps re-executed!
    const secondRun = await desktopCore.processMedia({ cardId: webCardId });
    assert.deepEqual(secondRun.processed[0].executed_steps, []);
    assert.equal(captureCalls, 1);
    assert.equal(coverCalls, 1);
  } finally {
    desktopCore.close();
    fs.rmSync(lib, { recursive: true, force: true });
  }
});

test('visual_source classifies diffusion vs code_art image+prompt references and filters cleanly', async () => {
  const lib = makeTempLibrary();
  const core = createVisualBrewCore({ libraryPath: lib });
  try {
    const diffCard = await core.add({
      type: 'prompt',
      visual_source: 'diffusion',
      title: 'Flux 胶片人像参考',
      source_prompt: '35mm film grain portrait, soft window light, Kodak Portra 400',
    });
    const codeCard = await core.add({
      type: 'prompt',
      visual_source: 'code_art',
      title: 'D3/SVG 极简架构图参考',
      source_prompt: 'Clean SVG flow diagram with crisp 1px borders and pastel accents',
    });

    assert.equal(diffCard.card.frontmatter.visual_source, 'diffusion');
    assert.equal(codeCard.card.frontmatter.visual_source, 'code_art');

    const onlyDiffusion = core.search({ visual_source: 'diffusion' });
    assert.equal(onlyDiffusion.length, 1);
    assert.equal(onlyDiffusion[0].id, diffCard.card.frontmatter.id);

    const onlyCode = core.search({ visual_source: 'code_art' });
    assert.equal(onlyCode.length, 1);
    assert.equal(onlyCode[0].id, codeCard.card.frontmatter.id);

    const stats = core.getStats();
    assert.equal(stats.by_visual_source.diffusion, 1);
    assert.equal(stats.by_visual_source.code_art, 1);
  } finally {
    core.close();
    fs.rmSync(lib, { recursive: true, force: true });
  }
});

test('partial update preserves concurrent Agent enrichments while rejecting same-field conflicts', async () => {
  const lib = makeTempLibrary();
  const core = createVisualBrewCore({ libraryPath: lib });
  try {
    // 1. User opens card while it is still in inbox
    const created = await core.add({
      type: 'web',
      source_url: 'https://linear.app',
      title: 'Linear',
      user_note: 'initial note',
    });
    const cardId = created.card.frontmatter.id;
    const openedSnapshot = core.get(cardId);
    assert.equal(openedSnapshot.card.frontmatter.status, 'inbox');

    // 2. Agent concurrently enriches vibe_recipe, tags, plain_memory, and marks ready
    const enriched = await core.enrich(
      cardId,
      {
        title: 'Linear Dark Minimal SaaS',
        tags: ['dark-ui', 'linear'],
        plain_memory: '黑底边缘紫光的极简网格页面',
        vibe_recipe: '## Color Palette\n- bg: #0A0A0F\n- accent: #7C3AED',
        status: 'ready',
      },
      { expectedRecipeHash: openedSnapshot.recipe_hash }
    );
    assert.equal(enriched.card.frontmatter.status, 'ready');

    // 3. UI submits ONLY the field the user actually edited (user_note) with expectedFields
    const afterNoteSave = await core.update(
      cardId,
      { user_note: 'updated note from detail modal' },
      { expectedFields: { user_note: openedSnapshot.card.frontmatter.user_note } }
    );
    assert.equal(afterNoteSave.card.frontmatter.user_note, 'updated note from detail modal');
    assert.equal(afterNoteSave.card.frontmatter.status, 'ready');
    assert.deepEqual(afterNoteSave.card.frontmatter.tags, ['dark-ui', 'linear']);
    assert.equal(
      afterNoteSave.card.frontmatter.plain_memory,
      '黑底边缘紫光的极简网格页面'
    );
    assert.ok(afterNoteSave.card.vibe_recipe.includes('#7C3AED'));

    // 4. Same-field conflict: stale UI tries to overwrite tags that Agent already changed
    await assert.rejects(
      () =>
        core.update(
          cardId,
          { tags: ['manual-only'] },
          { expectedFields: { tags: openedSnapshot.card.frontmatter.tags } }
        ),
      (err: unknown) => {
        assert.ok(err instanceof VisualBrewConflictError);
        assert.deepEqual(err.conflictingFields, ['tags']);
        return true;
      }
    );

    // 5. Same-field conflict on vibe_recipe via expectedRecipeHash
    await assert.rejects(
      () =>
        core.update(
          cardId,
          { vibe_recipe: '## User Stale Edit' },
          {
            expectedRecipeHash: openedSnapshot.recipe_hash,
            expectedFields: { vibe_recipe: openedSnapshot.card.vibe_recipe },
          }
        ),
      (err: unknown) => {
        assert.ok(err instanceof VisualBrewConflictError);
        assert.deepEqual(err.conflictingFields, ['vibe_recipe']);
        return true;
      }
    );

    // Verify disk still holds Agent's tags & recipe intact after rejected conflicts
    const finalDoc = core.get(cardId);
    assert.deepEqual(finalDoc.card.frontmatter.tags, ['dark-ui', 'linear']);
    assert.ok(finalDoc.card.vibe_recipe.includes('#7C3AED'));
  } finally {
    core.close();
    fs.rmSync(lib, { recursive: true, force: true });
  }
});

test('search sort=relevance ranks higher-scoring older cards ahead of lower-scoring newer cards', async () => {
  const lib = makeTempLibrary();
  const core = createVisualBrewCore({ libraryPath: lib });
  try {
    // Older card: strong match in title + tags + plain_memory, backdated to last month
    const strongOld = await core.add({
      type: 'web',
      title: '黑底紫光极简官网',
      tags: ['黑底', '紫光', '极简'],
      plain_memory: '黑底边缘有淡淡紫光的极简官网',
      user_note: '黑底紫光',
    });
    const oldMd = fs.readFileSync(strongOld.paths.cardMd, 'utf8');
    fs.writeFileSync(
      strongOld.paths.cardMd,
      oldMd
        .replace(/^created_at: .+$/m, 'created_at: "2026-11-01T10:00:00+08:00"')
        .replace(/^updated_at: .+$/m, 'updated_at: "2026-11-01T10:00:00+08:00"'),
      'utf8'
    );
    core.syncIndex({ full: true });

    // Newer card: weak match only buried inside vibe_recipe
    const weakNew = await core.add({
      type: 'web',
      title: '白色北欧排版画册',
      vibe_recipe: '背景留白为主，但角落有一点黑底紫光参考对比图',
    });

    // Explicitly passing sort: 'relevance' (as Desktop search now does) ranks strongOld first
    const byRelevance = core.search({ q: '黑底 紫光', sort: 'relevance' });
    assert.equal(byRelevance.length, 2);
    assert.equal(byRelevance[0].id, strongOld.card.frontmatter.id);
    assert.equal(byRelevance[1].id, weakNew.card.frontmatter.id);
    assert.ok((byRelevance[0].score ?? 0) > (byRelevance[1].score ?? 0));

    // Explicitly passing sort: 'updated_desc' still honors recency ordering
    const byUpdated = core.search({ q: '黑底 紫光', sort: 'updated_desc' });
    assert.equal(byUpdated.length, 2);
    assert.equal(byUpdated[0].id, weakNew.card.frontmatter.id);
  } finally {
    core.close();
    fs.rmSync(lib, { recursive: true, force: true });
  }
});

test('SQL-backed getStats and skipSync search work accurately without rescanning disk', async () => {
  const lib = makeTempLibrary();
  const core = createVisualBrewCore({ libraryPath: lib });
  try {
    await core.add({
      type: 'prompt',
      visual_source: 'diffusion',
      title: '霓虹雨夜赛博海报',
      tags: ['赛博', '霓虹'],
      status: 'ready',
    });
    await core.add({
      type: 'web',
      source_url: 'https://example.com',
      title: 'Example Web',
      tags: ['极简'],
    });

    const statsFast = core.getStats({ skipSync: true });
    assert.equal(statsFast.total, 2);
    assert.equal(statsFast.by_status.ready, 1);
    assert.equal(statsFast.by_status.inbox, 1);
    assert.equal(statsFast.by_type.prompt, 1);
    assert.equal(statsFast.by_type.web, 1);
    assert.equal(statsFast.by_visual_source.diffusion, 1);
    assert.equal(statsFast.pending_desktop, 1);
    assert.ok(statsFast.popular_tags.some((t) => t.tag === '赛博' && t.count === 1));

    const results = core.search({ q: '霓虹', sort: 'relevance', skipSync: true });
    assert.equal(results.length, 1);
    assert.equal(results[0].title, '霓虹雨夜赛博海报');
  } finally {
    core.close();
    fs.rmSync(lib, { recursive: true, force: true });
  }
});
