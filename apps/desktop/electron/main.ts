import {
  BrowserWindow,
  Menu,
  Tray,
  app,
  globalShortcut,
  nativeImage,
  protocol,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_LIBRARY_CONFIG,
  type ProcessMediaOptions,
  type VisualBrewCore,
  createVisualBrewCore,
  getItemsRootDir,
} from '@visualbrew/core';
import { registerIpcHandlers } from './ipc.js';
import { startBrowserBridge } from './browser-bridge.js';
import { createShortcutManager } from './shortcut.js';
import { ElectronWebCaptureProvider } from './web-capture.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PRELOAD_PATH = path.join(__dirname, 'preload.cjs');
const RENDERER_INDEX = path.resolve(__dirname, '../dist/index.html');
const APP_ICON_PATH = path.resolve(__dirname, '../assets/icon.png');
const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL;
const IS_HEADLESS_SMOKE = process.env.VISUALBREW_DESKTOP_SMOKE === '1';

// Must register privileged scheme before app.whenReady()
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'vbrew-media',
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let quickCaptureWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let itemsWatcher: fs.FSWatcher | null = null;
let watchDebounceTimer: NodeJS.Timeout | null = null;

const webCaptureProvider = new ElectronWebCaptureProvider();
let core: VisualBrewCore = createVisualBrewCore({
  webCaptureProvider,
});

// Simple serialized background media queue so concurrent captures don't fight
let mediaQueuePromise: Promise<void> = Promise.resolve();

function broadcastLibraryChanged(reason = 'updated'): void {
  const payload = { reason };
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('library:changed', payload);
  }
}

function enqueueMediaProcessing(options?: ProcessMediaOptions): void {
  mediaQueuePromise = mediaQueuePromise
    .then(async () => {
      const result = await core.processMedia({
        ...options,
        includePendingDesktop: true,
      });
      if (result.processed.length > 0) {
        broadcastLibraryChanged('media-completed');
      }
    })
    .catch((err) => {
      console.error('[VisualBrew] Background media pipeline error:', err);
      broadcastLibraryChanged('media-error');
    });
}

function startItemsWatcher(): void {
  stopItemsWatcher();
  const itemsDir = getItemsRootDir(core.libraryPath);
  if (!fs.existsSync(itemsDir)) {
    fs.mkdirSync(itemsDir, { recursive: true });
  }
  try {
    itemsWatcher = fs.watch(
      itemsDir,
      { recursive: true },
      (_eventType, filename) => {
        if (!filename) return;
        const lower = filename.toLowerCase();
        if (lower.includes('.tmp') || lower.endsWith('.lock')) return;
        if (watchDebounceTimer) clearTimeout(watchDebounceTimer);
        watchDebounceTimer = setTimeout(() => {
          try {
            core.syncIndex({ full: false });
            broadcastLibraryChanged('fs-watch');
          } catch {
            // Ignore transient read errors while external process writes
          }
        }, 320);
      }
    );
  } catch (err) {
    console.warn('[VisualBrew] Could not start recursive fs.watch:', err);
  }
}

function stopItemsWatcher(): void {
  if (watchDebounceTimer) {
    clearTimeout(watchDebounceTimer);
    watchDebounceTimer = null;
  }
  if (itemsWatcher) {
    try {
      itemsWatcher.close();
    } catch {
      // Ignore
    }
    itemsWatcher = null;
  }
}

let bridge: Awaited<ReturnType<typeof startBrowserBridge>> | undefined;

async function connectBrowser() {
  try {
    bridge = await startBrowserBridge(core, cardId => {
      broadcastLibraryChanged('browser-capture');
      enqueueMediaProcessing({ cardId });
    });
  } catch (error) {
    console.warn('[VisualBrew] Browser pairing unavailable', error);
  }
}

async function switchLibrary(newPath: string): Promise<void> {
  bridge?.close();
  bridge = undefined;
  stopItemsWatcher();
  core.close();
  core = createVisualBrewCore({
    libraryPath: newPath,
    webCaptureProvider,
  });
  core.syncIndex({ full: false });
  await connectBrowser();
  startItemsWatcher();
  broadcastLibraryChanged('library-switched');
  enqueueMediaProcessing();
}

function loadRendererRoute(win: BrowserWindow, hashQuery = ''): void {
  if (DEV_SERVER_URL) {
    const url = hashQuery ? `${DEV_SERVER_URL}/#/${hashQuery}` : DEV_SERVER_URL;
    void win.loadURL(url);
  } else {
    void win.loadFile(RENDERER_INDEX, hashQuery ? { hash: `/${hashQuery}` } : undefined);
  }
}

function createMainWindow(): BrowserWindow {
  const isDark = core.getConfig().theme === 'dark';
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: isDark ? '#09090D' : '#F6F7F9',
    title: 'VisualBrew',
    icon: fs.existsSync(APP_ICON_PATH) ? APP_ICON_PATH : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => {
    if (!IS_HEADLESS_SMOKE) {
      win.show();
    }
  });

  win.on('close', (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      win.hide();
    }
  });

  loadRendererRoute(win);
  return win;
}

function openQuickCapture(): void {
  if (quickCaptureWindow && !quickCaptureWindow.isDestroyed()) {
    if (quickCaptureWindow.isVisible()) {
      quickCaptureWindow.focus();
      return;
    }
    quickCaptureWindow.show();
    quickCaptureWindow.focus();
    return;
  }

  const isDark = core.getConfig().theme === 'dark';
  quickCaptureWindow = new BrowserWindow({
    width: 580,
    height: 460,
    frame: false,
    transparent: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: isDark ? '#111118' : '#FFFFFF',
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  quickCaptureWindow.on('blur', () => {
    if (quickCaptureWindow && !quickCaptureWindow.isDestroyed()) {
      quickCaptureWindow.hide();
    }
  });

  quickCaptureWindow.on('closed', () => {
    quickCaptureWindow = null;
  });

  loadRendererRoute(quickCaptureWindow, '?mode=quick-capture');
}

function closeQuickCapture(): void {
  if (quickCaptureWindow && !quickCaptureWindow.isDestroyed()) {
    quickCaptureWindow.hide();
  }
}

function createTrayIcon(): Electron.NativeImage {
  // Crisp minimal violet/dark brew drop icon encoded as inline SVG data URL
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect width="32" height="32" rx="8" fill="#14141F"/>
    <circle cx="16" cy="16" r="9" fill="#7C3AED"/>
    <circle cx="13" cy="13" r="3" fill="#DDD6FE" fill-opacity="0.85"/>
  </svg>`;
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  return nativeImage.createFromDataURL(dataUrl).resize({ width: 16, height: 16 });
}

function setupTray(): void {
  if (IS_HEADLESS_SMOKE) return;
  try {
    tray = new Tray(createTrayIcon());
    tray.setToolTip('VisualBrew — Visual Reference Library');
    const menu = Menu.buildFromTemplate([
      {
        label: '打开 VisualBrew 画廊',
        click: () => {
          if (!mainWindow || mainWindow.isDestroyed()) {
            mainWindow = createMainWindow();
          }
          mainWindow.show();
          mainWindow.focus();
        },
      },
      {
        label: '快速收录 (Quick Capture)',
        click: () => openQuickCapture(),
      },
      {
        label: '补做待处理媒体任务',
        click: () => enqueueMediaProcessing(),
      },
      { type: 'separator' },
      {
        label: '退出 VisualBrew',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
    tray.on('double-click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
      }
    });
  } catch (err) {
    console.warn('[VisualBrew] Tray initialization skipped:', err);
  }
}

function toggleQuickCapture(): void {
  if (quickCaptureWindow && !quickCaptureWindow.isDestroyed() && quickCaptureWindow.isVisible()) {
    quickCaptureWindow.hide();
  } else {
    openQuickCapture();
  }
}

const shortcutManager = createShortcutManager({
  backend: globalShortcut,
  defaultShortcut: DEFAULT_LIBRARY_CONFIG.shortcut,
  getConfiguredShortcut: () => core.getConfig().shortcut,
  persistShortcut: (accelerator) => {
    core.updateConfig({ shortcut: accelerator });
  },
  onTrigger: toggleQuickCapture,
  enabled: !IS_HEADLESS_SMOKE,
});

const MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

function createFileWebStream(
  filePath: string,
  options?: { start?: number; end?: number }
): ReadableStream<Uint8Array> {
  const nodeStream = fs.createReadStream(filePath, options);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      nodeStream.on('data', (chunk) => {
        if (closed) return;
        try {
          controller.enqueue(
            chunk instanceof Uint8Array ? chunk : new Uint8Array(Buffer.from(chunk))
          );
        } catch {
          closed = true;
          nodeStream.destroy();
        }
      });
      nodeStream.on('end', () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // Already closed
        }
      });
      nodeStream.on('error', (err) => {
        if (closed) return;
        closed = true;
        try {
          controller.error(err);
        } catch {
          // Already closed
        }
      });
    },
    cancel() {
      nodeStream.destroy();
    },
  });
}

function registerMediaProtocol(): void {
  protocol.handle('vbrew-media', (request) => {
    try {
      const parsed = new URL(request.url);
      const targetPath = parsed.searchParams.get('path');
      if (!targetPath) {
        return new Response('Missing path', { status: 400 });
      }
      const resolved = path.resolve(targetPath);
      const libRoot = path.resolve(core.libraryPath);
      const rel = path.relative(libRoot, resolved);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        return new Response('Forbidden', { status: 403 });
      }
      if (!fs.existsSync(resolved)) {
        return new Response('Not found', { status: 404 });
      }

      const stat = fs.statSync(resolved);
      if (!stat.isFile()) {
        return new Response('Not found', { status: 404 });
      }

      const fileSize = stat.size;
      const ext = path.extname(resolved).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
      const rangeHeader = request.headers.get('range');

      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
        if (!match) {
          return new Response('Invalid Range', {
            status: 416,
            headers: { 'Content-Range': `bytes */${fileSize}` },
          });
        }

        const startStr = match[1];
        const endStr = match[2];
        let start = 0;
        let end = fileSize - 1;

        if (startStr === '' && endStr !== '') {
          const suffix = Number.parseInt(endStr, 10);
          start = Math.max(0, fileSize - suffix);
          end = fileSize - 1;
        } else {
          start = Number.parseInt(startStr, 10);
          end =
            endStr !== ''
              ? Math.min(Number.parseInt(endStr, 10), fileSize - 1)
              : fileSize - 1;
        }

        if (
          Number.isNaN(start) ||
          Number.isNaN(end) ||
          start < 0 ||
          start > end ||
          start >= fileSize
        ) {
          return new Response('Range Not Satisfiable', {
            status: 416,
            headers: { 'Content-Range': `bytes */${fileSize}` },
          });
        }

        const chunkLength = end - start + 1;
        const stream = createFileWebStream(resolved, { start, end });
        return new Response(stream, {
          status: 206,
          statusText: 'Partial Content',
          headers: {
            'Content-Type': contentType,
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${fileSize}`,
            'Content-Length': String(chunkLength),
          },
        });
      }

      const stream = createFileWebStream(resolved);
      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(fileSize),
        },
      });
    } catch {
      return new Response('Bad request', { status: 400 });
    }
  });
}

const gotSingleInstanceLock = IS_HEADLESS_SMOKE
  ? true
  : app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    registerMediaProtocol();
    registerIpcHandlers({
      getCore: () => core,
      getPairingCode: () => bridge?.pairingCode,
      switchLibrary,
      enqueueMediaProcessing,
      notifyLibraryChanged: broadcastLibraryChanged,
      openQuickCapture,
      closeQuickCapture,
      updateGlobalShortcut: (accelerator: string) => shortcutManager.update(accelerator),
      setShortcutRecording: (recording: boolean) => shortcutManager.setPaused(recording),
      isWatcherActive: () => Boolean(itemsWatcher),
    });

    // Incremental self-heal on launch
    core.syncIndex({ full: false });

    // Optional headless smoke mode for automated E2E architecture acceptance testing!
    if (IS_HEADLESS_SMOKE) {
      const result = await core.processMedia({ includePendingDesktop: true });
      process.stdout.write(
        JSON.stringify({ smoke: true, library: core.libraryPath, result }) + '\n'
      );
      isQuitting = true;
      core.close();
      app.quit();
      return;
    }

    await connectBrowser();
    mainWindow = createMainWindow();
    setupTray();
    shortcutManager.start();
    startItemsWatcher();

    // Auto-resume offline pending_desktop web captures & any missing/failed media steps!
    enqueueMediaProcessing();
  }).catch((err) => {
    console.error('[VisualBrew] Fatal startup error:', err);
    app.exit(1);
  });

  app.on('before-quit', () => {
    isQuitting = true;
    bridge?.close();
    stopItemsWatcher();
    shortcutManager.stop();
    globalShortcut.unregisterAll();
    core.close();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && isQuitting) {
      app.quit();
    }
  });
}
