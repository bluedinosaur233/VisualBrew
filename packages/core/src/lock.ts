import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { VisualBrewLockError } from './types.js';
import { ensureDirSync } from './fs-utils.js';
import { getLibraryLocksDir } from './paths.js';

interface LockPayload {
  pid: number;
  token: string;
  hostname: string;
  createdAt: number;
}

export interface LockOptions {
  timeoutMs?: number;
  staleMs?: number;
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    // EPERM means the process exists, we just lack permission to signal it
    return code === 'EPERM';
  }
}

function readLockPayload(lockPath: string): LockPayload | null {
  try {
    const raw = fs.readFileSync(lockPath, 'utf8');
    return JSON.parse(raw) as LockPayload;
  } catch {
    return null;
  }
}

function isLockStale(lockPath: string, staleMs: number): boolean {
  try {
    const stat = fs.statSync(lockPath);
    const ageMs = Date.now() - stat.mtimeMs;
    if (ageMs > staleMs) {
      return true;
    }
    const payload = readLockPayload(lockPath);
    if (!payload) {
      // Half-written or empty lock file older than 2s is stale
      return ageMs > 2000;
    }
    if (Date.now() - payload.createdAt > staleMs) {
      return true;
    }
    if (payload.hostname === os.hostname() && !isProcessAlive(payload.pid)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeLockName(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]/g, '_');
}

export async function withCardLock<T>(
  libraryPath: string,
  cardId: string,
  fn: () => Promise<T> | T,
  options: LockOptions = {}
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const staleMs = options.staleMs ?? 30_000;
  const locksDir = getLibraryLocksDir(libraryPath);
  ensureDirSync(locksDir);

  const lockPath = path.join(locksDir, `${sanitizeLockName(cardId)}.lock`);
  const token = crypto.randomBytes(8).toString('hex');
  const payload: LockPayload = {
    pid: process.pid,
    token,
    hostname: os.hostname(),
    createdAt: Date.now(),
  };

  const deadline = Date.now() + timeoutMs;
  let acquired = false;

  while (Date.now() <= deadline) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeFileSync(fd, JSON.stringify(payload), 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      acquired = true;
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'EEXIST') {
        throw err;
      }

      if (isLockStale(lockPath, staleMs)) {
        try {
          fs.unlinkSync(lockPath);
          continue;
        } catch {
          // Another process may have already cleaned or replaced it
        }
      }

      const jitter = 20 + Math.floor(Math.random() * 50);
      await sleep(jitter);
    }
  }

  if (!acquired) {
    throw new VisualBrewLockError(
      cardId,
      `Timed out after ${timeoutMs}ms waiting for lock on card ${cardId}`
    );
  }

  try {
    return await fn();
  } finally {
    try {
      const current = readLockPayload(lockPath);
      if (!current || current.token === token) {
        fs.unlinkSync(lockPath);
      }
    } catch {
      // Lock file already removed
    }
  }
}

export function cleanStaleLocks(libraryPath: string, staleMs = 30_000): number {
  const locksDir = getLibraryLocksDir(libraryPath);
  if (!fs.existsSync(locksDir)) return 0;
  let cleaned = 0;
  for (const name of fs.readdirSync(locksDir)) {
    if (!name.endsWith('.lock')) continue;
    const full = path.join(locksDir, name);
    if (isLockStale(full, staleMs)) {
      try {
        fs.unlinkSync(full);
        cleaned++;
      } catch {
        // Ignore race
      }
    }
  }
  return cleaned;
}
