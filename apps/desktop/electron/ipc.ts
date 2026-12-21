import { app, BrowserWindow, clipboard, dialog, ipcMain, session, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type AddCardInput,
  type DictionaryChange,
  type BreakdownReview,
  type EnrichCardPatch,
  type EnrichOptions,
  type ProcessMediaOptions,
  type SearchOptions,
  type SegmentChange,
  type UpdateCardPatch,
  type UpdateOptions,
  type VisualBrewCore,
  type VisualBrewLibraryConfig,
  DEFAULT_LIBRARY_CONFIG,
  VisualBrewConflictError,
  agentInstructions,
  atomicWriteFileSync,
  getLibraryMetaDir,
  installPortableTools,
  portableCliPath,
  portableCommand,
  readAgentSkill,
  sha256Hex,
  writeGlobalConfig,
} from '@visualbrew/core';
import type { ShortcutUpdateResult } from './shortcut.js';

export interface DesktopIpcContext {
  getPairingCode: () => string | undefined;
  getCore: () => VisualBrewCore;
  switchLibrary: (newPath: string) => Promise<void>;
  enqueueMediaProcessing: (options?: ProcessMediaOptions) => void;
  notifyLibraryChanged: (reason?: string) => void;
  openQuickCapture: () => void;
  closeQuickCapture: () => void;
  updateGlobalShortcut: (accelerator: string) => ShortcutUpdateResult;
  setShortcutRecording: (recording: boolean) => void;
  isWatcherActive: () => boolean;
}

const AGENTS_MD_SNIPPET = `## VisualBrew Visual Reference Library
When the user mentions VisualBrew, lightly organizing their visual inbox, recalling a saved video/web/image/prompt reference, or reusing a saved reference in new work, use the \`vbrew\` CLI (always with \`--json\`):
- Inbox: \`vbrew inbox --json\`
- Search: \`vbrew search --q "<keywords>" [--color <family>] --json\`
- Read card + original file paths: \`vbrew get <id> --json\`
- Read video lessons and corrections with \`vbrew breakdown <id> --json\`. Only start a new analysis on request, following Workflow B in the installed skill.
- Read web and image lessons with \`vbrew regions <id> --json\`. Check the original hash and personal edits before reusing a region.
- Check visual terms with \`vbrew terms --json\`. Respect \`concept_reviews\`, separate observations from judgments and optional suggestions, and treat comparison links as alternatives.
- High-density frames for a range: \`vbrew frames <id> --range "00:05-00:08" --fps 4 --json\`
- Light organize (patch-only with conflict guard, no recipe required): \`vbrew enrich <id> --title "..." --plain-memory "..." --tags "a,b" --concepts "x,y" --timestamps-file <file> --append-timestamps --elapsed-ms <ms> --expected-recipe-hash <hash> --json\`
- Capture: \`vbrew add "<url|file|prompt>" [--clip-range "00:12-00:25"] --json\`
Light organize only adds title, plain memory, tags, verifiable positions and a few candidate concepts; it never overwrites the original prompt, an existing recipe, timestamps or user notes. When reusing a reference, hand over the selected original or clip first. Full workflow instructions are installed in \`skills/visualbrew/SKILL.md\`.`;

function locateSkillSource(): string {
  if (app.isPackaged) return path.join(app.getAppPath(), 'skills/visualbrew/SKILL.md');
  const candidates = [
    path.resolve(process.cwd(), 'skills/visualbrew/SKILL.md'),
    path.resolve(process.cwd(), '../../skills/visualbrew/SKILL.md'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('Could not locate skills/visualbrew/SKILL.md');
}

type DirectAgentTarget = 'antigravity' | 'minimax' | 'agents' | 'codex' | 'claude';

const DIRECT_AGENT_TARGETS: readonly DirectAgentTarget[] = [
  'antigravity',
  'minimax',
  'agents',
  'codex',
  'claude',
];

function getAgentSkillDestination(target: DirectAgentTarget): string {
  const home = os.homedir();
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
  }
}

interface DesktopAgentSkillState {
  installed: boolean;
  up_to_date: boolean;
  status: 'up_to_date' | 'outdated' | 'not_installed';
  installed_hash: string | null;
  destination: string;
}

function inspectInstalledAgentSkills(): {
  source_hash: string;
  targets: Record<DirectAgentTarget, DesktopAgentSkillState>;
  outdated_count: number;
  installed_count: number;
} {
  let sourceHash = '';
  try {
    sourceHash = sha256Hex(readAgentSkill(locateSkillSource()))
      .slice(0, 12)
      .toUpperCase();
  } catch {
    sourceHash = '';
  }

  const targets = {} as Record<DirectAgentTarget, DesktopAgentSkillState>;
  let outdated_count = 0;
  let installed_count = 0;

  for (const target of DIRECT_AGENT_TARGETS) {
    const dest = getAgentSkillDestination(target);
    if (fs.existsSync(dest)) {
      installed_count++;
      const destHash = sha256Hex(fs.readFileSync(dest, 'utf8'))
        .slice(0, 12)
        .toUpperCase();
      const upToDate = Boolean(sourceHash && destHash === sourceHash);
      if (!upToDate) outdated_count++;
      targets[target] = {
        installed: true,
        up_to_date: upToDate,
        status: upToDate ? 'up_to_date' : 'outdated',
        installed_hash: destHash,
        destination: dest,
      };
    } else {
      targets[target] = {
        installed: false,
        up_to_date: false,
        status: 'not_installed',
        installed_hash: null,
        destination: dest,
      };
    }
  }

  return {
    source_hash: sourceHash,
    targets,
    outdated_count,
    installed_count,
  };
}

function installAgentSkill(
  target: DirectAgentTarget
): { target: string; destination: string } {
  const content = readAgentSkill(locateSkillSource());
  const destination = getAgentSkillDestination(target);
  atomicWriteFileSync(destination, content);
  return { target, destination };
}

function syncAllInstalledAgentSkills(): {
  updated: Array<{ target: DirectAgentTarget; destination: string }>;
  source_hash: string;
} {
  const content = readAgentSkill(locateSkillSource());
  const source_hash = sha256Hex(content).slice(0, 12).toUpperCase();
  const updated: Array<{ target: DirectAgentTarget; destination: string }> = [];
  for (const target of DIRECT_AGENT_TARGETS) {
    const dest = getAgentSkillDestination(target);
    if (fs.existsSync(dest)) {
      atomicWriteFileSync(dest, content);
      updated.push({ target, destination: dest });
    }
  }
  return { updated, source_hash };
}

function uninstallAgentSkill(
  target: DirectAgentTarget
): { target: string; removed: boolean; directory: string } {
  const destination = getAgentSkillDestination(target);
  const skillDir = path.dirname(destination);
  if (fs.existsSync(skillDir)) {
    fs.rmSync(skillDir, { recursive: true, force: true });
    return { target, removed: true, directory: skillDir };
  }
  return { target, removed: false, directory: skillDir };
}

function buildGenericAgentInstallPrompt(): string {
  const sourcePath = locateSkillSource();
  const skillContent = readAgentSkill(sourcePath).trim();
  return [
    '请帮我将 VisualBrew 的技能（SKILL.md）安装到你当前支持的技能目录中（例如你的 `.agents/skills/visualbrew/SKILL.md` 或对应全局 skills 目录）；如果你不支持独立 Skill 目录，请把核心用法写入当前项目的 `AGENTS.md`。',
    '',
    `本地源文件位置：\`${sourcePath}\``,
    '',
    '以下是完整的 `visualbrew/SKILL.md` 内容：',
    '',
    '```markdown',
    skillContent,
    '```',
  ].join('\n');
}

const AUTH_PARTITION = 'persist:visualbrew-auth';

function inspectCookiesFileSites(cookiesFile: string | null | undefined): {
  bilibili: boolean;
  youtube: boolean;
  x: boolean;
  total: number;
} {
  const status = { bilibili: false, youtube: false, x: false, total: 0 };
  if (!cookiesFile || !fs.existsSync(cookiesFile)) return status;
  try {
    const lines = fs.readFileSync(cookiesFile, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      if (!line || line.startsWith('#')) continue;
      const cols = line.split('\t');
      if (cols.length < 7) continue;
      status.total++;
      const domain = cols[0].toLowerCase();
      const name = cols[5];
      if (domain.includes('bilibili.com') && (name === 'SESSDATA' || name === 'DedeUserID')) {
        status.bilibili = true;
      }
      if (
        (domain.includes('youtube.com') || domain.includes('google.com')) &&
        (name === 'SID' || name === '__Secure-3PSID' || name === 'LOGIN_INFO')
      ) {
        status.youtube = true;
      }
      if ((domain.includes('x.com') || domain.includes('twitter.com')) && name === 'auth_token') {
        status.x = true;
      }
    }
  } catch {
    // Ignore parse errors
  }
  return status;
}

function parseNetscapeCookies(raw: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || (line.startsWith('#') && !line.startsWith('#HttpOnly_'))) continue;
    const cols = line.split('\t');
    if (cols.length < 7) continue;
    const domain = cols[0].replace(/^#HttpOnly_/, '');
    const key = `${domain.toLowerCase()}\t${cols[2]}\t${cols[5]}`;
    map.set(key, rawLine.trim());
  }
  return map;
}

function writeMergedNetscapeCookies(
  targetPath: string,
  incomingMaps: Array<Map<string, string>>
): number {
  const merged = new Map<string, string>();
  if (fs.existsSync(targetPath)) {
    try {
      for (const [k, v] of parseNetscapeCookies(fs.readFileSync(targetPath, 'utf8'))) {
        merged.set(k, v);
      }
    } catch {
      // Ignore malformed existing file
    }
  }
  for (const m of incomingMaps) {
    for (const [k, v] of m) {
      merged.set(k, v);
    }
  }
  const lines = [
    '# Netscape HTTP Cookie File',
    '# Managed by VisualBrew (merged local cookies)',
    '',
    ...merged.values(),
  ];
  atomicWriteFileSync(targetPath, lines.join('\n') + '\n');
  return merged.size;
}

async function exportAuthPartitionCookies(libraryPath: string): Promise<{
  cookie_count: number;
  cookies_file: string;
  logged_in: { bilibili: boolean; youtube: boolean; x: boolean; total: number };
}> {
  const ses = session.fromPartition(AUTH_PARTITION);
  const cookies = await ses.cookies.get({});
  const incoming = new Map<string, string>();

  for (const c of cookies) {
    if (!c.domain || !c.name) continue;
    const cleanName = c.name.replace(/[\r\n\t]/g, '');
    const cleanValue = (c.value ?? '').replace(/[\r\n\t]/g, '');
    const includeSubdomains = c.domain.startsWith('.') ? 'TRUE' : 'FALSE';
    const cookiePath = c.path || '/';
    const secure = c.secure ? 'TRUE' : 'FALSE';
    const expiry =
      typeof c.expirationDate === 'number' && Number.isFinite(c.expirationDate)
        ? Math.floor(c.expirationDate)
        : 0;
    const line = [
      c.domain,
      includeSubdomains,
      cookiePath,
      secure,
      String(expiry),
      cleanName,
      cleanValue,
    ].join('\t');
    incoming.set(`${c.domain.toLowerCase()}\t${cookiePath}\t${cleanName}`, line);
  }

  const cookiesFile = path.join(getLibraryMetaDir(libraryPath), 'cookies.txt');
  const cookieCount = writeMergedNetscapeCookies(cookiesFile, [incoming]);
  const logged_in = inspectCookiesFileSites(cookiesFile);
  return { cookie_count: cookieCount, cookies_file: cookiesFile, logged_in };
}

export function registerIpcHandlers(ctx: DesktopIpcContext): void {
  ipcMain.handle('cards:search', (_e, options?: SearchOptions) => {
    const core = ctx.getCore();
    const opts = options ?? {};
    if (opts.skipSync === undefined && ctx.isWatcherActive()) {
      return core.search({ ...opts, skipSync: true });
    }
    return core.search(opts);
  });

  ipcMain.handle('cards:get', (_e, cardId: string) => {
    const rec = ctx.getCore().get(cardId);
    let webTokensData: unknown = null;
    if (rec.paths.webTokens && fs.existsSync(rec.paths.webTokens)) {
      try {
        webTokensData = JSON.parse(fs.readFileSync(rec.paths.webTokens, 'utf8'));
      } catch {
        webTokensData = null;
      }
    }
    return { ...rec, web_tokens_data: webTokensData };
  });

  ipcMain.handle('dictionary:get', (_e, cardId?: string) => ctx.getCore().getDictionary(cardId));
  ipcMain.handle('dictionary:change', async (_e, change: DictionaryChange) => {
    await ctx.getCore().changeDictionary(change);
    ctx.notifyLibraryChanged('dictionary');
  });

  ipcMain.handle('regions:get', (_e, cardId: string) => ctx.getCore().getRegions(cardId));
  ipcMain.handle('regions:review', async (_e, cardId: string, id: string,
    expected: BreakdownReview | null, review: BreakdownReview) => {
    const updated = await ctx.getCore().changeRegions(cardId, { action: 'review', id, expected, review });
    ctx.notifyLibraryChanged('region-review');
    return updated;
  });
  ipcMain.handle('breakdown:get', (_e, cardId: string) => ctx.getCore().getBreakdown(cardId));
  ipcMain.handle('breakdown:review', async (_e, cardId: string, id: string,
    expected: BreakdownReview | null, review: BreakdownReview) => {
    const updated = await ctx.getCore().changeBreakdown(cardId, { action: 'review', id, expected, review });
    ctx.notifyLibraryChanged('breakdown-review');
    return updated;
  });

  ipcMain.handle('segments:change', async (_e, cardId: string, change: SegmentChange, duration?: number) => {
    const record = await ctx.getCore().changeSegment(cardId, change, duration);
    ctx.notifyLibraryChanged('segment-changed');
    return record;
  });
  ipcMain.handle('segments:resolve', (_e, cardId: string, segmentId: string) =>
    ctx.getCore().resolveSegment(cardId, segmentId));

  ipcMain.handle('cards:add', async (_e, input: AddCardInput) => {
    const record = await ctx.getCore().add({ ...input, processMediaNow: false });
    ctx.notifyLibraryChanged('card-added');
    // Immediately kick off async background processing for this card
    ctx.enqueueMediaProcessing({ cardId: record.card.frontmatter.id });
    return record;
  });

  ipcMain.handle(
    'cards:addFromBuffer',
    async (
      _e,
      payload: {
        bytes: Uint8Array;
        ext?: string;
        type?: 'image' | 'prompt';
        visual_source?: 'diffusion' | 'code_art' | 'design_ui' | 'photo_real' | null;
        title?: string;
        user_note?: string;
        source_prompt?: string;
        tags?: string[];
      }
    ) => {
      const ext = payload.ext?.startsWith('.') ? payload.ext : `.${payload.ext || 'png'}`;
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-paste-'));
      const tmpFile = path.join(tmpDir, `clipboard-${Date.now()}${ext}`);
      try {
        fs.writeFileSync(tmpFile, Buffer.from(payload.bytes));
        const record = await ctx.getCore().add({
          source_file: tmpFile,
          type: payload.type ?? 'image',
          visual_source: payload.visual_source ?? null,
          title: payload.title || `剪贴板参考图 ${new Date().toLocaleTimeString()}`,
          user_note: payload.user_note,
          source_prompt: payload.source_prompt,
          tags: payload.tags,
          processMediaNow: true,
        });
        ctx.notifyLibraryChanged('card-added');
        return record;
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  );

  ipcMain.handle(
    'cards:update',
    async (_e, cardId: string, patch: UpdateCardPatch, options?: UpdateOptions) => {
      try {
        const updated = await ctx.getCore().update(cardId, patch, options);
        ctx.notifyLibraryChanged('card-updated');
        if (patch.attach_file) {
          ctx.enqueueMediaProcessing({ cardId });
        }
        return updated;
      } catch (err) {
        if (err instanceof VisualBrewConflictError) {
          throw new Error(
            `VB_CONFLICT:${JSON.stringify({
              conflicting_fields: err.conflictingFields,
              actual_revision: err.actualRevision,
              actual_recipe_hash: err.actualRecipeHash,
              message: err.message,
            })}`
          );
        }
        throw err;
      }
    }
  );

  ipcMain.handle(
    'cards:enrich',
    async (_e, cardId: string, patch: EnrichCardPatch, options?: EnrichOptions) => {
      const enriched = await ctx.getCore().enrich(cardId, patch, options);
      ctx.notifyLibraryChanged('card-enriched');
      return enriched;
    }
  );

  ipcMain.handle('cards:remove', async (_e, cardId: string) => {
    const ok = await ctx.getCore().remove(cardId);
    ctx.notifyLibraryChanged('card-removed');
    return ok;
  });

  ipcMain.handle('cards:processMedia', async (_e, options?: ProcessMediaOptions) => {
    const res = await ctx.getCore().processMedia({
      ...options,
      includePendingDesktop: true,
    });
    ctx.notifyLibraryChanged('media-processed');
    return res;
  });

  ipcMain.handle('cards:reindex', (_e, full = true) => {
    const res = ctx.getCore().syncIndex({ full });
    ctx.notifyLibraryChanged('reindexed');
    return res;
  });

  ipcMain.handle('library:stats', (_e, options?: { skipSync?: boolean }) => {
    const skipSync =
      options?.skipSync !== undefined ? options.skipSync : ctx.isWatcherActive();
    return ctx.getCore().getStats({ skipSync });
  });

  ipcMain.handle('browser:copyPairingCode', () => {
    const code = ctx.getPairingCode();
    if (!code) return false;
    clipboard.writeText(code);
    return true;
  });

  ipcMain.handle('library:getInfo', () => {
    const core = ctx.getCore();
    const config = core.getConfig();
    return {
      library_path: core.libraryPath,
      portable_cli: portableCliPath(),
      browser_ready: Boolean(ctx.getPairingCode()),
      config,
      auth_status: inspectCookiesFileSites(config.yt_dlp_cookies_file),
      agent_skills_installed: inspectInstalledAgentSkills(),
    };
  });

  ipcMain.handle(
    'library:updateConfig',
    (_e, patch: Partial<VisualBrewLibraryConfig>) => {
      // shortcut 必须走注册/回滚链路，避免配置值与实际生效的全局快捷键不一致
      const { shortcut, ...rest } = patch ?? {};
      if (shortcut !== undefined) {
        const res = ctx.updateGlobalShortcut(shortcut);
        if (!res.ok) {
          throw new Error(res.error ?? '全局快捷键注册失败');
        }
      }
      if (Object.keys(rest).length === 0) {
        return ctx.getCore().getConfig();
      }
      return ctx.getCore().updateConfig(rest);
    }
  );

  ipcMain.handle('shortcut:update', (_e, accelerator: string) => {
    return ctx.updateGlobalShortcut(accelerator);
  });

  ipcMain.handle('shortcut:setRecording', (_e, recording: boolean) => {
    ctx.setShortcutRecording(Boolean(recording));
    return true;
  });

  ipcMain.handle('shortcut:getDefault', () => DEFAULT_LIBRARY_CONFIG.shortcut);

  ipcMain.handle('library:chooseDirectory', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory'],
      title: '选择 VisualBrew 素材库文件夹',
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    const nextPath = result.filePaths[0];
    writeGlobalConfig({ activeLibraryPath: nextPath });
    await ctx.switchLibrary(nextPath);
    return nextPath;
  });

  ipcMain.handle(
    'dialog:chooseFile',
    async (_e, kind: 'image' | 'media' | 'cookies' = 'media') => {
      const filters =
        kind === 'image'
          ? [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'] }]
          : kind === 'cookies'
            ? [{ name: 'Netscape Cookies File', extensions: ['txt'] }]
            : [
                {
                  name: 'Visual Media',
                  extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'mov', 'webm', 'mkv'],
                },
              ];
      const result = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters,
      });
      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }
      return result.filePaths[0];
    }
  );

  ipcMain.handle('doctor:check', async () => {
    return ctx.getCore().doctor();
  });

  ipcMain.handle('doctor:installTools', async () => {
    const install = await installPortableTools();
    const doctor = await ctx.getCore().doctor();
    return { install, doctor };
  });

  ipcMain.handle(
    'agent:setupSkill',
    (_e, target: DirectAgentTarget) => {
      return installAgentSkill(target);
    }
  );

  ipcMain.handle('agent:syncAllSkills', () => {
    return syncAllInstalledAgentSkills();
  });

  ipcMain.handle(
    'agent:uninstallSkill',
    (_e, target: DirectAgentTarget) => {
      return uninstallAgentSkill(target);
    }
  );

  ipcMain.handle('agent:getGenericInstallPrompt', () => {
    return buildGenericAgentInstallPrompt();
  });

  ipcMain.handle('agent:getAgentsSnippet', () => {
    return agentInstructions(AGENTS_MD_SNIPPET);
  });

  ipcMain.handle('shell:openExternal', (_e, url: string) => {
    return shell.openExternal(url);
  });

  ipcMain.handle('shell:revealPath', (_e, targetPath: string) => {
    if (fs.existsSync(targetPath)) {
      if (fs.statSync(targetPath).isDirectory()) {
        return shell.openPath(targetPath);
      }
      shell.showItemInFolder(targetPath);
    }
    return true;
  });

  ipcMain.handle('clipboard:writeText', (_e, text: string, agentPrompt?: boolean) => {
    const command = agentPrompt && portableCommand();
    clipboard.writeText(command
      ? '请在 PowerShell 中执行以下命令。\n' + text.replace(/\bvbrew(?= (?:get|inbox|terms|enrich|clip|frames|breakdown|regions)\b)/g, () => command)
      : text);
    return true;
  });

  ipcMain.handle('window:openQuickCapture', () => {
    ctx.openQuickCapture();
    return true;
  });

  ipcMain.handle('window:closeQuickCapture', () => {
    ctx.closeQuickCapture();
    return true;
  });

  ipcMain.handle(
    'auth:openLoginWindow',
    async (_e, site: 'bilibili' | 'x') => {
      const targetUrl =
        site === 'bilibili'
          ? 'https://passport.bilibili.com/login'
          : 'https://x.com/i/flow/login';

      const siteLabel = site === 'bilibili' ? 'B站' : 'X';

      const loginWin = new BrowserWindow({
        width: 1120,
        height: 780,
        title: `VisualBrew — 登录 ${siteLabel}（登录成功后再关闭此窗口即可自动同步 Cookies）`,
        backgroundColor: '#09090D',
        autoHideMenuBar: true,
        webPreferences: {
          partition: AUTH_PARTITION,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      });

      await loginWin.loadURL(targetUrl).catch(() => {
        // Keep window open even if initial redirect aborts
      });

      await new Promise<void>((resolve) => {
        loginWin.once('closed', () => resolve());
      });

      const exported = await exportAuthPartitionCookies(ctx.getCore().libraryPath);
      if (exported.cookie_count > 0) {
        ctx.getCore().updateConfig({
          yt_dlp_cookies_file: exported.cookies_file,
          yt_dlp_cookies_browser: 'none',
        });
      }
      return exported;
    }
  );

  ipcMain.handle('auth:mergeCookiesFile', async (_e, sourcePath: string) => {
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      throw new Error('找不到所选的 cookies.txt 文件');
    }
    const raw = fs.readFileSync(sourcePath, 'utf8');
    const incoming = parseNetscapeCookies(raw);
    if (incoming.size === 0) {
      throw new Error('所选文件中未解析到有效的 Netscape 格式 Cookie 记录');
    }
    const cookiesFile = path.join(
      getLibraryMetaDir(ctx.getCore().libraryPath),
      'cookies.txt'
    );
    const cookieCount = writeMergedNetscapeCookies(cookiesFile, [incoming]);
    ctx.getCore().updateConfig({
      yt_dlp_cookies_file: cookiesFile,
      yt_dlp_cookies_browser: 'none',
    });
    const logged_in = inspectCookiesFileSites(cookiesFile);
    return {
      imported_count: incoming.size,
      cookie_count: cookieCount,
      cookies_file: cookiesFile,
      logged_in,
    };
  });

  ipcMain.handle('auth:clearSessionCookies', async () => {
    const ses = session.fromPartition(AUTH_PARTITION);
    await ses.clearStorageData({ storages: ['cookies'] });
    const cookiesFile = path.join(
      getLibraryMetaDir(ctx.getCore().libraryPath),
      'cookies.txt'
    );
    if (fs.existsSync(cookiesFile)) {
      fs.unlinkSync(cookiesFile);
    }
    ctx.getCore().updateConfig({ yt_dlp_cookies_file: null });
    return true;
  });
}
