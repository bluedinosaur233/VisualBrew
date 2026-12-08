import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function ensureDirSync(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

export function renameWithRetrySync(
  src: string,
  dest: string,
  maxRetries = 8
): void {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      fs.renameSync(src, dest);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      lastError = err;
      if ((code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') && attempt < maxRetries) {
        const waitUntil = Date.now() + 25 * (attempt + 1);
        while (Date.now() < waitUntil) {
          // Brief synchronous backoff for transient Windows file handle release
        }
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

export function atomicWriteFileSync(
  targetPath: string,
  content: string | Buffer
): void {
  const dir = path.dirname(targetPath);
  ensureDirSync(dir);
  const rand = crypto.randomBytes(4).toString('hex');
  const tmpPath = `${targetPath}.${process.pid}.${rand}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content);
    renameWithRetrySync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failure
    }
    throw err;
  }
}

export function atomicCopyFileSync(srcPath: string, targetPath: string): void {
  const dir = path.dirname(targetPath);
  ensureDirSync(dir);
  const rand = crypto.randomBytes(4).toString('hex');
  const ext = path.extname(targetPath);
  const base = targetPath.slice(0, targetPath.length - ext.length);
  const tmpPath = `${base}.${process.pid}.${rand}.tmp${ext}`;
  try {
    fs.copyFileSync(srcPath, tmpPath);
    renameWithRetrySync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failure
    }
    throw err;
  }
}

export function makeTempSiblingPath(targetPath: string): string {
  const dir = path.dirname(targetPath);
  ensureDirSync(dir);
  const rand = crypto.randomBytes(4).toString('hex');
  const ext = path.extname(targetPath);
  const base = targetPath.slice(0, targetPath.length - ext.length);
  return `${base}.${process.pid}.${rand}.tmp${ext}`;
}

export function fileExistsNonEmpty(filePath: string | null | undefined): boolean {
  if (!filePath) return false;
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

export function formatIsoLocalNow(date = new Date()): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  const seconds = pad(date.getSeconds());
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absOffset = Math.abs(offsetMin);
  const offH = pad(Math.floor(absOffset / 60));
  const offM = pad(absOffset % 60);
  return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}${sign}${offH}:${offM}`;
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}
