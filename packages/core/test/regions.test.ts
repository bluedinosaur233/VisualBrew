import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createVisualBrewCore } from '../src/index.js';

const rect = { x: 5000, y: 1000, width: 5000, height: 8000 };
const entry = {
  name: '右侧主图', rect, term_id: 'style.negative-space', observation: '右侧只有一个主体',
  basis: '左侧暗部没有图案', uncertainty: '光源未知', evidence: '整张原图与右侧对照',
  effect: '左边可放标题', suitable: '封面', unsuitable: '长表格', description: '主体靠右',
};
function setup(t: test.TestContext) {
  const libraryPath = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-regions-'));
  const core = createVisualBrewCore({ libraryPath });
  t.after(() => {
    core.close();
    fs.rmSync(libraryPath, { recursive: true, force: true });
  });
  return core;
}

test('regions require the same original and valid evidence, protect author content and personal edits', async t => {
  const core = setup(t);
  const { card, paths } = await core.add({ type: 'image', source_prompt: 'author', vibe_recipe: 'keep' });
  const id = card.frontmatter.id;
  const original = path.join(paths.mediaDir, 'original.png');
  assert.equal(core.getRegions(id).original_hash, null);
  fs.writeFileSync(original, 'first');
  const hash = core.getRegions(id).original_hash!;
  const append = (entries: unknown[]) => core.changeRegions(id, { action: 'append', original_hash: hash, entries });
  for (const bad of [{ x: -1 }, { width: 5001 }, { height: 0 }, { y: 1.1 }]) {
    await assert.rejects(append([entry, { ...entry, rect: { ...rect, ...bad } }]), /坐标/);
  }
  await assert.rejects(append([{ ...entry, evidence: '' }]), /取样范围/);
  await assert.rejects(append([{ ...entry, term_id: 'Negative Space' }]), /术语/);
  assert.deepEqual(core.getRegions(id).entries, []);
  const first = (await append([{ ...entry, id: 'fake', review: {}, source_prompt: 'invented' }])).entries[0];
  assert.notEqual(first.id, 'fake');
  assert.equal(first.review, null);
  assert.ok(!('source_prompt' in first));
  const review = { description: '保留呼吸感', borrow: '左侧暗色', avoid: '', correction: '光源未测' };
  const change = { action: 'review', id: first.id, expected: null, review } as const;
  await core.changeRegions(id, change);
  await assert.rejects(core.changeRegions(id, change), /个人修改/);
  assert.equal(core.search({ q: '呼吸感', skipSync: true })[0].region_matches?.[0].id, first.id);
  await append([entry]);
  const cases = core.getDictionary().cases;
  assert.equal(cases.length, 1);
  assert.equal(cases[0].status, 'pending');
  await core.changeDictionary({ action: 'review', key: cases[0].key, status: 'confirmed' });
  core.syncIndex({ full: true });
  assert.equal(core.getDictionary().cases[0].status, 'confirmed');
  await core.changeDictionary({ action: 'review', key: cases[0].key, status: 'rejected',
    replaceWith: 'style.visual-hierarchy' });
  assert.deepEqual(core.search({ q: 'Negative Space' }), []);
  assert.equal(core.search({ q: '排版层级' })[0].region_matches?.[0].term_id, 'style.visual-hierarchy');
  assert.equal(core.get(id).card.content_hash, card.content_hash);
  fs.writeFileSync(original, 'replacement');
  await assert.rejects(append([entry]), /已更换/);
  assert.ok(core.getDictionary().cases.every(c => c.unavailable));
  fs.unlinkSync(original);
  assert.equal(core.getRegions(id).original_hash, null);
  assert.deepEqual(core.getRegions(id).entries[1].review, review);
});

test('web region search keeps positions separate, reloads external edits and isolates malformed files', async t => {
  const core = setup(t);
  const { card, paths } = await core.add({ type: 'web', title: 'Station' });
  const id = card.frontmatter.id;
  fs.writeFileSync(path.join(paths.mediaDir, 'original.png'), 'web');
  await core.changeRegions(id, {
    action: 'append', original_hash: core.getRegions(id).original_hash!,
    entries: [{ ...entry, name: 'Aurora' }, { ...entry, name: 'Lagoon', term_id: null,
      technique: { zh: '暖色光斑' }, rect: { ...rect, x: 0 } }],
  });
  assert.deepEqual(core.search({ q: 'Aurora Lagoon' }), []);
  for (const q of ['主体旁边留空', 'Negative Space', '留白', 'style.negative-space', 'Station Aurora']) {
    const result = core.search({ q })[0];
    assert.equal(result.region_matches?.length, 1);
    assert.equal(result.region_matches[0].name, 'Aurora');
    assert.equal(result.segment_matches, undefined);
  }
  const file = path.join(paths.itemDir, 'regions.json');
  const raw = fs.readFileSync(file);
  fs.unlinkSync(file);
  assert.deepEqual(core.search({ q: 'Lagoon' }), []);
  fs.writeFileSync(file, raw);
  assert.equal(core.search({ q: 'Lagoon' })[0].region_matches?.[0].name, 'Lagoon');
  fs.writeFileSync(file, '{broken');
  core.syncIndex({ full: true });
  assert.equal(core.search({ q: 'Station' }).length, 1);
  assert.throws(() => core.getRegions(id), /已保留/);
  assert.deepEqual(core.search({ q: 'Lagoon' }), []);
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
});
