import { BrowserWindow } from 'electron';
import fs from 'node:fs';
import type {
  WebCaptureOptions,
  WebCaptureProvider,
  WebCaptureResult,
  WebTokens,
} from '@visualbrew/core';

const EXTRACT_TOKENS_SCRIPT = `
(() => {
  const rgbToHex = (input) => {
    if (!input) return null;
    const m = input.match(/rgba?\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)(?:\\s*,\\s*([\\d.]+))?\\s*\\)/i);
    if (!m) return null;
    const alpha = m[4] !== undefined ? parseFloat(m[4]) : 1;
    if (alpha < 0.15) return null;
    const hex = (n) => Math.max(0, Math.min(255, parseInt(n, 10))).toString(16).padStart(2, '0').toUpperCase();
    return '#' + hex(m[1]) + hex(m[2]) + hex(m[3]);
  };

  const bgCounts = new Map();
  const fgCounts = new Map();
  const accentCounts = new Map();
  const fontCounts = new Map();
  const style_samples = [];
  const selectorFor = (node) => {
    const parts = [];
    for (let el = node; el && el !== document.body; el = el.parentElement) {
      let index = 1;
      for (let s = el.previousElementSibling; s; s = s.previousElementSibling)
        if (s.localName === el.localName) index++;
      parts.unshift(el.localName + ':nth-of-type(' + index + ')');
    }
    return ['body', ...parts].join(' > ');
  };

  const bump = (map, val, weight = 1) => {
    if (!val) return;
    map.set(val, (map.get(val) || 0) + weight);
  };

  const elements = Array.from(document.querySelectorAll('body, header, main, section, nav, h1, h2, h3, p, a, button, code, pre, div')).slice(0, 450);
  for (const el of elements) {
    const cs = window.getComputedStyle(el);
    if (!cs || cs.display === 'none' || cs.visibility === 'hidden') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < 4800 &&
        rect.right > 0 && rect.left < innerWidth && cs.opacity !== '0') {
      const { x, y, width, height } = rect;
      style_samples.push({
        selector: selectorFor(el), rect: { x, y, width, height },
        font_size: cs.fontSize, font_weight: cs.fontWeight, font_family: cs.fontFamily,
        color: cs.color, background: cs.backgroundColor, radius: cs.borderRadius,
        border: [cs.borderTop, cs.borderRight, cs.borderBottom, cs.borderLeft],
        shadow: cs.boxShadow, padding: cs.padding, gap: cs.gap, columns: cs.gridTemplateColumns,
      });
    }
    const areaWeight = rect.width > 0 && rect.height > 0 ? Math.min(20, Math.max(1, Math.round((rect.width * rect.height) / 25000))) : 1;

    const bg = rgbToHex(cs.backgroundColor);
    const fg = rgbToHex(cs.color);
    const border = rgbToHex(cs.borderColor);

    if (bg) bump(bgCounts, bg, areaWeight);
    if (fg) bump(fgCounts, fg, 1);
    if (el.tagName === 'BUTTON' || el.tagName === 'A') {
      if (bg) bump(accentCounts, bg, 4);
      if (fg) bump(accentCounts, fg, 2);
      if (border) bump(accentCounts, border, 1);
    }

    if (cs.fontFamily) {
      const primary = cs.fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, '');
      if (primary && !/^(-apple-system|blinkmacsystemfont|sans-serif|serif|monospace|system-ui)$/i.test(primary)) {
        bump(fontCounts, primary, el.tagName.startsWith('H') ? 3 : 1);
      }
    }
  }

  const topKeys = (map, n) => Array.from(map.entries()).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);
  const bgList = topKeys(bgCounts, 5);
  const fgList = topKeys(fgCounts, 5);
  const accentList = topKeys(accentCounts, 6);
  const combined = Array.from(new Set([...bgList.slice(0, 2), ...accentList, ...fgList])).slice(0, 8);
  const fonts = topKeys(fontCounts, 6);

  const metaDesc = document.querySelector('meta[name="description"]')?.getAttribute('content')
    || document.querySelector('meta[property="og:description"]')?.getAttribute('content')
    || '';
  const favicon = document.querySelector('link[rel*="icon"]')?.getAttribute('href') || null;
  const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
  const themeColor = document.querySelector('meta[name="theme-color"]')?.getAttribute('content') || '';

  return {
    title: (document.title || ogTitle || '').trim(),
    final_url: window.location.href,
    description: metaDesc.trim(),
    favicon: favicon ? new URL(favicon, window.location.href).toString() : null,
    colors: combined,
    background_colors: bgList,
    text_colors: fgList,
    fonts,
    style_samples,
    scrollHeight: Math.max(document.documentElement.scrollHeight || 900, document.body?.scrollHeight || 900),
    viewport: { width: window.innerWidth, height: window.innerHeight },
    meta: {
      ...(ogTitle ? { og_title: ogTitle } : {}),
      ...(themeColor ? { theme_color: themeColor } : {}),
    },
  };
})();
`;

// Limit the evidence to the first node of each kind in this particular capture.
// A CSS stack can be available even when Chromium can't report glyph usage.
async function sampleFonts(cdp: Electron.Debugger): Promise<WebTokens['font_samples']> {
  await cdp.sendCommand('DOM.enable');
  await cdp.sendCommand('CSS.enable');
  const { root } = await cdp.sendCommand('DOM.getDocument', { depth: 0 });
  const samples: NonNullable<WebTokens['font_samples']> = [];
  for (const selector of ['h1', 'p', 'code']) {
    const { nodeId } = await cdp.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector });
    if (!nodeId) continue;
    const { computedStyle } = await cdp.sendCommand('CSS.getComputedStyleForNode', { nodeId });
    const family = computedStyle.find((s: { name: string }) => s.name === 'font-family')?.value;
    if (!family) continue;
    const usage = await cdp.sendCommand('CSS.getPlatformFontsForNode', { nodeId }).catch(() => null);
    const names = new Set<string>();
    for (const font of usage?.fonts ?? []) {
      if (font.glyphCount > 0 && font.familyName) names.add(font.familyName);
    }
    samples.push({ selector, font_family: family, rendered_fonts: names.size ? [...names] : null });
  }
  return samples;
}

export class ElectronWebCaptureProvider implements WebCaptureProvider {
  readonly name = 'electron-browser-window';

  async capture(options: WebCaptureOptions): Promise<WebCaptureResult> {
    const timeoutMs = options.timeoutMs ?? 25_000;
    const viewportWidth = 1440;
    const viewportHeight = 900;

    const win = new BrowserWindow({
      width: viewportWidth,
      height: viewportHeight,
      show: false,
      paintWhenInitiallyHidden: true,
      frame: false,
      backgroundColor: '#09090D',
      webPreferences: {
        offscreen: true,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: true,
        backgroundThrottling: false,
      },
    });

    win.webContents.setAudioMuted(true);

    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            // Even on slow third-party resources, proceed if DOM loaded partially
            resolve();
          }
        }, timeoutMs);

        const done = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve();
          }
        };

        win.webContents.once('did-finish-load', done);
        win.webContents.once('did-fail-load', (_e, errorCode, errorDescription, _url, isMainFrame) => {
          if (!isMainFrame) return;
          // ERR_ABORTED (-3) can happen on normal redirects
          if (errorCode === -3) return;
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(new Error(`Failed to load ${options.url}: ${errorDescription} (${errorCode})`));
          }
        });

        win.loadURL(options.url).catch((err) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(err);
          }
        });
      });

      // Allow web fonts & initial reveal transitions to settle
      await new Promise((r) => setTimeout(r, 1200));

      const rawExtracted = (await win.webContents.executeJavaScript(
        EXTRACT_TOKENS_SCRIPT,
        true
      )) as {
        title: string;
        final_url: string;
        description: string;
        favicon: string | null;
        colors: string[];
        background_colors: string[];
        text_colors: string[];
        fonts: string[];
        style_samples: NonNullable<WebTokens['style_samples']>;
        scrollHeight: number;
        viewport: { width: number; height: number };
        meta: Record<string, string>;
      };

      // Capture high-res full page screenshot via CDP (capped at 4800px height), fallback to capturePage
      let pngBuffer: Buffer;
      let width = rawExtracted.viewport.width;
      let height = rawExtracted.viewport.height;
      if (options.outputViewportPath) {
        const viewport = await win.webContents.capturePage();
        if (!viewport.isEmpty()) fs.writeFileSync(options.outputViewportPath, viewport.toPNG());
      }
      let fontSamples: WebTokens['font_samples'];
      try {
        win.webContents.debugger.attach('1.3');
        const captureHeight = Math.max(
          viewportHeight,
          Math.min(4800, Math.round(rawExtracted.scrollHeight || viewportHeight))
        );
        const shot = await Promise.race([
          win.webContents.debugger.sendCommand('Page.captureScreenshot', {
            format: 'png',
            captureBeyondViewport: true,
            fromSurface: true,
            clip: {
              x: 0,
              y: 0,
              width: viewportWidth,
              height: captureHeight,
              scale: 1,
            },
          }) as Promise<{ data: string }>,
          new Promise<never>((_resolve, reject) =>
            setTimeout(() => reject(new Error('CDP captureScreenshot timeout')), 10_000)
          ),
        ]);
        pngBuffer = Buffer.from(shot.data, 'base64');
        width = viewportWidth;
        height = captureHeight;
        // Font inspection is optional. Never discard a successful screenshot on failure.
        fontSamples = await Promise.race([
          sampleFonts(win.webContents.debugger).catch(() => undefined),
          new Promise<undefined>(resolve => setTimeout(resolve, 2000)),
        ]);
      } catch {
        const nativeImg = await win.webContents.capturePage();
        pngBuffer = nativeImg.toPNG();
      } finally {
        try {
          if (win.webContents.debugger.isAttached()) {
            win.webContents.debugger.detach();
          }
        } catch {
          // Ignore detach failure
        }
      }

      fs.writeFileSync(options.outputScreenshotPath, pngBuffer);

      const tokens: WebTokens = {
        url: options.url,
        final_url: rawExtracted.final_url || options.url,
        title: rawExtracted.title || '',
        description: rawExtracted.description || '',
        favicon: rawExtracted.favicon ?? null,
        colors: rawExtracted.colors ?? [],
        background_colors: rawExtracted.background_colors ?? [],
        text_colors: rawExtracted.text_colors ?? [],
        fonts: rawExtracted.fonts ?? [],
        font_samples: fontSamples,
        capture: { width, height, document_height: rawExtracted.scrollHeight,
          truncated: rawExtracted.scrollHeight > height },
        style_samples: rawExtracted.style_samples.filter(sample => sample.rect.y < height && sample.rect.x < width),
        viewport: rawExtracted.viewport ?? {
          width: viewportWidth,
          height: viewportHeight,
        },
        captured_at: new Date().toISOString(),
        meta: rawExtracted.meta ?? {},
      };

      fs.writeFileSync(
        options.outputTokensPath,
        JSON.stringify(tokens, null, 2) + '\n',
        'utf8'
      );

      return {
        screenshotPath: options.outputScreenshotPath,
        viewportScreenshotPath: options.outputViewportPath,
        tokensPath: options.outputTokensPath,
        tokens,
      };
    } finally {
      if (!win.isDestroyed()) {
        win.destroy();
      }
    }
  }
}
