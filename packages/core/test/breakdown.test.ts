import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createVisualBrewCore } from '../src/index.js';

const lesson = {
  start_ms: 3125, end_ms: 5000, observation: '面板缩小，出现新窗口',
  term_id: 'camera.pull-back-look', evidence: '选区抽帧，未听声音',
  basis: '中心面板的边缘向内收', uncertainty: '无法确认透视变化',
  effect: '从一个功能带到整体', suitable: '介绍产品', unsuitable: '读小字',
  description: '缩小差异窗口，露出周围的测试结果。',
};
const review = {
  description: '保留文档居中，展示其他页面。', correction: '没有看到透视变化。',
  borrow: '始终保持中心位置', avoid: '不要用原来的代码',
};

function setup(t: test.TestContext) {
  const libraryPath = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-lessons-'));
  const core = createVisualBrewCore({ libraryPath });
  t.after(() => {
    core.close();
    fs.rmSync(libraryPath, { recursive: true, force: true });
  });
  return { core, libraryPath };
}

test('breakdown is opt-in and isolated from captures, recipes, segment edits and reindexing', async t => {
  const { core, libraryPath } = setup(t);
  const { card, paths } = await core.add({
    type: 'video', clip_range: '01:00-01:20', vibe_recipe: '旧配方', user_note: '备注', timestamps: '00:02 原文',
  });
  const id = card.frontmatter.id;
  assert.deepEqual(core.getBreakdown(id).entries, []);
  assert.equal(core.getBreakdown(id).latest, null);
  const start = () => core.changeBreakdown(id, { action: 'start' });
  assert.equal((await start()).latest?.status, 'missing');
  fs.writeFileSync(path.join(paths.mediaDir, 'original.mp4'), 'fixture with cached duration');
  await core.update(id, { duration_sec: 20 });
  const mark = (await core.changeSegment(id, {
    action: 'add', draft: { start_ms: 3000, end_ms: 6000, note: '旁边出现卡片' },
  })).card.segments[0];
  const before = fs.readFileSync(paths.cardMd, 'utf8');
  const { latest } = await core.changeBreakdown(id, { action: 'start', segment: mark.id });
  assert.equal(latest?.status, 'processing');
  const done = await core.changeBreakdown(id, {
    action: 'finish', run: latest!.id, entries: [{ ...lesson, review, id: 'fake' }],
  });
  const entry = done.entries[0];
  assert.equal(entry.range, '00:03.125-00:05');
  assert.equal(entry.source_range, '01:03.125-01:05');
  assert.equal(entry.segment_id, mark.id);
  assert.deepEqual(entry.segment_bounds, { start_ms: 3000, end_ms: 6000 });
  assert.equal(entry.review, null);
  assert.notEqual(entry.id, 'fake');
  assert.equal(fs.readFileSync(paths.cardMd, 'utf8'), before);
  const edit = () => core.changeBreakdown(id, { action: 'review', id: entry.id, expected: null, review });
  const next = (await start()).latest!;
  await Promise.all([
    edit(), core.enrich(id, { title: '新标题' }),
    core.changeBreakdown(id, { action: 'finish', run: next.id, entries: [{ ...lesson, term_id: null }] }),
  ]);
  await assert.rejects(edit(), /个人修改已更新/);
  const retry = (await start()).latest!;
  await core.changeBreakdown(id, { action: 'fail', run: retry.id, error: '读不到画面' });
  await core.changeSegment(id, { action: 'delete', expected: mark });
  core.syncIndex({ full: true });
  const other = createVisualBrewCore({ libraryPath });
  try {
    const restored = other.getBreakdown(id);
    assert.equal(restored.latest?.status, 'failed');
    assert.equal(restored.entries.length, 2);
    assert.equal(restored.entries[0].term_id, null);
    assert.deepEqual(restored.entries[1], { ...entry, review });
    const saved = other.get(id).card;
    assert.equal(saved.vibe_recipe, '旧配方');
    assert.equal(saved.timestamps, '00:02 原文');
    assert.equal(saved.frontmatter.user_note, '备注');
    assert.deepEqual(saved.segments, []);
  } finally {
    other.close();
  }
});

test('reject stale runs, invalid evidence and out-of-scope entries atomically', async t => {
  const { core } = setup(t);
  const prompt = await core.add({ type: 'prompt', title: '示例' });
  assert.throws(() => core.getBreakdown(prompt.card.frontmatter.id), /仅视频/);
  const { card, paths } = await core.add({ type: 'video' });
  const id = card.frontmatter.id;
  fs.writeFileSync(path.join(paths.mediaDir, 'original.mp4'), 'stub');
  await core.update(id, { duration_sec: 10 });
  const start = (range: string) => core.changeBreakdown(id, { action: 'start', range });
  await assert.rejects(start('1-10.001'), /时长/);
  const old = (await start('0-10')).latest!;
  const run = (await start('3.125-5')).latest!.id;
  await assert.rejects(core.changeBreakdown(id, { action: 'fail', run: old.id, error: '迟到' }), /替代/);
  const submit = (entries: unknown) => core.changeBreakdown(id, { action: 'finish', run, entries });
  for (const bad of [{ start_ms: 3124 }, { start_ms: 3333.3 }, { end_ms: 5001 },
    { end_ms: 3125 }, { uncertainty: ' ' }, { evidence: null }, { term_id: 'fake' }]) {
    await assert.rejects(submit([lesson, { ...lesson, ...bad }]), { code: 'INVALID_BREAKDOWN' });
  }
  assert.deepEqual(core.getBreakdown(id).entries, []);
  assert.equal((await submit([lesson])).latest?.status, 'ready');
  await assert.rejects(submit([lesson]), /结束/);
  const file = path.join(paths.itemDir, 'breakdown.json');
  fs.writeFileSync(file, '{broken');
  await assert.rejects(start('1-5'), /原文件已保留/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
  assert.equal(core.get(id).card.frontmatter.id, id);
});
