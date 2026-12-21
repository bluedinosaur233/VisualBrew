import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createVisualBrewCore, findVisualTerms, sha256Hex } from '../src/index.js';

const term_id = 'camera.pull-back-look';
const note = '中心缩小，周围的面板露出。';
const lesson = {
  start_ms: 1250, end_ms: 3000, term_id, observation: note, evidence: '两次抽帧',
  basis: '主体占比变小', uncertainty: '无法核实机位', effect: '交代空间',
  suitable: '概览', unsuitable: '精读', description: '从单卡拉远到网格',
};

function setup(t: test.TestContext) {
  const libraryPath = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-dictionary-'));
  const core = createVisualBrewCore({ libraryPath });
  t.after(() => {
    core.close();
    fs.rmSync(libraryPath, { recursive: true, force: true });
  });
  return core;
}

test('term search shares IDs, aliases and plain cues without expanding comparisons', () => {
  for (const q of ['后拉观感', 'PULL-back impression', '镜头拉远', '界面缩小，周围出现更多卡片', note]) {
    assert.deepEqual(findVisualTerms(q).map(t => t.id), [term_id]);
  }
  assert.deepEqual(findVisualTerms('Dolly Back').map(t => t.id), ['camera.dolly-out']);
  assert.deepEqual(findVisualTerms('无衬线体').map(t => t.id), ['type.sans-serif']);
  assert.deepEqual(findVisualTerms('词表之外的新说法'), []);
});

test('dictionary merges lessons, marks and timestamps across cards and restores personal decisions', async t => {
  const core = setup(t);
  const a = await core.add({ type: 'video', title: '工作台', clip_range: '01:00-01:10' });
  const b = await core.add({ type: 'video', title: '收件箱',
    timestamps: '00:01.250-00:03 镜头拉远\n00:04 不是变焦拉远' });
  const id = a.card.frontmatter.id;
  for (const record of [a, b]) {
    fs.writeFileSync(path.join(record.paths.mediaDir, 'original.mp4'), 'fixture');
    await core.update(record.card.frontmatter.id, { duration_sec: 10 });
  }
  const mark = (await core.changeSegment(id, { action: 'add', draft: {
    start_ms: lesson.start_ms, end_ms: lesson.end_ms, tags: ['镜头拉远', term_id],
    note, avoid: 'Dolly Out',
  } })).card.segments[0];
  const start = await core.changeBreakdown(id, { action: 'start', segment: mark.id });
  await core.changeBreakdown(id, { action: 'finish', run: start.latest!.id,
    entries: [lesson, lesson, { ...lesson, term_id: null }] });
  const all = () => core.getDictionary().cases;
  assert.equal(all().length, 2);
  const first = all().find(c => c.card_id === id)!;
  assert.equal(first.label, '00:01.25-00:03');
  assert.equal(first.position.kind === 'video' && first.position.segment_id, mark.id);
  assert.match(first.note, /交代空间/);
  for (const c of all()) {
    assert.equal(c.status, 'pending');
    assert.equal(c.term_id, term_id);
    await core.changeDictionary({ action: 'review', key: c.key, status: 'confirmed' });
  }
  assert.equal(new Set(all().filter(c => c.status === 'confirmed').map(c => c.card_id)).size, 2);
  await Promise.all([
    core.changeDictionary({ action: 'note', term_id, expected: '', value: '自己的说法' }),
    core.changeDictionary({ action: 'favorite', term_id, value: true }),
    core.changeDictionary({ action: 'board', key: first.key, add: true }),
  ]);
  await assert.rejects(core.changeDictionary({ action: 'note', term_id, expected: '', value: '旧版本' }), /已更新/);
  await core.changeDictionary({ action: 'board', key: first.key, add: true });
  assert.equal(core.getDictionary().board.length, 1);
  const replaceWith = 'effect.layered-scaling';
  await core.changeDictionary({ action: 'review', key: first.key, status: 'rejected', replaceWith });
  assert.equal(all().find(c => c.key === first.key)?.status, 'rejected');
  assert.equal(all().find(c => c.key === first.key)?.replacement, replaceWith);
  assert.equal(all().find(c => c.term_id === replaceWith)?.status, 'confirmed');
  assert.equal(all().find(c => c.term_id === replaceWith)?.correctedFrom, term_id);
  await assert.rejects(core.changeDictionary({ action: 'board', key: first.key, add: true }));
  await core.enrich(id, { candidate_concepts: ['生造术语'] });
  core.syncIndex({ full: true });
  const reopened = createVisualBrewCore({ libraryPath: core.libraryPath });
  try {
    assert.deepEqual(reopened.getDictionary().terms[term_id], { note: '自己的说法', favorite: true });
    assert.equal(reopened.getDictionary().cases.find(c => c.term_id === replaceWith)?.status, 'confirmed');
  } finally { reopened.close(); }
  await core.changeSegment(id, { action: 'delete', expected: mark });
  assert.equal(all().length, 1);
  assert.equal(core.getDictionary().board[0].note, first.note);
  fs.unlinkSync(path.join(b.paths.mediaDir, 'original.mp4'));
  assert.equal(all()[0].unavailable, '本地原件缺失');
  await core.remove(b.card.frontmatter.id);
  core.syncIndex({ full: true });
  assert.deepEqual(all(), []);
  assert.equal(core.getDictionary().terms[term_id].note, '自己的说法');
});

test('card rejections override dictionary confirmations, keeping a candidate does not verify it', async t => {
  const core = setup(t);
  const { card } = await core.add({ type: 'image', user_note: '不是 Dolly Out，镜头拉远' });
  const id = card.frontmatter.id;
  await core.update(id, { candidate_concepts: ['镜头拉远'] });
  const [item] = core.getDictionary().cases;
  assert.equal(item.status, 'pending');
  await core.changeDictionary({ action: 'review', key: item.key, status: 'confirmed' });
  await core.update(id, { candidate_concepts: [] });
  await core.enrich(id, { candidate_concepts: [term_id] });
  assert.deepEqual(core.getDictionary().cases.map(c => c.status), ['rejected']);
});

test('web and image regions keep exact coordinates, detect replaced originals and stale board links', async t => {
  const core = setup(t);
  const rect = { x: 1250, y: 8000, width: 4000, height: 1200 };
  for (const type of ['image', 'web'] as const) {
    const { card, paths } = await core.add({ type, title: type });
    const card_id = card.frontmatter.id;
    const file = path.join(paths.mediaDir, 'original.png');
    fs.writeFileSync(file, 'PNG fixture');
    const region = { card_id, term_id: 'style.dot-grid', note: '手动区域', rect };
    await assert.rejects(core.changeDictionary({ action: 'region', region: {
      ...region, rect: { ...rect, height: 5000 },
    } }));
    await core.changeDictionary({ action: 'region', region });
    await core.changeDictionary({ action: 'region', region });
    const items = () => core.getDictionary(card_id).cases;
    assert.equal(items().length, 1);
    const [item] = items();
    assert.equal(item.status, 'confirmed');
    assert.deepEqual(item.position, { kind: 'region', rect });
    await core.changeDictionary({ action: 'board', key: item.key, add: true });
    fs.writeFileSync(file, 'replacement');
    assert.equal(items()[0].unavailable, '原件已更换');
    fs.writeFileSync(file, 'PNG fixture');
    assert.equal(items()[0].unavailable, null);
    await core.changeDictionary({ action: 'removeRegion', key: item.key });
    assert.deepEqual(items(), []);
  }
  assert.equal(core.getDictionary().board.length, 2);
  assert.ok(!fs.readFileSync(path.join(core.libraryPath, 'boards', 'default.json'), 'utf8').includes('original.png'));
});

test('the dictionary reads existing region lessons without promoting or duplicating suggestions', async t => {
  const core = setup(t);
  const { card, paths } = await core.add({ type: 'web', title: '海报' });
  const card_id = card.frontmatter.id;
  const original = path.join(paths.mediaDir, 'original.png');
  fs.writeFileSync(original, 'page');
  const entry = {
    ...lesson, term_id: 'style.dot-grid', name: '底纹', created_at: new Date().toISOString(),
    rect: { x: 50, y: 200, width: 7500, height: 3600 }, original_hash: sha256Hex('page'),
    review: { description: '让圆点对齐主体', borrow: '', avoid: '', correction: '' },
  };
  const file = path.join(paths.itemDir, 'regions.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, card_id, entries: [
    { ...entry, id: 'first' }, { ...entry, id: 'second' },
  ] }));
  const cases = () => core.getDictionary().cases;
  assert.equal(cases().length, 1);
  assert.equal(cases()[0].status, 'pending');
  assert.match(cases()[0].note, /让圆点对齐主体/);
  fs.writeFileSync(original, 'new page');
  assert.ok(cases().every(c => c.unavailable));
});

test('invalid personal data is never silently overwritten', async t => {
  const core = setup(t);
  const file = path.join(core.libraryPath, '.visualbrew', 'dictionary.json');
  fs.writeFileSync(file, '{bad');
  await assert.rejects(core.changeDictionary({ action: 'favorite', term_id, value: true }), /已保留/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{bad');
});
