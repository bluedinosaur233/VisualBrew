#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { splitTimestampNotes } from '../../packages/core/dist/timestamps.js';
import {
  createVisualBrewCore,
  deriveColorFamilies,
  normalizeColorFamily,
  resolveVisualTerm,
  serializeCardMarkdown,
  videoPositions,
} from '../../packages/core/dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const flags = new Map();
  const booleans = new Set();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 2) {
        flags.set(arg.slice(2, eq), arg.slice(eq + 1));
      } else {
        const key = arg.slice(2);
        if (['corpus', 'queries', 'library', 'out'].includes(key) && i + 1 < argv.length) {
          flags.set(key, argv[++i]);
        } else {
          booleans.add(key);
        }
      }
    }
  }
  return { flags, booleans };
}

/**
 * Exact pre-Issue-16 baseline search algorithm (whitespace split + literal substring + CJK all-chars)
 * kept here as a fixed reference baseline so every run reproduces Legacy vs Current side by side.
 */
function runLegacySearch(docs, options = {}) {
  const filtered = docs.filter(({ doc }) => {
    const fm = doc.frontmatter;
    if (options.type && fm.type !== options.type) return false;
    if (options.visual_source && fm.visual_source !== options.visual_source) return false;
    if (options.video_mode && fm.video_mode !== options.video_mode) return false;
    if (options.status && fm.status !== options.status) return false;
    if (options.platform && fm.source_platform !== options.platform) return false;
    if (options.color) {
      const norm = normalizeColorFamily(options.color);
      if (!norm || !fm.color_families.includes(norm)) return false;
    }
    if (options.tag) {
      const tagL = options.tag.trim().toLowerCase();
      const allTags = [...fm.tags, ...doc.segments.flatMap((s) => s.tags)];
      if (!allTags.some((t) => t.toLowerCase() === tagL)) return false;
    }
    return true;
  });

  const queryTokens = (options.q ?? '')
    .trim()
    .split(/\s+/)
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length > 0);
  const term = resolveVisualTerm(options.q ?? '');
  const scored = [];

  for (const { doc, positions } of filtered) {
    const fm = doc.frontmatter;
    if (queryTokens.length === 0 && !options.tag) {
      scored.push({ doc, score: 1 });
      continue;
    }
    const tag = options.tag?.trim().toLowerCase();
    const cardTagged = tag && fm.tags.some((t) => t.toLowerCase() === tag);
    const posEntries = positions.map((segment) => ({
      segment,
      tagged: tag && segment.tags.some((t) => t.toLowerCase() === tag),
      text: [segment.id ?? segment.code, segment.note, segment.borrow, segment.avoid, ...segment.tags, segment.range]
        .join('\n')
        .toLowerCase(),
    }));

    const titleL = fm.title.toLowerCase();
    const plainL = fm.plain_memory.toLowerCase();
    const noteL = fm.user_note.toLowerCase();
    const tagsL = JSON.stringify(fm.tags).toLowerCase();
    const moodL = JSON.stringify(fm.mood).toLowerCase();
    const conceptLabel = term
      ? fm.candidate_concepts.find((label) => resolveVisualTerm(label)?.id === term.id)
      : undefined;
    const conceptsL = term ? '' : JSON.stringify(fm.candidate_concepts).toLowerCase();
    const recipeL = doc.vibe_recipe.toLowerCase();
    const promptL = doc.source_prompt.toLowerCase();
    const tsL = (fm.type === 'video' ? splitTimestampNotes(doc.timestamps).untimed : doc.timestamps).toLowerCase();
    const urlL = (fm.source_url ?? '').toLowerCase();
    const idL = fm.id.toLowerCase();

    let totalScore = 0;
    const required = [];

    for (const token of queryTokens) {
      let tokenScore = 0;
      if (titleL.includes(token)) tokenScore += 12;
      if (tagsL.includes(token)) tokenScore += 10;
      if (plainL.includes(token)) tokenScore += 9;
      if (noteL.includes(token)) tokenScore += 8;
      if (moodL.includes(token)) tokenScore += 7;
      if (conceptLabel || conceptsL.includes(token)) tokenScore += 6;
      if (recipeL.includes(token)) tokenScore += 6;
      if (promptL.includes(token)) tokenScore += 5;
      if (tsL.includes(token)) tokenScore += 4;
      if (urlL.includes(token) || idL.includes(token)) tokenScore += 2;

      const maybeColor = normalizeColorFamily(token);
      if (maybeColor && fm.color_families.includes(maybeColor)) {
        tokenScore += 5;
      }

      if (tokenScore === 0 && token.length >= 2 && /[\u4e00-\u9fff]/.test(token)) {
        const chars = Array.from(token);
        const combined = `${titleL}\n${plainL}\n${noteL}\n${tagsL}\n${conceptsL}\n${recipeL}\n${tsL}`;
        if (chars.every((ch) => combined.includes(ch))) {
          tokenScore += 2;
        }
      }

      if (tokenScore === 0) required.push(token);
      totalScore += tokenScore;
    }

    const matches = posEntries
      .filter(
        ({ text, tagged }) =>
          (!tag || cardTagged || tagged) &&
          required.every((token) => text.includes(token)) &&
          (tagged || queryTokens.some((token) => text.includes(token)))
      )
      .map((p) => p.segment);

    if (matches.length || (!required.length && (!tag || cardTagged))) {
      const bonus = matches.length ? 10 * Math.max(1, required.length) : 0;
      scored.push({ doc, score: totalScore + bonus, conceptLabel, matches });
    }
  }

  if (queryTokens.length > 0) {
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.doc.frontmatter.updated_at.localeCompare(a.doc.frontmatter.updated_at);
    });
  }

  return scored.map(({ doc, score, conceptLabel, matches }) => ({
    id: doc.frontmatter.id,
    title: doc.frontmatter.title,
    score,
    ...(matches?.length ? { segment_matches: matches } : {}),
    ...(term && conceptLabel
      ? { concept_match: { id: term.id, label: conceptLabel, status: 'candidate' } }
      : {}),
  }));
}

function buildCardDoc(entry, condition, index) {
  const ts = new Date(Date.UTC(2026, 11, 1, 10, 0, index)).toISOString();
  const isRaw = condition === 'raw';
  const includeSegments = condition === 'with_segments';

  const dominantColors = entry.dominant_colors ?? [];
  const colorFamilies = deriveColorFamilies(dominantColors);
  const title = isRaw ? entry.raw.title : entry.light.title;
  const userNote = entry.raw.user_note ?? '';
  const plainMemory = isRaw ? '' : (entry.light.plain_memory ?? '');
  const tags = isRaw ? (entry.raw.tags ?? []) : (entry.light.tags ?? []);
  const mood = isRaw ? [] : (entry.light.mood ?? []);
  const candidateConcepts = isRaw ? [] : (entry.light.candidate_concepts ?? []);
  const conceptReviews = isRaw ? [] : (entry.light.concept_reviews ?? []);
  const sourcePrompt = isRaw
    ? (entry.raw.source_prompt ?? '')
    : (entry.light.source_prompt ?? entry.raw.source_prompt ?? '');

  const segments =
    includeSegments && entry.type === 'video'
      ? (entry.segments ?? []).map((seg, idx) => ({
          id: `seg_${entry.id}_${idx + 1}`,
          card_id: entry.id,
          start_ms: seg.start_ms,
          end_ms: seg.end_ms,
          note: seg.note ?? '',
          borrow: seg.borrow ?? '',
          avoid: seg.avoid ?? '',
          tags: seg.tags ?? [],
        }))
      : [];

  const timestamps = includeSegments ? (entry.timestamps ?? '') : '';

  const doc = {
    frontmatter: {
      id: entry.id,
      title,
      type: entry.type,
      visual_source: isRaw ? null : (entry.visual_source ?? null),
      video_mode: entry.video_mode ?? null,
      clip_range: entry.clip_range ?? null,
      status: isRaw ? 'inbox' : 'ready',
      source_url: entry.type === 'web' ? entry.raw.title : null,
      source_platform: entry.source_platform ?? 'local',
      created_at: ts,
      updated_at: ts,
      revision: 1,
      duration_sec: entry.duration_sec ?? null,
      dominant_colors: dominantColors,
      color_families: colorFamilies,
      tags,
      mood,
      candidate_concepts: candidateConcepts,
      concept_reviews: conceptReviews,
      user_note: userNote,
      plain_memory: plainMemory,
      organize_elapsed_ms: isRaw ? null : 15000,
      has_source_prompt: sourcePrompt.trim().length > 0,
      has_vibe_recipe: false,
    },
    source_prompt: sourcePrompt,
    vibe_recipe: '',
    timestamps,
    segments,
    custom_sections: [],
    recipe_hash: '',
    content_hash: '',
  };

  return doc;
}

function materializeLibrary(corpus, condition) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `vbrew-eval-${condition}-`));
  const itemsDir = path.join(dir, 'items');
  fs.mkdirSync(itemsDir, { recursive: true });
  const docs = [];

  for (let i = 0; i < corpus.cards.length; i++) {
    const entry = corpus.cards[i];
    const doc = buildCardDoc(entry, condition, i);
    const cardDir = path.join(itemsDir, entry.id);
    fs.mkdirSync(cardDir, { recursive: true });
    fs.writeFileSync(path.join(cardDir, 'card.md'), serializeCardMarkdown(doc), 'utf8');
    docs.push({ doc, positions: videoPositions(doc, null) });
  }

  const core = createVisualBrewCore({ libraryPath: dir });
  core.syncIndex({ full: true });
  return { dir, core, docs };
}

function segmentOverlapsTarget(seg, target) {
  if (!seg || typeof seg.start_ms !== 'number') return false;
  if (seg.end_ms === null || seg.end_ms === undefined) {
    return seg.start_ms >= target.start_ms && seg.start_ms < target.end_ms;
  }
  return seg.start_ms < target.end_ms && target.start_ms < seg.end_ms;
}

function matchesExpected(item, q) {
  if (q.target_kind === 'segment') {
    const targets = (q.acceptable_segments ?? []).filter((t) => t.card_id === item.id);
    if (!targets.length) return { hit: false, cardHitOnly: false };
    // Opening a result plays the first match, even when the card has more matches.
    const first = item.segment_matches?.[0];
    const overlap = targets.some((target) => segmentOverlapsTarget(first, target));
    return { hit: overlap, cardHitOnly: !overlap };
  }
  return { hit: (q.acceptable_cards ?? []).includes(item.id), cardHitOnly: false };
}

function evaluateQuerySet(queries, searchFn) {
  const latencies = [];
  let top1Hits = 0;
  let top3Hits = 0;
  let zeroResults = 0;
  let cardOnlyWithoutSeg = 0;
  const failures = [];

  for (const q of queries) {
    const opts = { q: q.query, ...(q.filters ?? {}), skipSync: true };
    const t0 = performance.now();
    const results = searchFn(opts);
    const elapsed = performance.now() - t0;
    latencies.push(elapsed);

    if (results.length === 0) zeroResults++;

    const top3 = results.slice(0, 3);
    const evals = top3.map((item) => matchesExpected(item, q));
    const isTop1 = evals.length > 0 && evals[0].hit;
    const isTop3 = evals.some((e) => e.hit);
    const hadCardOnly = !isTop3 && evals.some((e) => e.cardHitOnly);

    if (isTop1) top1Hits++;
    if (isTop3) top3Hits++;
    if (hadCardOnly) cardOnlyWithoutSeg++;

    if (!isTop3) {
      failures.push({
        id: q.id,
        query: q.query,
        target_kind: q.target_kind,
        expected: q.target_kind === 'segment' ? q.acceptable_segments : q.acceptable_cards,
        result_count: results.length,
        card_hit_without_segment: hadCardOnly,
        top3: top3.map((r) => ({
          id: r.id,
          score: r.score,
          segments: (r.segment_matches ?? []).map((s) => s.range),
        })),
      });
    }
  }

  const sortedLat = [...latencies].sort((a, b) => a - b);
  const avgMs = latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;
  const p95Ms = sortedLat.length ? sortedLat[Math.min(sortedLat.length - 1, Math.floor(sortedLat.length * 0.95))] : 0;

  return {
    count: queries.length,
    top1_hits: top1Hits,
    top1_rate: queries.length ? Number((top1Hits / queries.length).toFixed(4)) : 0,
    top3_hits: top3Hits,
    top3_rate: queries.length ? Number((top3Hits / queries.length).toFixed(4)) : 0,
    zero_results: zeroResults,
    zero_result_rate: queries.length ? Number((zeroResults / queries.length).toFixed(4)) : 0,
    card_hit_without_segment: cardOnlyWithoutSeg,
    avg_latency_ms: Number(avgMs.toFixed(3)),
    p95_latency_ms: Number(p95Ms.toFixed(3)),
    failures,
  };
}

function evaluateNegatives(negatives, searchFn) {
  const unanswerable = negatives.filter((n) => n.kind === 'unanswerable');
  const conceptChecks = negatives.filter((n) => n.kind !== 'unanswerable');

  const unanswerableDetails = unanswerable.map((n) => {
    const res = searchFn({ q: n.query, skipSync: true });
    return {
      id: n.id,
      query: n.query,
      result_count: res.length,
      passed: res.length === 0,
      returned: res.slice(0, 3).map((r) => r.id),
    };
  });

  const conceptCheckDetails = conceptChecks.map((n) => {
    const res = searchFn({ q: n.query, skipSync: true });
    const forbiddenHits = res
      .filter((r) => (n.forbidden_concept_cards ?? []).includes(r.id) && r.concept_match)
      .map((r) => ({ id: r.id, concept_match: r.concept_match }));
    const anyForbiddenForDistinct =
      n.kind === 'distinct_term'
        ? res.filter((r) => (n.forbidden_concept_cards ?? []).includes(r.id)).map((r) => r.id)
        : [];
    return {
      id: n.id,
      query: n.query,
      passed: forbiddenHits.length === 0 && anyForbiddenForDistinct.length === 0,
      forbidden_concept_hits: forbiddenHits,
      forbidden_any_hits: anyForbiddenForDistinct,
      returned: res.slice(0, 5).map((r) => ({ id: r.id, concept_match: r.concept_match ?? null })),
    };
  });

  return {
    unanswerable_total: unanswerable.length,
    unanswerable_zero_hits: unanswerableDetails.filter((d) => d.passed).length,
    unanswerable_zero_rate: unanswerable.length
      ? Number((unanswerableDetails.filter((d) => d.passed).length / unanswerable.length).toFixed(4))
      : 1,
    unanswerable_details: unanswerableDetails,
    concept_boundary_total: conceptChecks.length,
    concept_boundary_passed: conceptCheckDetails.filter((d) => d.passed).length,
    concept_boundary_details: conceptCheckDetails,
  };
}

function evaluateBilingualTriplets(triplets, searchFn) {
  const rows = [];
  for (const t of triplets) {
    const expected = new Set(t.expected_concept_cards);
    const excluded = new Set(t.excluded_concept_cards);
    const forms = {};
    for (const formKey of ['plain', 'zh', 'en']) {
      const q = t[formKey];
      const res = searchFn({ q, skipSync: true });
      const conceptHits = res.filter((r) => r.concept_match?.id === t.concept_id).map((r) => r.id);
      const conceptHitSet = new Set(conceptHits);
      const recalled = [...expected].filter((id) => conceptHitSet.has(id)).length;
      const leaked = res
        .filter((r) => excluded.has(r.id) && r.concept_match)
        .map((r) => ({ id: r.id, concept: r.concept_match?.id }));
      forms[formKey] = {
        query: q,
        total_results: res.length,
        concept_hits: conceptHits,
        concept_recall: expected.size ? Number((recalled / expected.size).toFixed(4)) : 1,
        leaked_excluded_concepts: leaked,
        top_reason: res[0]?.match_reasons?.[0]?.label ?? (res[0]?.concept_match ? `candidate:${res[0].concept_match.label}` : null),
      };
    }
    rows.push({
      concept_id: t.concept_id,
      kind: t.kind,
      expected_count: expected.size,
      ...forms,
    });
  }
  return rows;
}

function pct(v) {
  return `${(v * 100).toFixed(1)}%`;
}

function printHumanSummary(report) {
  console.log(`VisualBrew Search Benchmark (${report.corpus_size} cards)`);
  console.log('='.repeat(78));
  console.log('');
  console.log('1. Condition & Engine Comparison (Holdout Split — Unseen During Tuning)');
  console.log('| Engine | Condition | Split | N | Top-1 | Top-3 | Zero-Res | Card-Only(NoSeg) | Avg(ms) |');
  console.log('|---|---|---|---:|---:|---:|---:|---:|---:|');
  for (const engine of ['legacy', 'current']) {
    for (const cond of ['raw', 'light', 'with_segments']) {
      const m = report.engines[engine][cond];
      for (const [label, stats] of [
        ['holdout:card', m.holdout_card],
        ['holdout:segment', m.holdout_segment],
        ['holdout:all', m.holdout_all],
      ]) {
        console.log(
          `| ${engine} | ${cond} | ${label} | ${stats.count} | ${pct(stats.top1_rate)} (${stats.top1_hits}) | ${pct(stats.top3_rate)} (${stats.top3_hits}) | ${pct(stats.zero_result_rate)} | ${stats.card_hit_without_segment} | ${stats.avg_latency_ms} |`
        );
      }
    }
  }
  console.log('');
  console.log('2. Dev Split Comparison (with_segments)');
  console.log('| Engine | Split | N | Top-1 | Top-3 | Zero-Res | Avg(ms) |');
  console.log('|---|---|---:|---:|---:|---:|---:|');
  for (const engine of ['legacy', 'current']) {
    const m = report.engines[engine].with_segments;
    for (const [label, stats] of [
      ['dev:card', m.dev_card],
      ['dev:segment', m.dev_segment],
      ['dev:all', m.dev_all],
    ]) {
      console.log(
        `| ${engine} | ${label} | ${stats.count} | ${pct(stats.top1_rate)} (${stats.top1_hits}) | ${pct(stats.top3_rate)} (${stats.top3_hits}) | ${pct(stats.zero_result_rate)} | ${stats.avg_latency_ms} |`
      );
    }
  }
  console.log('');
  console.log('3. Negatives & Concept Boundaries (with_segments)');
  for (const engine of ['legacy', 'current']) {
    const neg = report.engines[engine].with_segments.negatives;
    console.log(
      `- ${engine}: unanswerable zero-result = ${neg.unanswerable_zero_hits}/${neg.unanswerable_total} (${pct(neg.unanswerable_zero_rate)}), concept boundary checks = ${neg.concept_boundary_passed}/${neg.concept_boundary_total}`
    );
  }
  console.log('');
  console.log('4. Bilingual Triplets — Current Engine (with_segments)');
  console.log('| Concept ID | Kind | Plain Recall | Zh Recall | En Recall | Leaked Confusable |');
  console.log('|---|---|---:|---:|---:|---:|');
  for (const row of report.engines.current.with_segments.bilingual_triplets) {
    const leaks =
      row.plain.leaked_excluded_concepts.length +
      row.zh.leaked_excluded_concepts.length +
      row.en.leaked_excluded_concepts.length;
    console.log(
      `| ${row.concept_id} | ${row.kind} | ${pct(row.plain.concept_recall)} | ${pct(row.zh.concept_recall)} | ${pct(row.en.concept_recall)} | ${leaks} |`
    );
  }

  const curFailures = report.engines.current.with_segments.holdout_all.failures;
  if (curFailures.length > 0) {
    console.log('');
    console.log(`5. Current Engine Holdout Failures (${curFailures.length})`);
    for (const f of curFailures) {
      console.log(
        `  - [${f.id}] "${f.query}" expected=${JSON.stringify(f.expected)} got=${JSON.stringify(f.top3)} (card_only=${f.card_hit_without_segment})`
      );
    }
  }
}

function main() {
  const { flags, booleans } = parseArgs(process.argv.slice(2));
  const corpusPath = flags.get('corpus') ?? path.join(__dirname, 'corpus.json');
  const queriesPath = flags.get('queries') ?? path.join(__dirname, 'queries.json');
  const externalLibrary = flags.get('library');

  const queriesData = JSON.parse(fs.readFileSync(queriesPath, 'utf8'));

  if (externalLibrary) {
    const core = createVisualBrewCore({ libraryPath: externalLibrary });
    try {
      core.syncIndex({ full: false });
      const holdoutCard = queriesData.holdout.filter((q) => q.target_kind === 'card');
      const holdoutSeg = queriesData.holdout.filter((q) => q.target_kind === 'segment');
      const searchFn = (opts) => core.search(opts);
      const report = {
        mode: 'external_library',
        library_path: externalLibrary,
        holdout_card: evaluateQuerySet(holdoutCard, searchFn),
        holdout_segment: evaluateQuerySet(holdoutSeg, searchFn),
        holdout_all: evaluateQuerySet(queriesData.holdout, searchFn),
        negatives: evaluateNegatives(queriesData.negatives ?? [], searchFn),
        bilingual_triplets: evaluateBilingualTriplets(queriesData.bilingual_triplets ?? [], searchFn),
      };
      if (booleans.has('json')) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(JSON.stringify(report, null, 2));
      }
    } finally {
      core.close();
    }
    return;
  }

  const corpus = JSON.parse(fs.readFileSync(corpusPath, 'utf8'));
  const conditions = ['raw', 'light', 'with_segments'];
  const envs = {};

  const devCard = queriesData.dev.filter((q) => q.target_kind === 'card');
  const devSeg = queriesData.dev.filter((q) => q.target_kind === 'segment');
  const holdoutCard = queriesData.holdout.filter((q) => q.target_kind === 'card');
  const holdoutSeg = queriesData.holdout.filter((q) => q.target_kind === 'segment');

  try {
    for (const cond of conditions) {
      envs[cond] = materializeLibrary(corpus, cond);
    }

    const report = {
      generated_at: new Date().toISOString(),
      corpus_size: corpus.cards.length,
      corpus_breakdown: {
        video: corpus.cards.filter((c) => c.type === 'video').length,
        web: corpus.cards.filter((c) => c.type === 'web').length,
        image: corpus.cards.filter((c) => c.type === 'image').length,
        prompt: corpus.cards.filter((c) => c.type === 'prompt').length,
      },
      query_counts: {
        dev_card: devCard.length,
        dev_segment: devSeg.length,
        holdout_card: holdoutCard.length,
        holdout_segment: holdoutSeg.length,
        negatives: queriesData.negatives.length,
        bilingual_triplets: queriesData.bilingual_triplets.length,
      },
      engines: {
        legacy: {},
        current: {},
      },
    };

    for (const cond of conditions) {
      const { core, docs } = envs[cond];
      const legacyFn = (opts) => runLegacySearch(docs, opts);
      const currentFn = (opts) => core.search(opts);

      for (const [engineName, fn] of [
        ['legacy', legacyFn],
        ['current', currentFn],
      ]) {
        report.engines[engineName][cond] = {
          dev_card: evaluateQuerySet(devCard, fn),
          dev_segment: evaluateQuerySet(devSeg, fn),
          dev_all: evaluateQuerySet(queriesData.dev, fn),
          holdout_card: evaluateQuerySet(holdoutCard, fn),
          holdout_segment: evaluateQuerySet(holdoutSeg, fn),
          holdout_all: evaluateQuerySet(queriesData.holdout, fn),
          negatives: evaluateNegatives(queriesData.negatives, fn),
          bilingual_triplets: evaluateBilingualTriplets(queriesData.bilingual_triplets, fn),
        };
      }
    }

    const outPath = flags.get('out');
    if (outPath) {
      fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
    }

    if (booleans.has('json')) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      printHumanSummary(report);
    }
  } finally {
    for (const env of Object.values(envs)) {
      env.core.close();
      fs.rmSync(env.dir, { recursive: true, force: true });
    }
  }
}

main();
