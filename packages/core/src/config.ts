import fs from 'node:fs';
import path from 'node:path';
import type { GlobalVisualBrewConfig, VisualBrewLibraryConfig } from './types.js';
import {
  ensureLibraryStructure,
  getDefaultLibraryPath,
  getGlobalConfigPath,
  getLibraryConfigPath,
} from './paths.js';
import { atomicWriteFileSync } from './fs-utils.js';

export const DEFAULT_LIBRARY_CONFIG: VisualBrewLibraryConfig = {
  version: 1,
  shortcut: 'CommandOrControl+Shift+V',
  video_quality: '1080p',
  http_bridge_port: 39391,
  theme: 'light',
  yt_dlp_cookies_browser: 'none',
  yt_dlp_cookies_file: null,
};

function parseJsonStripBom<T>(raw: string): T {
  return JSON.parse(raw.replace(/^\uFEFF/, '')) as T;
}

export function readGlobalConfig(): GlobalVisualBrewConfig {
  const configPath = getGlobalConfigPath();
  if (fs.existsSync(configPath)) {
    try {
      const parsed = parseJsonStripBom<Partial<GlobalVisualBrewConfig>>(
        fs.readFileSync(configPath, 'utf8')
      );
      if (parsed.activeLibraryPath && typeof parsed.activeLibraryPath === 'string') {
        return { activeLibraryPath: path.resolve(parsed.activeLibraryPath) };
      }
    } catch {
      // Fall back to default
    }
  }
  return { activeLibraryPath: getDefaultLibraryPath() };
}

export function writeGlobalConfig(config: GlobalVisualBrewConfig): GlobalVisualBrewConfig {
  const normalized: GlobalVisualBrewConfig = {
    activeLibraryPath: path.resolve(config.activeLibraryPath),
  };
  atomicWriteFileSync(getGlobalConfigPath(), JSON.stringify(normalized, null, 2) + '\n');
  return normalized;
}

export function resolveLibraryPath(explicitPath?: string): string {
  if (explicitPath && explicitPath.trim().length > 0) {
    return path.resolve(explicitPath.trim());
  }
  if (process.env.VISUALBREW_LIBRARY && process.env.VISUALBREW_LIBRARY.trim().length > 0) {
    return path.resolve(process.env.VISUALBREW_LIBRARY.trim());
  }
  return readGlobalConfig().activeLibraryPath;
}

export function readLibraryConfig(libraryPath: string): VisualBrewLibraryConfig {
  const configPath = getLibraryConfigPath(libraryPath);
  if (fs.existsSync(configPath)) {
    try {
      const parsed = parseJsonStripBom<Partial<VisualBrewLibraryConfig>>(
        fs.readFileSync(configPath, 'utf8')
      );
      return {
        ...DEFAULT_LIBRARY_CONFIG,
        ...parsed,
        version: 1,
      };
    } catch {
      // Ignore malformed config and fall back to defaults
    }
  }
  return { ...DEFAULT_LIBRARY_CONFIG };
}

export function writeLibraryConfig(
  libraryPath: string,
  patch: Partial<VisualBrewLibraryConfig>
): VisualBrewLibraryConfig {
  ensureLibraryStructure(libraryPath);
  const merged: VisualBrewLibraryConfig = {
    ...readLibraryConfig(libraryPath),
    ...patch,
    version: 1,
  };
  atomicWriteFileSync(
    getLibraryConfigPath(libraryPath),
    JSON.stringify(merged, null, 2) + '\n'
  );
  return merged;
}
