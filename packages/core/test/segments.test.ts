import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createVisualBrewCore, getLibraryIndexDbPath, type SegmentDraft } from '../src/index.js';

const orbit: SegmentDraft = {
  start_ms: 16125, end_ms: 20000, note: '轨道收拢', borrow: '向心节奏',
  avoid: '金融组件', tags: ['聚合', '动效'],
};
const space: SegmentDraft = {
  start_ms: 37000, end_ms: 42000, note: '空间拉远', borrow: '透视变化',
  avoid: '过度模糊', tags: ['动效'],
};

function setup(t: test.TestContext) {
  const libraryPath = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-segments-'));
  const core = createVisualBrewCore({ libraryPath });
  const other = createVisualBrewCore({ libraryPath });
  t.after(() => {
    core.close();
    other.close();
    fs.rmSync(libraryPath, { recursive: true, force: true });
  });
  return { core, other };
}

test('two marks on one local timeline survive renames, rebuilds and concurrent changes', async t => {
  const { core, other } = setup(t);
  const legacy = '- `00:02` 单点\n- `00:05` – `00:08.25` 淡入\n手稿 1920:1080 保持原文';
  const rec = await core.add({ type: 'video', title: '演示', clip_range: '01:00-01:42', timestamps: legacy });
  const id = rec.card.frontmatter.id;
  const original = path.join(rec.paths.mediaDir, 'original.mp4');
  fs.writeFileSync(original, 'keep original');
  await core.update(id, { duration_sec: 42 });
  const first = (await core.changeSegment(id, { action: 'add', draft: orbit })).card.segments[0];
  const second = (await core.changeSegment(id, { action: 'add', draft: space })).card.segments[1];
  assert.equal(core.get(id).card.frontmatter.status, 'inbox');
  assert.notEqual(first.id, second.id);
  assert.deepEqual(fs.readdirSync(rec.paths.derivedDir), []);
  const hits = (q: string) => core.search({ q })[0]?.segment_matches ?? [];
  assert.equal(hits('单点')[0].end_ms, null);
  assert.equal(hits('淡入')[0].range, '00:05-00:08.25');
  assert.deepEqual(hits('手稿'), []);
  assert.equal(hits('演示 向心节奏')[0].source_range, '01:16.125-01:20');
  assert.equal(hits('金融组件')[0].id, first.id);
  assert.equal(hits('拉远')[0].id, second.id);
  assert.equal(hits('动效').length, 2);
  assert.deepEqual(core.search({ q: '向心节奏 透视变化' }), []);
  assert.equal(core.search({ tag: '聚合' })[0].segment_matches?.length, 1);
  assert.deepEqual(core.search({ tag: '聚合', q: '透视变化' }), []);

  const cases = '## 案例\n' + first.id + ' 教学建议\n' + second.id + ' 另一段';
  const broken = '## 收藏片段 (Video Segment)\n```yaml\nincomplete: [\n```';
  fs.appendFileSync(rec.paths.cardMd, '\n' + cases + '\n\n' + broken + '\n');
  await Promise.all([
    core.changeSegment(id, { action: 'edit', expected: first, draft: { ...orbit, note: '向内合拢' } }),
    other.enrich(id, { title: '重命名', timestamps: '00:10 模型建议' }, { appendTimestamps: true }),
  ]);
  const updated = core.get(id).card;
  assert.equal(updated.timestamps, legacy + '\n00:10 模型建议');
  assert.equal(updated.segments[0].id, first.id);
  assert.equal(updated.segments[0].note, '向内合拢');
  assert.deepEqual(updated.segments[1], second);
  await assert.rejects(other.changeSegment(id, { action: 'edit', expected: first, draft: orbit }), { code: 'CONFLICT' });
  await assert.rejects(other.changeSegment(id, { action: 'delete', expected: first }), { code: 'CONFLICT' });
  core.syncIndex({ full: true });
  assert.equal(hits('向内合拢')[0].id, first.id);
  assert.equal(core.resolveSegment(id, first.id).title, '重命名');
  const resolved = other.resolveSegment(id, second.id);
  await other.changeSegment(id, { action: 'delete', expected: resolved.segment });
  core.syncIndex({ full: true });
  assert.deepEqual(core.search({ q: '空间拉远' }), []);
  assert.throws(() => core.resolveSegment(id, second.id), { code: 'SEGMENT_NOT_FOUND' });
  assert.equal(core.resolveSegment(id, first.id).original, original);
  assert.equal(hits('聚合')[0].id, first.id);
  assert.deepEqual(core.get(id).card.segments, [updated.segments[0]]);
  const raw = fs.readFileSync(rec.paths.cardMd, 'utf8');
  assert.ok(raw.includes(cases) && raw.includes(broken) && raw.includes(legacy));
  assert.equal(fs.readFileSync(original, 'utf8'), 'keep original');
});

test('timed legacy notes cannot supply context for a different moment', async t => {
  const { core } = setup(t);
  const timestamps = '00:02–00:06 柠檬色\n00:10–00:12 卡片旋转\n手稿 1920:1080';
  const { card } = await core.add({ type: 'video', title: '产品展示', timestamps });
  const id = card.frontmatter.id;
  await core.update(id, { duration_sec: 30 });
  const saved = await core.changeSegment(id, {
    action: 'add', draft: { start_ms: 14000, end_ms: 17000, note: '沙漠', tags: ['风景'] },
  });
  const verify = () => {
    assert.deepEqual(core.search({ q: '柠檬色 卡片旋转' }), []);
    assert.deepEqual(core.search({ q: '沙漠 卡片旋转' }), []);
    assert.deepEqual(core.search({ tag: '风景', q: '产品展示' })[0]?.segment_matches?.map(s => s.id),
      [saved.card.segments[0].id]);
    assert.deepEqual(core.search({ tag: '风景', q: '卡片旋转' }), []);
    assert.equal(core.search({ q: '00:02–00:06' })[0].segment_matches?.[0].note, '柠檬色');
    assert.equal(core.search({ q: '产品展示 卡片旋转' })[0].segment_matches?.[0].range, '00:10-00:12');
    assert.equal(core.search({ q: '手稿 沙漠' })[0].segment_matches?.[0].id, saved.card.segments[0].id);
    assert.equal(core.get(id).card.timestamps, timestamps);
  };
  verify();
  core.close();
  const db = new DatabaseSync(getLibraryIndexDbPath(core.libraryPath));
  db.exec("UPDATE meta SET value = '1' WHERE key = 'schema_version'");
  db.prepare('UPDATE cards SET timestamps_text = ? WHERE id = ?').run(timestamps, id);
  db.close();
  verify();
  core.syncIndex({ full: true });
  verify();
});

test('reject invalid ranges and non-video cards, allow a bare mark up to the final millisecond', async t => {
  const { core } = setup(t);
  const nonVideo = await core.add({ type: 'prompt', title: 'test' });
  await assert.rejects(core.changeSegment(nonVideo.card.frontmatter.id, { action: 'add', draft: orbit }),
    { code: 'INVALID_ARGUMENT' });
  const { card } = await core.add({ type: 'video', title: 'test' });
  const id = card.frontmatter.id;
  await assert.rejects(core.changeSegment(id, { action: 'add', draft: orbit }), { code: 'DURATION_UNKNOWN' });
  await core.update(id, { duration_sec: 20 });
  for (const [start_ms, end_ms] of [[-1, 3], [5, 5], [5, 4], [NaN, 10], [0, 1.2], [0, 20001]]) {
    await assert.rejects(core.changeSegment(id, { action: 'add', draft: { ...orbit, start_ms, end_ms } }));
  }
  const draft = { start_ms: 0, end_ms: 20000 };
  await core.changeSegment(id, { action: 'add', draft });
  assert.equal(core.get(id).card.segments.length, 1);
});

test('unfinished legacy Markdown cannot hide a user mark after reload', async t => {
  const { core } = setup(t);
  const timestamps = '00:04 自由笔记\n```\n未结束的代码块';
  const { card } = await core.add({ type: 'video', timestamps });
  const id = card.frontmatter.id;
  await core.update(id, { duration_sec: 24 });
  const note = '第一行\n## Timestamps\n```';
  const saved = await core.changeSegment(id, { action: 'add', draft: { ...orbit, note } });
  await core.enrich(id, { timestamps: '00:10 新建议' }, { appendTimestamps: true });
  const restored = core.get(id).card;
  assert.equal(restored.timestamps, timestamps + '\n00:10 新建议');
  assert.deepEqual(restored.segments, saved.card.segments);
});

test('incremental upgrade indexes legacy ranges without rewriting Markdown', async t => {
  const { core } = setup(t);
  const rec = await core.add({ type: 'video', timestamps: '01:02:03.456—01:03:00 旧笔记' });
  const before = fs.readFileSync(rec.paths.cardMd);
  core.close();
  const db = new DatabaseSync(getLibraryIndexDbPath(core.libraryPath));
  db.exec('ALTER TABLE cards DROP COLUMN positions_json');
  db.close();
  const hit = core.search({ q: '旧笔记' })[0].segment_matches?.[0];
  assert.equal(hit?.start_ms, 3723456);
  assert.equal(hit?.end_ms, 3780000);
  assert.deepEqual(fs.readFileSync(rec.paths.cardMd), before);
});
