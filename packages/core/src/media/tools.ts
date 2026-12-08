import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { DoctorReport, ToolCheckStatus } from '../types.js';
import {
  atomicWriteFileSync,
  ensureDirSync,
  fileExistsNonEmpty,
  renameWithRetrySync,
} from '../fs-utils.js';
import {
  getItemsRootDir,
  getLibraryIndexDbPath,
  getPortableBinDir,
} from '../paths.js';
import { hasRunnableSteps, readMediaJob } from '../media-job.js';

const execFileAsync = promisify(execFile);

export type ExternalToolName = 'ffmpeg' | 'ffprobe' | 'yt-dlp';

function exeName(name: ExternalToolName): string {
  return process.platform === 'win32' ? `${name}.exe` : name;
}

function envOverrideFor(name: ExternalToolName): string | undefined {
  if (name === 'ffmpeg') return process.env.VISUALBREW_FFMPEG_PATH;
  if (name === 'ffprobe') return process.env.VISUALBREW_FFPROBE_PATH;
  return process.env.VISUALBREW_YTDLP_PATH;
}

async function findInSystemPath(name: ExternalToolName): Promise<string | null> {
  const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    const { stdout } = await execFileAsync(cmd, [name], { timeout: 5000 });
    const firstLine = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0 && fs.existsSync(l));
    return firstLine ?? null;
  } catch {
    return null;
  }
}

async function readToolVersion(
  name: ExternalToolName,
  binPath: string
): Promise<string | null> {
  const flag = name === 'yt-dlp' ? '--version' : '-version';
  try {
    const { stdout, stderr } = await execFileAsync(binPath, [flag], {
      timeout: 5000,
    });
    const out = (stdout || stderr || '').trim();
    const firstLine = out.split(/\r?\n/)[0]?.trim() ?? '';
    return firstLine || null;
  } catch {
    return null;
  }
}

export async function resolveToolBinary(
  name: ExternalToolName
): Promise<ToolCheckStatus> {
  const override = envOverrideFor(name);
  if (override && fs.existsSync(override)) {
    return {
      name,
      available: true,
      path: path.resolve(override),
      source: 'system',
      version: await readToolVersion(name, override),
    };
  }

  const portablePath = path.join(getPortableBinDir(), exeName(name));
  if (fileExistsNonEmpty(portablePath)) {
    return {
      name,
      available: true,
      path: portablePath,
      source: 'portable',
      version: await readToolVersion(name, portablePath),
    };
  }

  const sysPath = await findInSystemPath(name);
  if (sysPath) {
    return {
      name,
      available: true,
      path: sysPath,
      source: 'system',
      version: await readToolVersion(name, sysPath),
    };
  }

  return {
    name,
    available: false,
    path: null,
    source: 'missing',
    version: null,
  };
}

export async function runDoctor(params: {
  libraryPath: string;
  sqliteCardCount: number;
  diskCardCount: number;
}): Promise<DoctorReport> {
  const [ffmpeg, ffprobe, ytDlp] = await Promise.all([
    resolveToolBinary('ffmpeg'),
    resolveToolBinary('ffprobe'),
    resolveToolBinary('yt-dlp'),
  ]);

  let pendingMediaCards = 0;
  let pendingDesktopCards = 0;
  const itemsRoot = getItemsRootDir(params.libraryPath);
  if (fs.existsSync(itemsRoot)) {
    for (const entry of fs.readdirSync(itemsRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const job = readMediaJob(params.libraryPath, entry.name);
      if (!job) continue;
      if (hasRunnableSteps(job, false)) {
        pendingMediaCards++;
      }
      if (job.steps.web_capture?.status === 'pending_desktop') {
        pendingDesktopCards++;
      }
    }
  }

  const libraryExists = fs.existsSync(params.libraryPath);
  const sqliteExists = fs.existsSync(getLibraryIndexDbPath(params.libraryPath));

  return {
    library_path: params.libraryPath,
    library_exists: libraryExists,
    sqlite_exists: sqliteExists,
    sqlite_card_count: params.sqliteCardCount,
    disk_card_count: params.diskCardCount,
    portable_bin_dir: getPortableBinDir(),
    tools: {
      ffmpeg,
      ffprobe,
      ytDlp,
    },
    pending_media_cards: pendingMediaCards,
    pending_desktop_cards: pendingDesktopCards,
    healthy:
      libraryExists &&
      ffmpeg.available &&
      ffprobe.available &&
      ytDlp.available,
  };
}

export interface InstallPortableToolsOptions {
  tools?: Array<'ffmpeg' | 'yt-dlp'>;
  onProgress?: (message: string) => void;
}

export interface InstallPortableToolsResult {
  bin_dir: string;
  installed: Array<{ name: string; path: string }>;
  skipped: Array<{ name: string; reason: string }>;
  errors: Array<{ name: string; error: string }>;
}

async function downloadToFile(url: string, destPath: string): Promise<void> {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText} fetching ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  atomicWriteFileSync(destPath, buf);
}

function findFileRecursive(dir: string, targetFileName: string): string | null {
  const lowerTarget = targetFileName.toLowerCase();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, targetFileName);
      if (found) return found;
    } else if (entry.name.toLowerCase() === lowerTarget) {
      return full;
    }
  }
  return null;
}

async function installYtDlp(
  binDir: string,
  onProgress?: (message: string) => void
): Promise<string> {
  let downloadUrl: string;
  if (process.platform === 'win32') {
    downloadUrl =
      'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';
  } else if (process.platform === 'darwin') {
    downloadUrl =
      'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos';
  } else {
    downloadUrl =
      'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';
  }

  const destPath = path.join(binDir, exeName('yt-dlp'));
  onProgress?.(`Downloading yt-dlp from ${downloadUrl}...`);
  await downloadToFile(downloadUrl, destPath);
  if (process.platform !== 'win32') {
    fs.chmodSync(destPath, 0o755);
  }
  return destPath;
}

async function installFfmpegWindows(
  binDir: string,
  onProgress?: (message: string) => void
): Promise<Array<{ name: string; path: string }>> {
  const urls = [
    'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip',
    'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip',
  ];

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-ffmpeg-'));
  const zipPath = path.join(tmpDir, 'ffmpeg.zip');
  const extractDir = path.join(tmpDir, 'extracted');

  try {
    let lastErr: unknown;
    let downloaded = false;
    for (const url of urls) {
      try {
        onProgress?.(`Downloading portable ffmpeg archive from ${url}...`);
        await downloadToFile(url, zipPath);
        downloaded = true;
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!downloaded) {
      throw lastErr instanceof Error
        ? lastErr
        : new Error('Failed to download portable ffmpeg archive');
    }

    onProgress?.('Extracting ffmpeg.exe and ffprobe.exe...');
    ensureDirSync(extractDir);
    await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`,
      ],
      { timeout: 120_000 }
    );

    const installed: Array<{ name: string; path: string }> = [];
    for (const bin of ['ffmpeg.exe', 'ffprobe.exe'] as const) {
      const found = findFileRecursive(extractDir, bin);
      if (!found) {
        throw new Error(`Could not locate ${bin} inside downloaded archive`);
      }
      const target = path.join(binDir, bin);
      const tmpTarget = `${target}.${process.pid}.tmp`;
      fs.copyFileSync(found, tmpTarget);
      renameWithRetrySync(tmpTarget, target);
      installed.push({ name: bin.replace(/\.exe$/, ''), path: target });
    }
    return installed;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function installPortableTools(
  options: InstallPortableToolsOptions = {}
): Promise<InstallPortableToolsResult> {
  const requested = options.tools ?? ['ffmpeg', 'yt-dlp'];
  const binDir = getPortableBinDir();
  ensureDirSync(binDir);

  const result: InstallPortableToolsResult = {
    bin_dir: binDir,
    installed: [],
    skipped: [],
    errors: [],
  };

  if (requested.includes('yt-dlp')) {
    const current = await resolveToolBinary('yt-dlp');
    if (current.available && current.path) {
      result.skipped.push({
        name: 'yt-dlp',
        reason: `Already available (${current.source}: ${current.path})`,
      });
    } else {
      try {
        const dest = await installYtDlp(binDir, options.onProgress);
        result.installed.push({ name: 'yt-dlp', path: dest });
      } catch (err) {
        result.errors.push({
          name: 'yt-dlp',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  if (requested.includes('ffmpeg')) {
    const curFfmpeg = await resolveToolBinary('ffmpeg');
    const curFfprobe = await resolveToolBinary('ffprobe');
    if (curFfmpeg.available && curFfprobe.available) {
      result.skipped.push({
        name: 'ffmpeg',
        reason: `Already available (${curFfmpeg.source}: ${curFfmpeg.path})`,
      });
    } else if (process.platform === 'win32') {
      try {
        const installed = await installFfmpegWindows(binDir, options.onProgress);
        result.installed.push(...installed);
      } catch (err) {
        result.errors.push({
          name: 'ffmpeg',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } else {
      result.errors.push({
        name: 'ffmpeg',
        error:
          process.platform === 'darwin'
            ? 'Install ffmpeg on macOS via `brew install ffmpeg`.'
            : 'Install ffmpeg via your package manager (e.g. `sudo apt install ffmpeg`).',
      });
    }
  }

  return result;
}
