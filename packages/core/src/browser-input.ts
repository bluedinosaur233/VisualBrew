import sharp from 'sharp';
import { readBrowserCapture, type BrowserSubmission } from './browser-capture.js';
import { formatMediaTime } from './url-classifier.js';
import type { AddCardInput } from './types.js';

export async function browserCardInput(value: unknown): Promise<AddCardInput | null> {
  const body = value as BrowserSubmission;
  const capture = readBrowserCapture(body?.capture);
  if (!capture || JSON.stringify(capture).length > 65536 ||
      (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 8192)) ||
      (body.tags !== undefined && (!Array.isArray(body.tags) || body.tags.length > 64 ||
        body.tags.some(tag => typeof tag !== 'string' || tag.length > 128)))) return null;

  // Keep the network contract separate from core.add's local-file capabilities.
  const target = capture.target;
  const input: AddCardInput = {
    browser_capture: capture, title: capture.page_title, source_url: capture.page_url,
    tags: body.tags, user_note: body.note,
  };
  switch (target.kind) {
    case 'page': return { ...input, type: 'web' };
    case 'image': return { ...input, type: 'image', source_url: target.url };
    case 'prompt':
      if (typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > 100000) return null;
      return { ...input, type: 'prompt', source_prompt: body.prompt };
    case 'region': {
      if (typeof body.region_png !== 'string' || !body.region_png.startsWith('data:image/png;base64,')) return null;
      const png = Buffer.from(body.region_png.slice('data:image/png;base64,'.length), 'base64');
      if (png.length < 33 || png.readBigUInt64BE() !== 0x89504e470d0a1a0an) return null;
      const metadata = await sharp(png, { limitInputPixels: 32_000_000 }).metadata().catch(() => null);
      if (!metadata || metadata.format !== 'png' || metadata.pages && metadata.pages > 1) return null;
      return { ...input, type: 'web', region_png: png };
    }
    case 'video': {
      const time = formatMediaTime(target.position_ms / 1000);
      const clip = target.mode === 'clip';
      return {
        ...input, type: 'video', video_mode: clip ? 'clip' : 'full',
        clip_range: clip ? time + '-' + formatMediaTime(target.end_ms / 1000) : null,
        // #17 timestamps are relative to the local original, even for clips.
        timestamps: '- ' + (clip ? '00:00' : time) + ' 浏览器收藏',
      };
    }
  }
}
