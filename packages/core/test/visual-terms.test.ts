import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  VISUAL_TERMS, createVisualBrewCore, getLibraryIndexDbPath,
  parseCardMarkdown, resolveVisualTerm, VisualBrewConflictError,
} from '../src/index.js';

test('curated terms have unique names, verifiable definitions and separate comparison links', () => {
  assert.deepEqual(new Set(VISUAL_TERMS.map(t => t.category)),
    new Set(['camera', 'transition', 'effect', 'style', 'type']));
  for (const term of VISUAL_TERMS) {
    assert.ok(term.zh && term.en && term.explanation && term.cues);
    assert.ok(term.aliases.length && term.compare.length);
    if (term.kind === 'standard') assert.match(term.source ?? '', /^https:\/\//);
    for (const name of [term.id, term.zh, term.en, ...term.aliases]) {
      assert.equal(resolveVisualTerm(name), term, name);
    }
    for (const other of term.compare) {
      assert.notEqual(other, term.id);
      assert.equal(resolveVisualTerm(other)?.id, other);
    }
  }
});

test('an apparent pull-back, physical motion, zoom and independent layers remain distinct', async () => {
  const libraryPath = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-terms-'));
  const core = createVisualBrewCore({ libraryPath });
  try {
    for (const label of ['后拉观感', '镜头后拉', '变焦拉远', '分层缩放', 'Sans-serif']) {
      const { card } = await core.add({ input: 'sample', title: 'sample' });
      await core.enrich(card.frontmatter.id, { candidate_concepts: [label] });
    }
    for (const [query, label, id] of [
      ['界面缩小、周围卡片出现', '后拉观感', 'camera.pull-back-look'],
      ['界面缩小、周围出现更多卡片', '后拉观感', 'camera.pull-back-look'],
      ['  DOLLY   out ', '镜头后拉', 'camera.dolly-out'],
      ['camera.zoom-out', '变焦拉远', 'camera.zoom-out'],
      ['图层分别缩放', '分层缩放', 'effect.layered-scaling'],
      ['无衬线体', 'Sans-serif', 'type.sans-serif'],
    ]) {
      assert.deepEqual(core.search({ q: query }).map(r => r.concept_match),
        [{ id, label, status: 'candidate' }], query);
    }
    assert.deepEqual(core.search({ q: 'Serif' }), []);
    assert.equal(resolveVisualTerm('后拉观感')?.kind, 'descriptive');
    assert.equal(resolveVisualTerm('分层缩放')?.kind, 'descriptive');
  } finally {
    core.close();
    fs.rmSync(libraryPath, { recursive: true, force: true });
  }
});

test('opening a legacy card preserves its original names without inferring user decisions', () => {
  const { frontmatter } = parseCardMarkdown('---\ncandidate_concepts: [Dolly Out, 镜头后拉]\n---\n');
  assert.deepEqual(frontmatter.candidate_concepts, ['Dolly Out', '镜头后拉']);
  assert.deepEqual(frontmatter.concept_reviews, []);
});

test('card-local corrections survive stale analysis, alias changes and a fresh SQLite database', async () => {
  const libraryPath = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-reviews-'));
  const core = createVisualBrewCore({ libraryPath });
  try {
    const { card, paths } = await core.add({ input: 'sample', user_note: '我的笔记' });
    const { id } = card.frontmatter;
    const suggestions = await core.enrich(id, {
      candidate_concepts: ['镜头后拉', 'Dolly Out', '点阵背景', '模型新词'],
    });
    assert.deepEqual(suggestions.card.frontmatter.candidate_concepts, ['镜头后拉', '点阵背景', '模型新词']);
    const edit = await core.update(id, {
      candidate_concepts: ['后拉观感', '我的说法', '点阵背景'],
    }, { expectedRevision: suggestions.card.frontmatter.revision });
    await assert.rejects(core.update(id, { candidate_concepts: [] }, {
      expectedRevision: suggestions.card.frontmatter.revision,
    }), VisualBrewConflictError);
    const reviews = edit.card.frontmatter.concept_reviews;
    assert.deepEqual(reviews, [
      { id: 'camera.dolly-out', label: '镜头后拉', decision: 'rejected' },
      { id: null, label: '模型新词', decision: 'rejected' },
      { id: 'camera.pull-back-look', label: '后拉观感', decision: 'kept' },
      { id: null, label: '我的说法', decision: 'kept' },
    ]);
    await core.enrich(id, {
      candidate_concepts: ['Dolly Back', '模型新词', '镜头拉远', '叠化'],
    }, { expectedRecipeHash: suggestions.recipe_hash });
    const disk = parseCardMarkdown(fs.readFileSync(paths.cardMd, 'utf8')).frontmatter;
    assert.deepEqual(disk.concept_reviews, reviews);
    assert.equal(disk.user_note, '我的笔记');
    assert.deepEqual(disk.candidate_concepts, ['后拉观感', '叠化', '我的说法']);
    assert.equal(resolveVisualTerm('模型新词'), undefined);
    assert.equal(resolveVisualTerm('我的说法'), undefined);

    core.close();
    fs.unlinkSync(getLibraryIndexDbPath(libraryPath));
    core.syncIndex({ full: true });
    assert.deepEqual(core.search({ q: 'Dolly Out' }), []);
    assert.equal(core.search({ q: '镜头拉远' })[0].concept_match?.label, '后拉观感');
    assert.deepEqual(core.get(id).card.frontmatter.concept_reviews, reviews);
    // A literal mention in the user's notes remains findable without a concept link.
    await core.update(id, { user_note: '无法确认 Dolly Out' });
    const [textHit] = core.search({ q: 'Dolly Out' });
    assert.equal(textHit.id, id);
    assert.equal(textHit.concept_match, undefined);
    await core.update(id, { candidate_concepts: ['Dolly Back'] });
    const restored = await core.enrich(id, { candidate_concepts: [] });
    assert.deepEqual(restored.card.frontmatter.candidate_concepts, ['Dolly Back']);
    assert.equal(core.search({ q: '镜头后拉' })[0].id, id);
  } finally {
    core.close();
    fs.rmSync(libraryPath, { recursive: true, force: true });
  }
});
