#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type CardStatus,
  type CardType,
  type MediaStepName,
  type SourcePlatform,
  type VideoMode,
  type VisualSource,
  VisualBrewConflictError,
  VISUAL_TERMS,
  resolveVisualTerm,
  VisualBrewError,
  createVisualBrewCore,
  installPortableTools,
  readGlobalConfig,
  resolveLibraryPath,
  writeGlobalConfig,
} from '@visualbrew/core';
import {
  formatCardListHuman,
  formatCardRecordHuman,
  formatDoctorHuman,
  formatProcessMediaHuman,
  formatSegment,
  formatSetupAgentHuman,
  formatSyncHuman,
  formatVisualTermsHuman,
  printJson,
} from './format.js';
import {
  AGENTS_MD_SNIPPET,
  MANAGED_AGENT_TARGETS,
  type AgentTarget,
  type ManagedAgentTarget,
  inspectAgentSkillsStatus,
  setupAgentSkill,
  syncInstalledAgentSkills,
  uninstallAgentSkill,
} from './setup-agent.js';

interface ParsedArgs {
  command: string | null;
  positionals: string[];
  flags: Map<string, string[]>;
  booleans: Set<string>;
}

const VALUE_FLAGS = new Set([
  'library',
  'type',
  'visual-source',
  'title',
  'video-mode',
  'clip-range',
  'note',
  'user-note',
  'plain-memory',
  'prompt',
  'prompt-file',
  'recipe',
  'recipe-file',
  'timestamps',
  'timestamps-file',
  'tags',
  'mood',
  'concepts',
  'colors',
  'status',
  'elapsed-ms',
  'expected-recipe-hash',
  'expected-revision',
  'q',
  'query',
  'color',
  'tag',
  'platform',
  'sort',
  'limit',
  'offset',
  'step',
  'range',
  'segment',
  'run',
  'file',
  'original-hash',
  'error',
  'at',
  'fps',
  'max-frames',
  'out',
  'tools',
  'set-library',
  'home-dir',
  'cwd',
  'attach-file',
  'source-url',
]);

function parseArgv(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string[]>();
  const booleans = new Set<string>();

  const pushFlag = (key: string, val: string) => {
    const arr = flags.get(key) ?? [];
    arr.push(val);
    flags.set(key, arr);
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx > 2) {
        const key = arg.slice(2, eqIdx);
        const val = arg.slice(eqIdx + 1);
        pushFlag(key, val);
      } else {
        const key = arg.slice(2);
        if (VALUE_FLAGS.has(key) && i + 1 < argv.length) {
          pushFlag(key, argv[++i]);
        } else {
          booleans.add(key);
        }
      }
      continue;
    }
    if (arg === '-h') {
      booleans.add('help');
      continue;
    }
    if (arg === '-q' && i + 1 < argv.length) {
      pushFlag('q', argv[++i]);
      continue;
    }
    positionals.push(arg);
  }

  const command = positionals.length > 0 ? positionals[0] : null;
  return {
    command,
    positionals: positionals.slice(1),
    flags,
    booleans,
  };
}

function getFlag(parsed: ParsedArgs, ...names: string[]): string | undefined {
  for (const name of names) {
    const vals = parsed.flags.get(name);
    if (vals && vals.length > 0) {
      return vals[vals.length - 1];
    }
  }
  return undefined;
}

function getListFlag(parsed: ParsedArgs, name: string): string[] | undefined {
  const vals = parsed.flags.get(name);
  if (!vals || vals.length === 0) return undefined;
  const out: string[] = [];
  for (const chunk of vals) {
    for (const part of chunk.split(',')) {
      const trimmed = part.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out;
}

function readTextOrFile(
  direct?: string,
  filePath?: string
): string | undefined {
  if (filePath) {
    return fs.readFileSync(filePath, 'utf8');
  }
  return direct;
}

function printHelp(): void {
  process.stdout.write(`VisualBrew CLI (visualbrew / vbrew)
Brew visual references into AI-ready style recipes.

Usage:
  vbrew <command> [args] [options]

Commands:
  add <url|file|text>      Capture a reference (returns ID & media status immediately)
  inbox                    List cards with status=inbox for light organization
  get <id>                 Read a card or resolve a saved mark with --segment <segment-id>
  terms [name or ID]       List or look up bilingual visual terms and comparison cues
  regions <id>             Read web/image lessons. Append with --original-hash <hash> --file <json>.
  breakdown <id>           Read video lessons. Begin with --start [--range <start-end> | --segment <id>].
                           Submit with --run <id> --file <lessons.json> or --run <id> --error <reason>.
  enrich <id>              Patch light-organization metadata (conflict-safe); a vibe recipe is optional
  update <id>              Update user fields (user_note, source_prompt, vibe_recipe, status, etc.)
    --concepts "a,b"       Edit candidates. Added labels persist, removed ones are rejected.
  search                   Search cards, segment notes, intentions, tags and timestamps
  process [id]             Run or resume pending/failed local media tasks
  frames <id>              Original-size PNG (--at 00:05.125) or JPG strip (--range 00:05-00:08 --fps 4)
  clip <id>                Export MP4 with audio if present (--range 00:05-00:08). Times are card-local.
                           Both clip and frames accept --segment <segment-id> in place of --range.
  reindex                  Rebuild SQLite index from plain-text card.md folders
  doctor                   Check ffmpeg / yt-dlp / library health (use --install for portable setup)
  setup-agent [target]     Manage SKILL.md: status | sync | antigravity | minimax | agents | codex | claude | generic | all
  config                   Inspect or switch the active VisualBrew library path

Global Options:
  --json                   Output structured JSON to stdout
  --library <path>         Override library directory for this command
  -h, --help               Show help
`);
}

export async function runCli(argv: string[]): Promise<number> {
  const parsed = parseArgv(argv);
  const asJson = parsed.booleans.has('json');

  if (!parsed.command || parsed.booleans.has('help') || parsed.command === 'help') {
    printHelp();
    return 0;
  }

  const libraryOverride = getFlag(parsed, 'library');

  // Commands that do not require opening the library DB first
  if (parsed.command === 'terms') {
    const name = getFlag(parsed, 'q', 'query') ?? parsed.positionals.join(' ');
    const term = resolveVisualTerm(name);
    const terms = term ? [term] : name ? [] : VISUAL_TERMS;
    if (asJson) {
      printJson({ count: terms.length, terms });
    } else {
      process.stdout.write(formatVisualTermsHuman(terms) + '\n');
    }
    return 0;
  }

  if (parsed.command === 'setup-agent') {
    if (parsed.booleans.has('print-agents-md')) {
      if (asJson) {
        printJson({ agents_md_snippet: AGENTS_MD_SNIPPET });
      } else {
        process.stdout.write(AGENTS_MD_SNIPPET + '\n');
      }
      return 0;
    }
    const rawTarget = (parsed.positionals[0] ?? 'status').toLowerCase();
    const homeDir = getFlag(parsed, 'home-dir');

    if (rawTarget === 'status') {
      const report = inspectAgentSkillsStatus({ homeDir });
      if (asJson) {
        printJson(report);
      } else {
        process.stdout.write(
          `VisualBrew Skill Status (source #${report.source_hash}):\n` +
            report.entries
              .map(
                (e) =>
                  `  [${e.status.toUpperCase()}] ${e.target.padEnd(12)} ${e.installed_hash ?? '------------'}  ${e.destination}`
              )
              .join('\n') +
            '\n'
        );
      }
      return 0;
    }

    if (rawTarget === 'sync') {
      const res = syncInstalledAgentSkills({
        dryRun: parsed.booleans.has('dry-run'),
        homeDir,
      });
      if (asJson) {
        printJson(res);
      } else {
        process.stdout.write(formatSetupAgentHuman(res) + '\n');
      }
      return 0;
    }

    if (rawTarget === 'uninstall') {
      const targetToRemove = (parsed.positionals[1] ?? '').toLowerCase();
      if (!(MANAGED_AGENT_TARGETS as readonly string[]).includes(targetToRemove)) {
        throw new VisualBrewError(
          'INVALID_ARGUMENT',
          `Usage: vbrew setup-agent uninstall <${MANAGED_AGENT_TARGETS.join('|')}>`
        );
      }
      const res = uninstallAgentSkill(targetToRemove as ManagedAgentTarget, {
        homeDir,
      });
      if (asJson) {
        printJson(res);
      } else {
        process.stdout.write(
          res.removed
            ? `Uninstalled ${res.target}: removed ${res.directory}\n`
            : `${res.target} was not installed.\n`
        );
      }
      return 0;
    }

    const validTargets: Array<Exclude<AgentTarget, 'sync' | 'status'>> = [
      'antigravity',
      'minimax',
      'agents',
      'codex',
      'claude',
      'generic',
      'all',
    ];
    if (!validTargets.includes(rawTarget as Exclude<AgentTarget, 'sync' | 'status'>)) {
      throw new VisualBrewError(
        'INVALID_ARGUMENT',
        `Unknown setup-agent target "${rawTarget}". Valid targets: status, sync, uninstall, ${validTargets.join(', ')}`
      );
    }
    const res = setupAgentSkill(
      rawTarget as Exclude<AgentTarget, 'sync' | 'status'>,
      {
        dryRun: parsed.booleans.has('dry-run'),
        homeDir,
        cwd: getFlag(parsed, 'cwd'),
      }
    );
    if (asJson) {
      printJson(res);
    } else {
      process.stdout.write(formatSetupAgentHuman(res) + '\n');
    }
    return 0;
  }

  if (parsed.command === 'config') {
    const newLib = getFlag(parsed, 'set-library');
    if (newLib) {
      const updated = writeGlobalConfig({ activeLibraryPath: newLib });
      if (asJson) {
        printJson({ active_library_path: updated.activeLibraryPath });
      } else {
        process.stdout.write(
          `Active library path set to: ${updated.activeLibraryPath}\n`
        );
      }
      return 0;
    }
    const resolved = resolveLibraryPath(libraryOverride);
    const globalCfg = readGlobalConfig();
    const core = createVisualBrewCore({ libraryPath: resolved });
    try {
      const libCfg = core.getConfig();
      const out = {
        active_library_path: resolved,
        configured_library_path: globalCfg.activeLibraryPath,
        library_config: libCfg,
      };
      if (asJson) {
        printJson(out);
      } else {
        process.stdout.write(JSON.stringify(out, null, 2) + '\n');
      }
      return 0;
    } finally {
      core.close();
    }
  }

  const core = createVisualBrewCore({ libraryPath: libraryOverride });
  try {
    switch (parsed.command) {
      case 'add': {
        const inputStr = parsed.positionals.join(' ').trim() || undefined;
        const sourcePrompt = readTextOrFile(
          getFlag(parsed, 'prompt'),
          getFlag(parsed, 'prompt-file')
        );
        const vibeRecipe = readTextOrFile(
          getFlag(parsed, 'recipe'),
          getFlag(parsed, 'recipe-file')
        );
        const timestamps = readTextOrFile(
          getFlag(parsed, 'timestamps'),
          getFlag(parsed, 'timestamps-file')
        );
        const explicitUrl = getFlag(parsed, 'source-url');
        if (!inputStr && !explicitUrl && !sourcePrompt) {
          throw new VisualBrewError(
            'INVALID_ARGUMENT',
            'Usage: vbrew add <url|file|text> [--type ...] [--clip-range "00:12-00:25"] [--note "..."]'
          );
        }

        const record = await core.add({
          input: inputStr,
          source_url: explicitUrl,
          type: getFlag(parsed, 'type') as CardType | undefined,
          visual_source: getFlag(parsed, 'visual-source') as
            | VisualSource
            | undefined,
          title: getFlag(parsed, 'title'),
          video_mode: getFlag(parsed, 'video-mode') as VideoMode | undefined,
          clip_range: getFlag(parsed, 'clip-range'),
          user_note: getFlag(parsed, 'note', 'user-note'),
          plain_memory: getFlag(parsed, 'plain-memory'),
          source_prompt: sourcePrompt,
          vibe_recipe: vibeRecipe,
          timestamps,
          tags: getListFlag(parsed, 'tags'),
          mood: getListFlag(parsed, 'mood'),
          status: getFlag(parsed, 'status') as CardStatus | undefined,
          processMediaNow: parsed.booleans.has('process'),
        });

        const payload = {
          id: record.card.frontmatter.id,
          type: record.card.frontmatter.type,
          status: record.card.frontmatter.status,
          video_mode: record.card.frontmatter.video_mode,
          clip_range: record.card.frontmatter.clip_range,
          recipe_hash: record.recipe_hash,
          media_state: Object.fromEntries(
            Object.entries(record.media_job.steps).map(([k, v]) => [k, v.status])
          ),
          web_capture: record.media_job.steps.web_capture.status,
          paths: record.paths,
          card: record.card,
          media_job: record.media_job,
        };

        if (asJson) {
          printJson(payload);
        } else {
          process.stdout.write(formatCardRecordHuman(record) + '\n');
        }
        return 0;
      }

      case 'inbox': {
        const limitRaw = getFlag(parsed, 'limit');
        const limit = limitRaw ? Number.parseInt(limitRaw, 10) : undefined;
        const items = core.search({ status: 'inbox', limit });
        if (asJson) {
          printJson({ count: items.length, items });
        } else {
          process.stdout.write(formatCardListHuman(items) + '\n');
        }
        return 0;
      }

      case 'regions': {
        const [id, extra] = parsed.positionals;
        const file = getFlag(parsed, 'file');
        const hash = getFlag(parsed, 'original-hash');
        if (!id || extra || parsed.booleans.has('file') || parsed.booleans.has('original-hash') ||
            file === '' || hash === '' || Boolean(file) !== Boolean(hash)) {
          throw new VisualBrewError('INVALID_ARGUMENT', 'Usage: vbrew regions <id> [--original-hash <hash> --file <path>]');
        }
        if (file && hash) {
          const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
          let entries: unknown;
          try { entries = JSON.parse(raw); } catch {
            throw new VisualBrewError('INVALID_REGION', 'Expected a UTF-8 JSON array of region lessons');
          }
          printJson(await core.changeRegions(id, { action: 'append', original_hash: hash, entries }));
        } else {
          printJson(core.getRegions(id));
        }
        return 0;
      }

      case 'breakdown': {
        const [id, extra] = parsed.positionals;
        const start = parsed.booleans.has('start');
        const range = getFlag(parsed, 'range');
        const segment = getFlag(parsed, 'segment');
        const run = getFlag(parsed, 'run');
        const file = getFlag(parsed, 'file');
        const error = getFlag(parsed, 'error');
        if (!id || extra || parsed.flags.has('start') ||
            ['range', 'segment', 'run', 'file', 'error'].some(key =>
              parsed.booleans.has(key) || getFlag(parsed, key) === '') ||
            (!start && (range !== undefined || segment !== undefined)) ||
            (start && run) || (file && error) || Boolean(run) !== Boolean(file || error)) {
          throw new VisualBrewError('INVALID_ARGUMENT',
            'Usage: vbrew breakdown <id> [--start [--range <range> | --segment <id>] | --run <id> (--file <path> | --error <reason>)]');
        }
        let data;
        if (start) {
          data = await core.changeBreakdown(id, { action: 'start', range, segment });
        } else if (run && error) {
          data = await core.changeBreakdown(id, { action: 'fail', run, error });
        } else if (run && file) {
          const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
          let entries: unknown;
          try {
            entries = JSON.parse(raw);
          } catch {
            throw new VisualBrewError('INVALID_BREAKDOWN', 'Expected a UTF-8 JSON array of lessons');
          }
          data = await core.changeBreakdown(id, { action: 'finish', run, entries });
        } else {
          data = core.getBreakdown(id);
        }
        printJson(data);
        return 0;
      }

      case 'get': {
        const cardId = parsed.positionals[0];
        if (!cardId) {
          throw new VisualBrewError('INVALID_ARGUMENT', 'Usage: vbrew get <id>');
        }
        const segmentId = getFlag(parsed, 'segment');
        if (segmentId !== undefined || parsed.booleans.has('segment')) {
          if (!segmentId) throw new VisualBrewError('INVALID_ARGUMENT', 'Expected a segment ID.');
          const ref = core.resolveSegment(cardId, segmentId);
          if (asJson) printJson(ref);
          else {
            const conceptLine = ref.concepts.length
              ? '概念: ' + ref.concepts.map((c) => `${c.zh} (${c.id} · ${c.kind === 'standard' ? '通行术语' : '描述性说法'})`).join(' / ')
              : null;
            process.stdout.write(
              [cardId, ref.title, formatSegment(ref.segment), conceptLine, ref.original ?? '原件缺失']
                .filter(Boolean)
                .join('\n') + '\n'
            );
          }
          return 0;
        }
        const record = core.get(cardId);
        if (asJson) {
          printJson(record);
        } else {
          process.stdout.write(formatCardRecordHuman(record) + '\n');
        }
        return 0;
      }

      case 'enrich': {
        const cardId = parsed.positionals[0];
        if (!cardId) {
          throw new VisualBrewError(
            'INVALID_ARGUMENT',
            'Usage: vbrew enrich <id> [--title ...] [--tags ...] [--plain-memory ...] [--concepts ...] [--timestamps-file ... --append-timestamps] [--elapsed-ms ...] [--recipe-file ...] [--expected-recipe-hash ...]'
          );
        }
        const vibeRecipe = readTextOrFile(
          getFlag(parsed, 'recipe'),
          getFlag(parsed, 'recipe-file')
        );
        const timestamps = readTextOrFile(
          getFlag(parsed, 'timestamps'),
          getFlag(parsed, 'timestamps-file')
        );
        const expRevRaw = getFlag(parsed, 'expected-revision');
        const expectedRevision = expRevRaw
          ? Number.parseInt(expRevRaw, 10)
          : undefined;
        const elapsedRaw = getFlag(parsed, 'elapsed-ms');
        const elapsedMs = elapsedRaw !== undefined ? Number(elapsedRaw) : undefined;
        if (
          elapsedMs !== undefined &&
          (!Number.isFinite(elapsedMs) || elapsedMs < 0)
        ) {
          throw new VisualBrewError(
            'INVALID_ARGUMENT',
            '--elapsed-ms must be a non-negative number of milliseconds'
          );
        }

        const record = await core.enrich(
          cardId,
          {
            title: getFlag(parsed, 'title'),
            visual_source: getFlag(parsed, 'visual-source') as
              | VisualSource
              | undefined,
            tags: getListFlag(parsed, 'tags'),
            mood: getListFlag(parsed, 'mood'),
            candidate_concepts: getListFlag(parsed, 'concepts'),
            plain_memory: getFlag(parsed, 'plain-memory'),
            vibe_recipe: vibeRecipe,
            timestamps,
            dominant_colors: getListFlag(parsed, 'colors'),
            organize_elapsed_ms: elapsedMs,
            status: (getFlag(parsed, 'status') as CardStatus | undefined) ?? 'ready',
          },
          {
            expectedRecipeHash: getFlag(parsed, 'expected-recipe-hash'),
            expectedRevision,
            appendTimestamps: parsed.booleans.has('append-timestamps'),
          }
        );

        if (asJson) {
          printJson(record);
        } else {
          process.stdout.write(formatCardRecordHuman(record) + '\n');
        }
        return 0;
      }

      case 'update': {
        const cardId = parsed.positionals[0];
        if (!cardId) {
          throw new VisualBrewError(
            'INVALID_ARGUMENT',
            'Usage: vbrew update <id> [--note ...] [--title ...] [--status ...] ...'
          );
        }
        const sourcePrompt = readTextOrFile(
          getFlag(parsed, 'prompt'),
          getFlag(parsed, 'prompt-file')
        );
        const vibeRecipe = readTextOrFile(
          getFlag(parsed, 'recipe'),
          getFlag(parsed, 'recipe-file')
        );
        const timestamps = readTextOrFile(
          getFlag(parsed, 'timestamps'),
          getFlag(parsed, 'timestamps-file')
        );
        const expRevRaw = getFlag(parsed, 'expected-revision');
        const expectedRevision = expRevRaw
          ? Number.parseInt(expRevRaw, 10)
          : undefined;

        const record = await core.update(
          cardId,
          {
            title: getFlag(parsed, 'title'),
            type: getFlag(parsed, 'type') as CardType | undefined,
            visual_source: getFlag(parsed, 'visual-source') as
              | VisualSource
              | undefined,
            video_mode: getFlag(parsed, 'video-mode') as VideoMode | undefined,
            clip_range: getFlag(parsed, 'clip-range'),
            status: getFlag(parsed, 'status') as CardStatus | undefined,
            tags: getListFlag(parsed, 'tags'),
            mood: getListFlag(parsed, 'mood'),
            candidate_concepts: getListFlag(parsed, 'concepts'),
            dominant_colors: getListFlag(parsed, 'colors'),
            user_note: getFlag(parsed, 'note', 'user-note'),
            plain_memory: getFlag(parsed, 'plain-memory'),
            source_prompt: sourcePrompt,
            vibe_recipe: vibeRecipe,
            timestamps,
            attach_file: getFlag(parsed, 'attach-file'),
          },
          {
            expectedRecipeHash: getFlag(parsed, 'expected-recipe-hash'),
            expectedRevision,
          }
        );

        if (asJson) {
          printJson(record);
        } else {
          process.stdout.write(formatCardRecordHuman(record) + '\n');
        }
        return 0;
      }

      case 'search': {
        const q =
          getFlag(parsed, 'q', 'query') ??
          (parsed.positionals.length > 0
            ? parsed.positionals.join(' ')
            : undefined);
        const limitRaw = getFlag(parsed, 'limit');
        const offsetRaw = getFlag(parsed, 'offset');
        const items = core.search({
          q,
          type: getFlag(parsed, 'type') as CardType | undefined,
          visual_source: getFlag(parsed, 'visual-source') as
            | Exclude<VisualSource, null>
            | undefined,
          video_mode: getFlag(parsed, 'video-mode') as
            | Exclude<VideoMode, null>
            | undefined,
          status: getFlag(parsed, 'status') as CardStatus | undefined,
          color: getFlag(parsed, 'color'),
          tag: getFlag(parsed, 'tag'),
          platform: getFlag(parsed, 'platform') as SourcePlatform | undefined,
          sort: getFlag(parsed, 'sort') as
            | 'relevance'
            | 'updated_desc'
            | 'created_desc'
            | 'created_asc'
            | 'title_asc'
            | undefined,
          limit: limitRaw ? Number.parseInt(limitRaw, 10) : undefined,
          offset: offsetRaw ? Number.parseInt(offsetRaw, 10) : undefined,
        });

        if (asJson) {
          printJson({ count: items.length, items });
        } else {
          process.stdout.write(formatCardListHuman(items) + '\n');
        }
        return 0;
      }

      case 'process': {
        const cardId = parsed.positionals[0];
        const steps = getListFlag(parsed, 'step') as MediaStepName[] | undefined;
        const result = await core.processMedia({
          cardId,
          steps,
          force: parsed.booleans.has('force'),
        });
        if (asJson) {
          printJson(result);
        } else {
          process.stdout.write(formatProcessMediaHuman(result) + '\n');
        }
        return 0;
      }

      case 'clip':
      case 'frames': {
        const cardId = parsed.positionals[0];
        const segmentId = getFlag(parsed, 'segment');
        if (parsed.booleans.has('segment') || (segmentId !== undefined &&
            (!segmentId || !cardId || parsed.flags.has('range') || parsed.flags.has('at')))) {
          throw new VisualBrewError('INVALID_ARGUMENT', 'Use --segment <segment-id> alone for the time selection.');
        }
        const range = segmentId ? core.resolveSegment(cardId, segmentId).segment.range : getFlag(parsed, 'range');
        const at = getFlag(parsed, 'at');
        const outPath = getFlag(parsed, 'out');
        const stripOptions = parsed.flags.has('fps') || parsed.flags.has('max-frames');
        if (parsed.command === 'clip') {
          if (!cardId || !range || at !== undefined || stripOptions) {
            throw new VisualBrewError('INVALID_ARGUMENT',
              'Usage: vbrew clip <id> --range "00:05-00:08" [--out path.mp4]');
          }
          const clip = await core.extractVideoClip(cardId, { range, outPath });
          if (asJson) printJson(clip);
          else process.stdout.write(`Clip saved: ${clip.outputPath} (${clip.range}, ${clip.hasAudio ? 'with audio' : 'no audio'})\n`);
          return 0;
        }
        if (!cardId || (!range && !at) || (at !== undefined && (range !== undefined || stripOptions))) {
          throw new VisualBrewError(
            'INVALID_ARGUMENT',
            'Usage: vbrew frames <id> --at "00:05.125" [--out path.png] OR --range "00:05-00:08" [--fps 4] [--max-frames 16] [--out path.jpg]'
          );
        }
        if (at !== undefined) {
          const frame = await core.extractVideoFrame(cardId, { at, outPath });
          if (asJson) printJson(frame);
          else process.stdout.write(`Frame saved: ${frame.outputPath} (${frame.width}x${frame.height} at ${frame.timestampSec}s)\n`);
          return 0;
        }
        const fpsRaw = getFlag(parsed, 'fps');
        const maxRaw = getFlag(parsed, 'max-frames');
        const fps = fpsRaw === undefined ? undefined : Number(fpsRaw);
        const maxFrames = maxRaw === undefined ? undefined : Number(maxRaw);
        if (!range || (fps !== undefined && (!Number.isFinite(fps) || fps <= 0)) ||
            (maxFrames !== undefined && (!Number.isInteger(maxFrames) || maxFrames <= 0))) {
          throw new VisualBrewError('INVALID_ARGUMENT', 'Expected a range, positive fps and integer frame limit.');
        }
        const res = await core.extractMotionFrames(cardId, {
          range,
          fps,
          maxFrames,
          outPath,
        });
        if (asJson) {
          printJson(res);
        } else {
          process.stdout.write(
            `Motion strip saved: ${res.outputPath} (${res.frameCount} frames across ${res.range} @ ~${res.fps}fps)\n`
          );
        }
        return 0;
      }

      case 'reindex': {
        const full = !parsed.booleans.has('incremental');
        const result = core.syncIndex({ full });
        if (asJson) {
          printJson(result);
        } else {
          process.stdout.write(formatSyncHuman(result) + '\n');
        }
        return 0;
      }

      case 'doctor': {
        let installResult = null;
        if (parsed.booleans.has('install')) {
          const requestedTools = getListFlag(parsed, 'tools') as
            | Array<'ffmpeg' | 'yt-dlp'>
            | undefined;
          installResult = await installPortableTools({
            tools: requestedTools,
            onProgress: asJson
              ? undefined
              : (msg) => process.stderr.write(`${msg}\n`),
          });
        }
        const report = await core.doctor();
        if (asJson) {
          printJson(
            installResult ? { install: installResult, doctor: report } : report
          );
        } else {
          if (installResult) {
            for (const item of installResult.installed) {
              process.stdout.write(`Installed ${item.name} -> ${item.path}\n`);
            }
            for (const item of installResult.skipped) {
              process.stdout.write(`Skipped ${item.name}: ${item.reason}\n`);
            }
            for (const item of installResult.errors) {
              process.stderr.write(`Error installing ${item.name}: ${item.error}\n`);
            }
            process.stdout.write('\n');
          }
          process.stdout.write(formatDoctorHuman(report) + '\n');
        }
        return 0;
      }

      default:
        throw new VisualBrewError(
          'UNKNOWN_COMMAND',
          `Unknown command "${parsed.command}". Run \`vbrew --help\` for usage.`
        );
    }
  } finally {
    core.close();
  }
}

async function main(): Promise<void> {
  const asJson = process.argv.includes('--json');
  try {
    const code = await runCli(process.argv.slice(2));
    process.exitCode = code;
  } catch (err) {
    if (err instanceof VisualBrewConflictError) {
      if (asJson) {
        printJson(err.toJSON());
      } else {
        process.stderr.write(`CONFLICT: ${err.message}\n`);
      }
      process.exitCode = 2;
      return;
    }
    if (err instanceof VisualBrewError) {
      if (asJson) {
        printJson(err.toJSON());
      } else {
        process.stderr.write(`ERROR [${err.code}]: ${err.message}\n`);
      }
      process.exitCode = 1;
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    if (asJson) {
      printJson({ error: true, code: 'INTERNAL_ERROR', message });
    } else {
      process.stderr.write(`ERROR: ${message}\n`);
    }
    process.exitCode = 1;
  }
}

// Only execute when invoked directly as a CLI script
function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const selfPath = fs.realpathSync(fileURLToPath(import.meta.url));
    const entryPath = fs.realpathSync(path.resolve(entry));
    return process.platform === 'win32'
      ? selfPath.toLowerCase() === entryPath.toLowerCase()
      : selfPath === entryPath;
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  void main();
}
