import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentInstructions, atomicWriteFileSync, readAgentSkill, sha256Hex } from '@visualbrew/core';

export type ManagedAgentTarget =
  | 'antigravity'
  | 'minimax'
  | 'agents'
  | 'codex'
  | 'claude';

export type AgentTarget =
  | ManagedAgentTarget
  | 'generic'
  | 'all'
  | 'sync'
  | 'status';

export const MANAGED_AGENT_TARGETS: readonly ManagedAgentTarget[] = [
  'antigravity',
  'minimax',
  'agents',
  'codex',
  'claude',
] as const;

export interface AgentSkillStatusEntry {
  target: ManagedAgentTarget;
  destination: string;
  installed: boolean;
  up_to_date: boolean;
  status: 'up_to_date' | 'outdated' | 'not_installed';
  installed_hash: string | null;
}

export interface AgentSkillStatusReport {
  source_skill_path: string;
  source_hash: string;
  entries: AgentSkillStatusEntry[];
  outdated_count: number;
  installed_count: number;
}

export interface SetupAgentInstallEntry {
  target: ManagedAgentTarget | 'generic';
  destination: string;
  installed: boolean;
  dry_run: boolean;
  hash?: string;
}

export interface SetupAgentResult {
  source_skill_path: string;
  source_hash: string;
  entries: SetupAgentInstallEntry[];
  agents_md_snippet: string;
}

export const AGENTS_MD_SNIPPET = agentInstructions(`## VisualBrew Visual Reference Library
When the user mentions VisualBrew, lightly organizing their visual inbox, recalling a saved video/web/image/prompt reference, or reusing a saved reference in new work, use the \`vbrew\` CLI (always with \`--json\`):
- Inbox: \`vbrew inbox --json\`
- Search: \`vbrew search --q "<keywords>" [--color <family>] --json\`
- Read card + original file paths: \`vbrew get <id> --json\`
- Read video lessons and corrections with \`vbrew breakdown <id> --json\`. Only start a new analysis on request, following Workflow B in the installed skill.
- Read web and image lessons with \`vbrew regions <id> --json\`. Check the original hash and personal edits before reusing a region.
- Check visual terms with \`vbrew terms --json\`. Respect \`concept_reviews\`, separate observations from judgments and optional suggestions, and treat comparison links as alternatives.
- High-density frames for a range: \`vbrew frames <id> --range "00:05-00:08" --fps 4 --json\`
- Original-size frame: \`vbrew frames <id> --at "00:05.125" --json\`
- MP4 with available audio: \`vbrew clip <id> --range "00:05-00:08" --json\`. Use card-local times for all exports.
- Light organize (patch-only with conflict guard, no recipe required): \`vbrew enrich <id> --title "..." --plain-memory "..." --tags "a,b" --concepts "x,y" --timestamps-file <file> --append-timestamps --elapsed-ms <ms> --expected-recipe-hash <hash> --json\`
- Capture: \`vbrew add "<url|file|prompt>" [--clip-range "00:12-00:25"] --json\`
Light organize only adds title, plain memory, tags, verifiable positions and a few candidate concepts; it never overwrites the original prompt, an existing recipe, timestamps or user notes. When reusing a reference, hand over the selected original or clip first. Full workflow instructions are installed in \`skills/visualbrew/SKILL.md\`.`);

export function locateCanonicalSkillPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '../../../skills/visualbrew/SKILL.md'),
    path.resolve(here, '../../../../skills/visualbrew/SKILL.md'),
    path.resolve(process.cwd(), 'skills/visualbrew/SKILL.md'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    `Could not locate canonical skills/visualbrew/SKILL.md (searched: ${candidates.join(', ')})`
  );
}

export function resolveAgentDestination(
  target: ManagedAgentTarget | 'generic',
  options: { homeDir?: string; cwd?: string } = {}
): string {
  const home = options.homeDir ? path.resolve(options.homeDir) : os.homedir();
  const cwd = options.cwd ? path.resolve(options.cwd) : process.cwd();

  switch (target) {
    case 'antigravity':
      return path.join(home, '.gemini', 'antigravity', 'skills', 'visualbrew', 'SKILL.md');
    case 'minimax':
      return path.join(home, '.minimax', 'skills', 'visualbrew', 'SKILL.md');
    case 'agents':
      return path.join(home, '.agents', 'skills', 'visualbrew', 'SKILL.md');
    case 'codex':
      return path.join(home, '.codex', 'skills', 'visualbrew', 'SKILL.md');
    case 'claude':
      return path.join(home, '.claude', 'skills', 'visualbrew', 'SKILL.md');
    case 'generic':
      return path.join(cwd, '.agents', 'skills', 'visualbrew', 'SKILL.md');
  }
}

export function inspectAgentSkillsStatus(
  options: { homeDir?: string } = {}
): AgentSkillStatusReport {
  const sourcePath = locateCanonicalSkillPath();
  const sourceContent = readAgentSkill(sourcePath);
  const sourceHash = sha256Hex(sourceContent).slice(0, 12).toUpperCase();

  const entries: AgentSkillStatusEntry[] = [];
  let outdatedCount = 0;
  let installedCount = 0;

  for (const target of MANAGED_AGENT_TARGETS) {
    const dest = resolveAgentDestination(target, { homeDir: options.homeDir });
    if (fs.existsSync(dest)) {
      installedCount++;
      const destHash = sha256Hex(fs.readFileSync(dest, 'utf8'))
        .slice(0, 12)
        .toUpperCase();
      const upToDate = destHash === sourceHash;
      if (!upToDate) outdatedCount++;
      entries.push({
        target,
        destination: dest,
        installed: true,
        up_to_date: upToDate,
        status: upToDate ? 'up_to_date' : 'outdated',
        installed_hash: destHash,
      });
    } else {
      entries.push({
        target,
        destination: dest,
        installed: false,
        up_to_date: false,
        status: 'not_installed',
        installed_hash: null,
      });
    }
  }

  return {
    source_skill_path: sourcePath,
    source_hash: sourceHash,
    entries,
    outdated_count: outdatedCount,
    installed_count: installedCount,
  };
}

export function syncInstalledAgentSkills(
  options: { dryRun?: boolean; homeDir?: string } = {}
): SetupAgentResult {
  const sourcePath = locateCanonicalSkillPath();
  const content = readAgentSkill(sourcePath);
  const sourceHash = sha256Hex(content).slice(0, 12).toUpperCase();
  const status = inspectAgentSkillsStatus({ homeDir: options.homeDir });

  const entries: SetupAgentInstallEntry[] = [];
  for (const item of status.entries) {
    if (!item.installed) continue;
    if (!options.dryRun) {
      atomicWriteFileSync(item.destination, content);
    }
    entries.push({
      target: item.target,
      destination: item.destination,
      installed: !options.dryRun,
      dry_run: Boolean(options.dryRun),
      hash: sourceHash,
    });
  }

  return {
    source_skill_path: sourcePath,
    source_hash: sourceHash,
    entries,
    agents_md_snippet: AGENTS_MD_SNIPPET,
  };
}

export function setupAgentSkill(
  target: Exclude<AgentTarget, 'sync' | 'status'>,
  options: { dryRun?: boolean; homeDir?: string; cwd?: string } = {}
): SetupAgentResult {
  const sourcePath = locateCanonicalSkillPath();
  const content = readAgentSkill(sourcePath);
  const sourceHash = sha256Hex(content).slice(0, 12).toUpperCase();

  const targets: Array<ManagedAgentTarget | 'generic'> =
    target === 'all'
      ? ['antigravity', 'codex', 'claude', 'generic']
      : [target];

  const entries: SetupAgentInstallEntry[] = [];
  for (const t of targets) {
    const dest = resolveAgentDestination(t, {
      homeDir: options.homeDir,
      cwd: options.cwd,
    });
    if (!options.dryRun) {
      atomicWriteFileSync(dest, content);
    }
    entries.push({
      target: t,
      destination: dest,
      installed: !options.dryRun,
      dry_run: Boolean(options.dryRun),
      hash: sourceHash,
    });
  }

  return {
    source_skill_path: sourcePath,
    source_hash: sourceHash,
    entries,
    agents_md_snippet: AGENTS_MD_SNIPPET,
  };
}

export function uninstallAgentSkill(
  target: ManagedAgentTarget,
  options: { homeDir?: string } = {}
): { target: ManagedAgentTarget; removed: boolean; directory: string } {
  const dest = resolveAgentDestination(target, { homeDir: options.homeDir });
  const dir = path.dirname(dest);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
    return { target, removed: true, directory: dir };
  }
  return { target, removed: false, directory: dir };
}
