import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createVisualBrewCore,
  extractVisualTermsFromText,
  getLibraryIndexDbPath,
  resolveSegmentConcepts,
} from '../src/index.js';

function setup(t: test.TestContext) {
  const libraryPath = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-search-'));
  const core = createVisualBrewCore({ libraryPath });
  t.after(() => {
    core.close();
    fs.rmSync(libraryPath, { recursive: true, force: true });
  });
  return { core, libraryPath };
}

test('natural-language colloquial query finds the overlapping video segment and exposes match reasons', async (t) => {
  const { core } = setup(t);

  const launch = await core.add({
    type: 'video',
    title: '暗黑紫光产品发布片',
    user_note: '末尾拉远挺好看',
  });
  const launchId = launch.card.frontmatter.id;
  await core.update(launchId, { duration_sec: 48 });
  await core.enrich(launchId, {
    title: '暗黑紫光产品发布片 · 轨道收拢与界面缩小',
    plain_memory: '黑底配紫色微光的短片，最后界面缩小、周围出现很多小窗口',
    tags: ['发布片', '暗黑紫光'],
    candidate_concepts: ['后拉观感'],
    dominant_colors: ['#0A0A0F', '#7C3AED'],
  });
  const segOrbit = (
    await core.changeSegment(launchId, {
      action: 'add',
      draft: {
        start_ms: 16125,
        end_ms: 20000,
        note: '圆形图标沿轨道向中心收拢聚合成主面板',
        borrow: '向心收拢节奏',
        avoid: '不要金融交易组件',
        tags: ['轨道收拢', '聚合'],
      },
    })
  ).card.segments[0];
  const segPull = (
    await core.changeSegment(launchId, {
      action: 'add',
      draft: {
        start_ms: 37000,
        end_ms: 42000,
        note: '结尾主界面缩小，周围陆续出现一堆小卡片窗口',
        borrow: '从单功能退到产品全貌的节奏',
        avoid: '不要把文字缩太小',
        tags: ['收尾', '卡片墙'],
      },
    })
  ).card.segments[1];

  // Distractor video with same colors but no pull-back
  const distractor = await core.add({ type: 'video', title: '黑底紫光图表展示' });
  await core.enrich(distractor.card.frontmatter.id, {
    plain_memory: '黑底紫光的折线图动画，全程特写数据卡片悬停',
    tags: ['发布片', '暗黑紫光'],
    dominant_colors: ['#0A0A0F', '#7C3AED'],
  });

  const hits = core.search({ q: '最后镜头拉远看到一堆卡片' });
  assert.ok(hits.length >= 1);
  assert.equal(hits[0].id, launchId);
  assert.equal(hits[0].segment_matches?.[0].id, segPull.id);
  assert.equal(hits[0].segment_matches?.[0].range, '00:37-00:42');
  assert.ok(hits[0].match_reasons && hits[0].match_reasons.length > 0);
  assert.equal(hits[0].match_reasons.some((r) => r.field === 'segment'), true);

  // Orbit query should rank the earlier segment first
  const orbitHits = core.search({ q: '图标往中间聚拢收起来的动画' });
  assert.equal(orbitHits[0]?.id, launchId);
  assert.equal(orbitHits[0]?.segment_matches?.[0].id, segOrbit.id);

  // Unanswerable negative returns zero hits
  assert.deepEqual(core.search({ q: '水墨山水国风毛笔书法卷轴' }), []);
});

test('bidirectional terms keep Dolly Out, Zoom Out and Pull-back impression distinct and respect rejections', async (t) => {
  const { core, libraryPath } = setup(t);

  const dolly = await core.add({ type: 'video', title: '三维硬件宣传片' });
  const dollyId = dolly.card.frontmatter.id;
  await core.update(dollyId, { duration_sec: 30 });
  await core.enrich(dollyId, {
    plain_memory: '虚拟摄影机向后移动，近处旋钮比远处屏幕缩得更快',
    candidate_concepts: ['镜头后拉'],
  });
  const dollySeg = (
    await core.changeSegment(dollyId, {
      action: 'add',
      draft: {
        start_ms: 8000,
        end_ms: 14000,
        note: '相机后移（Dolly Out），近远景透视显著变化',
        borrow: '透视视差',
        avoid: '',
        tags: ['镜头后拉'],
      },
    })
  ).card.segments[0];

  const zoom = await core.add({ type: 'video', title: '固定机位光学变焦实拍' });
  const zoomId = zoom.card.frontmatter.id;
  await core.enrich(zoomId, {
    plain_memory: '三脚架固定机位缩短焦距，前景背景同比缩小',
    candidate_concepts: ['变焦拉远'],
  });

  const look = await core.add({ type: 'video', title: '黑紫编辑器整体缩小录屏' });
  const lookId = look.card.frontmatter.id;
  await core.update(lookId, { duration_sec: 24 });
  await core.enrich(lookId, {
    plain_memory: '画面整体变小，周围露出更多卡片窗口',
    candidate_concepts: ['镜头后拉', '后拉观感'],
  });
  // User rejects Dolly Out and keeps only Pull-back impression
  await core.update(lookId, {
    candidate_concepts: ['后拉观感'],
    user_note: '只是平面缩放，无法确认 Dolly Out',
  });
  const lookSeg = (
    await core.changeSegment(lookId, {
      action: 'add',
      draft: {
        start_ms: 14000,
        end_ms: 19000,
        note: '界面缩小，周围出现更多卡片，呈后拉观感',
        borrow: '留出上下文空间',
        avoid: '不要误标成镜头后拉 Dolly Out',
        tags: ['后拉观感'],
      },
    })
  ).card.segments[0];

  // Explicit standard term: Dolly Out / 镜头后拉 -> concept match ONLY on dollyId (never zoomId, never rejected lookId!)
  for (const q of ['镜头后拉', 'Dolly Out', 'camera.dolly-out']) {
    const res = core.search({ q });
    const conceptHits = res.filter((r) => r.concept_match?.id === 'camera.dolly-out');
    assert.deepEqual(conceptHits.map((r) => r.id), [dollyId], q);
    assert.equal(conceptHits[0].match_reasons?.[0].kind, 'exact_term');
    assert.equal(res.some((r) => r.id === zoomId), false, `${q} must not merge Zoom Out`);
    // Rejected card may match only via literal user_note, never as a concept_match
    const rejectedCard = res.find((r) => r.id === lookId);
    if (rejectedCard) {
      assert.equal(rejectedCard.concept_match, undefined);
    }
  }

  // Descriptive look: punctuation variants all resolve to camera.pull-back-look
  for (const q of ['界面缩小、周围出现更多卡片', '界面缩小，周围出现更多卡片', '界面缩小 周围出现更多卡片', 'Pull-back impression']) {
    const res = core.search({ q });
    const conceptHits = res.filter((r) => r.concept_match?.id === 'camera.pull-back-look');
    assert.deepEqual(conceptHits.map((r) => r.id), [lookId], q);
    assert.equal(conceptHits[0].match_reasons?.[0].kind, 'descriptive_term');
  }

  // Reverse lookup from segment -> concepts (for #21 / #22)
  const dollyConcepts = core.getSegmentConcepts(dollyId, dollySeg.id);
  assert.deepEqual(dollyConcepts.concepts.map((c) => c.id), ['camera.dolly-out']);
  assert.equal(dollyConcepts.concepts[0].kind, 'standard');

  const lookConcepts = core.getSegmentConcepts(lookId, lookSeg.id);
  assert.deepEqual(lookConcepts.concepts.map((c) => c.id), ['camera.pull-back-look']);
  assert.equal(lookConcepts.concepts[0].kind, 'descriptive');
  assert.equal(lookConcepts.concepts[0].user_kept, false);

  // Verify SQLite in-place migration when concept_reviews_json column is missing
  core.close();
  const db = new DatabaseSync(getLibraryIndexDbPath(libraryPath));
  db.exec('ALTER TABLE cards DROP COLUMN concept_reviews_json');
  db.close();

  const afterMigration = core.search({ q: 'Dolly Out' });
  assert.deepEqual(
    afterMigration.filter((r) => r.concept_match?.id === 'camera.dolly-out').map((r) => r.id),
    [dollyId]
  );
});

test('extractVisualTermsFromText and resolveSegmentConcepts respect word boundaries, avoid and negations', () => {
  // "Sans-serif" must never trigger "Serif", and "无衬线体" must never trigger "衬线体"
  const sansHits = extractVisualTermsFromText('Use clean Sans-serif and 无衬线体 headings');
  assert.deepEqual(sansHits.map((h) => h.term.id), ['type.sans-serif', 'type.sans-serif']);

  // Plain appearance cues infer descriptive pull-back-look, never standard dolly-out; avoid & negated text are ignored
  const segConcepts = resolveSegmentConcepts({
    note: '结尾界面缩小，周围出现好多小窗口，不是镜头后拉',
    borrow: '展示整体产品结构',
    avoid: '避免运动模糊和变焦拉远',
    tags: [],
  });
  assert.deepEqual(segConcepts.map((c) => c.id), ['camera.pull-back-look']);
  assert.equal(segConcepts[0].match_basis, 'plain_cue');
  assert.equal(segConcepts[0].kind, 'descriptive');
});

test('search preserves tag, color and visual_source filters alongside natural-language queries', async (t) => {
  const { core } = setup(t);

  const webBlue = await core.add({ input: 'https://canvas-blue.example', title: '蓝白点阵画布工具' });
  await core.enrich(webBlue.card.frontmatter.id, {
    visual_source: 'design_ui',
    plain_memory: '浅白灰点阵画布背景配蓝色按钮',
    tags: ['点阵', '画布'],
    dominant_colors: ['#F8FAFC', '#2563EB'],
    candidate_concepts: ['点阵背景'],
  });

  const webPurple = await core.add({ input: 'https://canvas-purple.example', title: '黑底紫光点阵官网' });
  await core.enrich(webPurple.card.frontmatter.id, {
    visual_source: 'design_ui',
    plain_memory: '黑底紫色微光配等距点阵背景',
    tags: ['点阵', '官网'],
    dominant_colors: ['#09090B', '#7C3AED'],
    candidate_concepts: ['点阵背景'],
  });

  const filtered = core.search({
    q: '等距点阵背景',
    type: 'web',
    visual_source: 'design_ui',
    color: 'blue',
    tag: '画布',
  });
  assert.deepEqual(filtered.map((c) => c.id), [webBlue.card.frontmatter.id]);
});
