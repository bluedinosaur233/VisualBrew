/** Browser-safe contract shared by the extension, bridge and renderer. */
export interface BrowserRegion {
  /** CSS pixels relative to the captured viewport, before device scaling. */
  x: number;
  y: number;
  width: number;
  height: number;
  viewport_width: number;
  viewport_height: number;
  scroll_x: number;
  scroll_y: number;
}

export interface BrowserCapture {
  request_id: string;
  page_url: string;
  page_title: string;
  captured_at: string;
  active_ms: number;
  target:
    | { kind: 'page' }
    | { kind: 'region'; rect: BrowserRegion }
    | { kind: 'image'; url: string }
    | { kind: 'prompt' }
    | { kind: 'video'; position_ms: number; mode: 'link' | 'full' }
    | { kind: 'video'; position_ms: number; mode: 'clip'; end_ms: number };
}

export interface BrowserSubmission {
  capture: BrowserCapture;
  note?: string;
  tags?: string[];
  prompt?: string;
  region_png?: string;
}

export function pageUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > 16384) return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function videoLink(page: string, positionMs: number): string | null {
  const url = pageUrl(page);
  if (!url) return null;
  const { hostname, pathname, searchParams } = url;
  if ((/(^|\.)youtube\.com$/.test(hostname) && pathname === '/watch' && searchParams.has('v')) ||
      (/(^|\.)bilibili\.com$/.test(hostname) && pathname.startsWith('/video/'))) {
    url.hash = '';
    searchParams.delete('start');
    searchParams.set('t', String(Math.floor(positionMs / 1000)));
  } else if (/\.(mp4|webm|mov|m4v)$/i.test(pathname)) {
    url.hash = 't=' + positionMs / 1000;
  } else {
    return null;
  }
  return url.href;
}

function validRect(r: BrowserRegion): boolean {
  return !!r && [r.scroll_x, r.scroll_y, r.x, r.y, r.width, r.height,
    r.viewport_width, r.viewport_height].every(Number.isSafeInteger) &&
    r.width > 0 && r.height > 0 && r.x >= 0 && r.y >= 0 &&
    r.x + r.width <= r.viewport_width && r.y + r.height <= r.viewport_height;
}

/** Validate both incoming requests and hand-edited Markdown before using URLs. */
export function readBrowserCapture(value: unknown): BrowserCapture | null {
  const c = value as BrowserCapture;
  if (!c || typeof c.request_id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(c.request_id) ||
      !pageUrl(c.page_url) || typeof c.page_title !== 'string' || c.page_title.length > 2048 ||
      typeof c.captured_at !== 'string' || !Number.isFinite(Date.parse(c.captured_at)) ||
      !Number.isSafeInteger(c.active_ms) || c.active_ms < 0) return null;
  const t = c.target;
  switch (t?.kind) {
    case 'page':
    case 'prompt': return c;
    case 'image': return pageUrl(t.url) ? c : null;
    case 'region': return validRect(t.rect) ? c : null;
    case 'video': {
      const validTime = (n: number) => Number.isSafeInteger(n) && n >= 0 && n < 3600000000;
      if (!validTime(t.position_ms) || !videoLink(c.page_url, t.position_ms)) return null;
      return t.mode === 'link' || t.mode === 'full' ||
        (t.mode === 'clip' && validTime(t.end_ms) && t.end_ms > t.position_ms) ? c : null;
    }
    default: return null;
  }
}
