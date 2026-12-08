import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { VideoMode, VisualBrewLibraryConfig } from '../types.js';
import {
  ensureDirSync,
  fileExistsNonEmpty,
  renameWithRetrySync,
} from '../fs-utils.js';
import { parseClipRange } from '../url-classifier.js';
import { resolveToolBinary } from './tools.js';

const execFileAsync = promisify(execFile);

export interface VideoDownloadOptions {
  url: string;
  mediaDir: string;
  videoMode: VideoMode;
  clipRange: string | null;
  quality?: VisualBrewLibraryConfig['video_quality'];
  cookiesBrowser?: VisualBrewLibraryConfig['yt_dlp_cookies_browser'];
  cookiesFile?: string | null;
}

export interface VideoDownloadResult {
  filePath: string;
  relativePath: string;
}

const BILIBILI_KEEP_PARAMS = new Set(['p', 't', 'bvid', 'aid', 'cid']);

export function sanitizeVideoUrlForYtDlp(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (host.includes('bilibili.com')) {
      const kept = new URLSearchParams();
      for (const [k, v] of parsed.searchParams.entries()) {
        if (BILIBILI_KEEP_PARAMS.has(k.toLowerCase())) {
          kept.set(k, v);
        }
      }
      parsed.search = kept.toString();
      return parsed.toString();
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

let cachedNodeRuntimePath: string | null | undefined;

export async function resolveNodeRuntimePath(): Promise<string | null> {
  if (cachedNodeRuntimePath !== undefined) return cachedNodeRuntimePath;
  // When running inside plain Node.js (CLI), process.execPath is node itself
  const base = path.basename(process.execPath).toLowerCase();
  if (base === 'node' || base === 'node.exe') {
    cachedNodeRuntimePath = process.execPath;
    return cachedNodeRuntimePath;
  }
  // Inside Electron, locate system node binary on PATH
  const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    const { stdout } = await execFileAsync(cmd, ['node'], { timeout: 5000 });
    const found = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0 && fs.existsSync(l));
    cachedNodeRuntimePath = found ?? null;
  } catch {
    cachedNodeRuntimePath = null;
  }
  return cachedNodeRuntimePath;
}

export function buildYtDlpArgs(params: {
  url: string;
  outputTemplate: string;
  videoMode: VideoMode;
  clipRange: string | null;
  quality: VisualBrewLibraryConfig['video_quality'];
  ffmpegDir: string | null;
  nodeRuntimePath?: string | null;
  cookiesBrowser?: VisualBrewLibraryConfig['yt_dlp_cookies_browser'];
  cookiesFile?: string | null;
}): string[] {
  let formatSpec = 'bv*+ba/b';
  if (params.quality === '1080p') {
    formatSpec = 'bv*[height<=1080]+ba/b[height<=1080]/b';
  } else if (params.quality === '720p') {
    formatSpec = 'bv*[height<=720]+ba/b[height<=720]/b';
  }

  const cleanUrl = sanitizeVideoUrlForYtDlp(params.url);

  const args = [
    '--no-playlist',
    '--no-part',
    '--http-chunk-size',
    '10M',
    '-f',
    formatSpec,
    '--merge-output-format',
    'mp4',
    '-o',
    params.outputTemplate,
  ];

  if (params.ffmpegDir) {
    args.push('--ffmpeg-location', params.ffmpegDir);
  }

  // Enable Node.js as yt-dlp JS runtime for YouTube EJS extraction
  if (params.nodeRuntimePath) {
    args.push('--js-runtimes', `node:${params.nodeRuntimePath}`);
  }

  if (params.cookiesFile && fs.existsSync(params.cookiesFile)) {
    args.push('--cookies', params.cookiesFile);
  } else if (params.cookiesBrowser && params.cookiesBrowser !== 'none') {
    args.push('--cookies-from-browser', params.cookiesBrowser);
  }

  if (params.videoMode === 'clip' && params.clipRange) {
    const parsed = parseClipRange(params.clipRange);
    args.push('--download-sections', `*${parsed.normalized}`);
    args.push('--force-keyframes-at-cuts');
  }

  args.push(cleanUrl);
  return args;
}

export async function downloadVideoWithYtDlp(
  options: VideoDownloadOptions
): Promise<VideoDownloadResult> {
  const ytDlp = await resolveToolBinary('yt-dlp');
  if (!ytDlp.available || !ytDlp.path) {
    throw new Error(
      'yt-dlp is not installed. Run `vbrew doctor --install` or install yt-dlp to download videos.'
    );
  }

  const [ffmpeg, nodeRuntimePath] = await Promise.all([
    resolveToolBinary('ffmpeg'),
    resolveNodeRuntimePath(),
  ]);
  const ffmpegDir = ffmpeg.available && ffmpeg.path ? path.dirname(ffmpeg.path) : null;

  ensureDirSync(options.mediaDir);
  const rand = crypto.randomBytes(4).toString('hex');
  const prefix = `original.${process.pid}.${rand}.tmp`;
  const outputTemplate = path.join(options.mediaDir, `${prefix}.%(ext)s`);

  const args = buildYtDlpArgs({
    url: options.url,
    outputTemplate,
    videoMode: options.videoMode,
    clipRange: options.clipRange,
    quality: options.quality ?? '1080p',
    ffmpegDir,
    nodeRuntimePath,
    cookiesBrowser: options.cookiesBrowser,
    cookiesFile: options.cookiesFile,
  });

  try {
    await execFileAsync(ytDlp.path, args, {
      timeout: 600_000,
      maxBuffer: 16 * 1024 * 1024,
    });

    const produced = fs
      .readdirSync(options.mediaDir)
      .filter((name) => name.startsWith(`${prefix}.`))
      .map((name) => path.join(options.mediaDir, name))
      .find((full) => fileExistsNonEmpty(full));

    if (!produced) {
      throw new Error('yt-dlp finished without creating an output media file');
    }

    const ext = path.extname(produced).toLowerCase() || '.mp4';
    const finalName = `original${ext}`;
    const finalPath = path.join(options.mediaDir, finalName);
    renameWithRetrySync(produced, finalPath);

    return {
      filePath: finalPath,
      relativePath: `media/${finalName}`,
    };
  } catch (err) {
    // Clean up any partial temp files
    try {
      for (const name of fs.readdirSync(options.mediaDir)) {
        if (name.startsWith(`${prefix}.`)) {
          fs.unlinkSync(path.join(options.mediaDir, name));
        }
      }
    } catch {
      // Ignore cleanup
    }
    const rawMsg =
      err && typeof err === 'object' && 'stderr' in err && typeof (err as { stderr?: unknown }).stderr === 'string'
        ? ((err as { stderr: string }).stderr.trim() || (err instanceof Error ? err.message : String(err)))
        : err instanceof Error
          ? err.message
          : String(err);

    if (/Could not copy .* cookie database/i.test(rawMsg) || /Failed to decrypt with DPAPI/i.test(rawMsg)) {
      throw new Error(
        `Windows 下 Chrome/Edge 运行时会锁住 Cookie 数据库，yt-dlp 无法直接读取。请在「设置 → 视频下载认证」将浏览器改为「不使用」，直接用上方的「内置登录 B 站 / YouTube」按钮登录后关闭窗口即可。\n原始错误: ${rawMsg}`
      );
    }
    if (/HTTP Error 412/i.test(rawMsg)) {
      throw new Error(
        `B站返回 HTTP 412（未检测到有效的 B 站登录态 SESSDATA）。请在「设置 → 视频下载认证」点击「内置登录 B 站」，扫码登录成功后再关闭窗口，然后重试。\n原始错误: ${rawMsg}`
      );
    }
    if (/Sign in to confirm/i.test(rawMsg) || /not a bot/i.test(rawMsg)) {
      throw new Error(
        `YouTube 要求登录态验证。由于 Google 禁止内嵌窗口直接登录，请在 Edge/Chrome 登录 YouTube 后用扩展（如 Get cookies.txt LOCALLY）导出 cookies.txt，再到「设置 → 视频下载认证」点击「导入并合并 cookies.txt」即可（不会覆盖已登录的 B 站 Cookie）。\n原始错误: ${rawMsg}`
      );
    }
    throw new Error(rawMsg);
  }
}
