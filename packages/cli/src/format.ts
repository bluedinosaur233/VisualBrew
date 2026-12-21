import type {
  CardRecord,
  CardSummary,
  DoctorReport,
  ProcessMediaResult,
  SegmentMatch,
  SyncIndexResult,
} from '@visualbrew/core';
import type { SetupAgentResult } from './setup-agent.js';
import { resolveVisualTerm, segmentTimes, type VisualTerm } from '@visualbrew/core';

export function printJson(data: unknown): void {
  process.stdout.write(JSON.stringify(data, null, 2) + '\n');
}

export function formatVisualTermsHuman(terms: readonly VisualTerm[]): string {
  if (!terms.length) return '词表未收录，保留普通描述。';
  return terms.map(entry => {
    const comparisons = entry.compare.map(id => resolveVisualTerm(id)?.zh).join('、');
    return [
      `${entry.zh} · ${entry.en}  [${entry.id} · ${entry.kind === 'standard' ? '通行术语' : '描述性说法'}]`,
      entry.explanation,
      `常见说法  ${entry.aliases.join(' / ')}`,
      `识别线索  ${entry.cues}`,
      `对照  ${comparisons}`,
      ...(entry.source ? [`出处  ${entry.source}`] : []),
    ].join('\n');
  }).join('\n\n');
}

export function formatSegment(s: SegmentMatch): string {
  const concepts = s.concepts?.length
    ? '概念 ' + s.concepts.map((c) => `${c.zh}(${c.id})`).join('/')
    : '';
  return [
    s.range, s.id ?? '时间笔记', s.note,
    s.borrow && '借鉴 ' + s.borrow, s.avoid && '避免 ' + s.avoid,
    ...s.tags.map(t => '#' + t),
    concepts,
    s.source_range && s.source_range !== s.range && '源时间 ' + s.source_range,
  ].filter(Boolean).join(' · ');
}

export function formatCardRecordHuman(rec: CardRecord): string {
  const fm = rec.card.frontmatter;
  const lines: string[] = [
    `ID:           ${fm.id}`,
    `Title:        ${fm.title}`,
    `Type:         ${fm.type}${fm.video_mode ? ` (${fm.video_mode}${fm.clip_range ? ` ${fm.clip_range}` : ''})` : ''}`,
    `Status:       ${fm.status} (rev ${fm.revision}, recipe_hash=${rec.recipe_hash})`,
    `Platform:     ${fm.source_platform}${fm.source_url ? ` · ${fm.source_url}` : ''}`,
  ];
  if (fm.dominant_colors.length > 0) {
    lines.push(
      `Colors:       ${fm.dominant_colors.join(', ')} [${fm.color_families.join(', ')}]`
    );
  }
  if (fm.tags.length > 0) {
    lines.push(`Tags:         ${fm.tags.join(', ')}`);
  }
  if (fm.mood.length > 0) {
    lines.push(`Mood:         ${fm.mood.join(', ')}`);
  }
  if (fm.candidate_concepts.length) {
    lines.push(`Candidates:   ${fm.candidate_concepts.join(', ')}`);
  }
  for (const review of fm.concept_reviews) {
    lines.push(`User ${review.decision}: ${review.label}${review.id ? ' (' + review.id + ')' : ''}`);
  }
  if (fm.user_note) {
    lines.push(`User Note:    ${fm.user_note}`);
  }
  if (fm.plain_memory) {
    lines.push(`Plain Memory: ${fm.plain_memory}`);
  }

  const stepsStr = Object.entries(rec.media_job.steps)
    .map(([k, v]) => `${k}=${v.status}`)
    .join(', ');
  lines.push(`Media Steps:  ${stepsStr}`);
  lines.push(`Card File:    ${rec.paths.cardMd}`);
  if (rec.paths.original) lines.push(`Original:     ${rec.paths.original}`);
  if (rec.paths.preview) lines.push(`Preview:      ${rec.paths.preview}`);
  if (rec.paths.cover) lines.push(`Cover:        ${rec.paths.cover}`);
  if (rec.paths.storyboard) lines.push(`Storyboard:   ${rec.paths.storyboard}`);
  if (rec.paths.webTokens) lines.push(`Web Tokens:   ${rec.paths.webTokens}`);
  if (rec.paths.viewport) lines.push(`Viewport:     ${rec.paths.viewport}`);

  if (rec.card.source_prompt) {
    lines.push('', '--- Source Prompt ---', rec.card.source_prompt);
  }
  if (rec.card.vibe_recipe) {
    lines.push('', '--- AI Vibe Recipe ---', rec.card.vibe_recipe);
  }
  if (rec.card.timestamps) {
    lines.push('', '--- Timestamps ---', rec.card.timestamps);
  }
  for (const s of rec.card.segments) {
    lines.push(formatSegment({ ...s, ...segmentTimes(s.start_ms, s.end_ms, rec.media_job) }));
  }
  return lines.join('\n');
}

export function formatCardListHuman(cards: CardSummary[]): string {
  if (cards.length === 0) {
    return 'No matching cards found.';
  }
  return cards
    .map((c) => {
      const mode = c.video_mode ? `:${c.video_mode}` : '';
      const clip = c.clip_range ? ` [${c.clip_range}]` : '';
      const tags = c.tags.length > 0 ? `  #${c.tags.join(' #')}` : '';
      const mediaFlags = Object.entries(c.media_state)
        .filter(([, s]) => s !== 'skipped' && s !== 'done')
        .map(([k, s]) => `${k}:${s}`)
        .join(', ');
      const pendingNote = mediaFlags ? `  (${mediaFlags})` : '';
      const match = c.concept_match ? `  [candidate: ${c.concept_match.label} · ${c.concept_match.id}]` : '';
      const nonSegReasons = (c.match_reasons ?? []).filter((r) => r.field !== 'segment');
      const reasonLine = nonSegReasons.length > 0
        ? '  命中: ' + nonSegReasons
            .slice(0, 3)
            .map((r) => (r.snippet ? `${r.label}「${r.snippet}」` : r.label))
            .join(' | ')
        : null;
      return [
        `[${c.status}] ${c.id}  (${c.type}${mode}${clip})  ${c.title}${tags}${match}${pendingNote}`,
        ...(reasonLine ? [reasonLine] : []),
        ...(c.segment_matches ?? []).map(s => '  ' + formatSegment(s)),
        ...(c.region_matches ?? []).map(r => '  ' + r.name + ' · ' + JSON.stringify(r.rect) + ' · ' + r.id),
      ].join('\n');
    })
    .join('\n');
}

export function formatProcessMediaHuman(res: ProcessMediaResult): string {
  if (res.processed.length === 0) {
    return 'No pending media steps to process.';
  }
  return res.processed
    .map((p) => {
      const exec = p.executed_steps.length > 0 ? p.executed_steps.join(', ') : 'none';
      const failed =
        p.failed_steps.length > 0
          ? ` | failed: ${p.failed_steps.map((f) => `${f.step}(${f.error})`).join('; ')}`
          : '';
      return `${p.card_id}: executed=[${exec}]${failed}`;
    })
    .join('\n');
}

export function formatSyncHuman(res: SyncIndexResult): string {
  return `Reindex (${res.mode}) complete in ${res.duration_ms}ms: indexed=${res.indexed}, updated=${res.updated}, removed=${res.removed}, total=${res.total}`;
}

export function formatDoctorHuman(report: DoctorReport): string {
  const fmtTool = (t: DoctorReport['tools']['ffmpeg']) =>
    t.available
      ? `OK (${t.source}: ${t.path}${t.version ? ` · ${t.version}` : ''})`
      : 'MISSING (run `vbrew doctor --install`)';

  return [
    `VisualBrew Doctor`,
    `Library Path:       ${report.library_path} (${report.library_exists ? 'OK' : 'MISSING'})`,
    `SQLite Index:       ${report.sqlite_exists ? 'OK' : 'NOT YET BUILT'} (indexed=${report.sqlite_card_count}, disk=${report.disk_card_count})`,
    `Portable Bin Dir:   ${report.portable_bin_dir}`,
    `ffmpeg:             ${fmtTool(report.tools.ffmpeg)}`,
    `ffprobe:            ${fmtTool(report.tools.ffprobe)}`,
    `yt-dlp:             ${fmtTool(report.tools.ytDlp)}`,
    `Pending Media:      ${report.pending_media_cards} card(s)`,
    `Pending Desktop:    ${report.pending_desktop_cards} card(s)`,
    `Overall Status:     ${report.healthy ? 'HEALTHY' : 'NEEDS ATTENTION'}`,
  ].join('\n');
}

export function formatSetupAgentHuman(res: SetupAgentResult): string {
  const lines = ['VisualBrew Agent Skill Setup:'];
  for (const e of res.entries) {
    lines.push(
      `  [${e.dry_run ? 'DRY-RUN' : 'INSTALLED'}] ${e.target} -> ${e.destination}`
    );
  }
  lines.push('', 'Optional AGENTS.md snippet:', '', res.agents_md_snippet);
  return lines.join('\n');
}
