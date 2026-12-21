import { pageUrl, type BrowserCapture, type BrowserSubmission } from '@visualbrew/core/browser-capture';
import type { Draft } from './background.js';
import { selectRegion } from './region.js';

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => element<HTMLInputElement>(id);
const connection = element('connection');
const pair = element('pair');
const form = element('capture');
const submit = element<HTMLButtonElement>('submit');
const fields = document.querySelector('fieldset')!;
const kind = element<HTMLSelectElement>('kind');
const mode = element<HTMLSelectElement>('mode');
const end = input('end');
const status = element('status');
let pairing = '';

function feedback(text: string, error = false) {
  status.textContent = text;
  status.classList.toggle('error', error);
  if (error) status.scrollIntoView({ block: 'nearest' });
}

async function request(body?: BrowserSubmission) {
  const [port, token] = pairing.split('.');
  if (!/^\d{1,5}\.[a-f0-9]{64}$/.test(pairing) || Number(port) > 65535 || !Number(port)) {
    throw Error('请粘贴桌面设置里的完整配对码。');
  }
  const url = 'http://127.0.0.1:' + port + '/v1/' + (body ? 'cards' : 'health');
  const res = await fetch(url, {
    method: 'POST', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  }).catch(() => {
    connection.textContent = '未连接 · 重新配对';
    throw Error('无法连接桌面端。请启动 VisualBrew，确认端口后重试。');
  });
  if (res.status === 401 || res.status === 403) {
    pair.hidden = false;
    connection.textContent = '配对失效';
    throw Error('请从当前素材库重新复制配对码。');
  }
  if (res.status === 413) throw Error('选区过大，请重新框选较小的区域。');
  if (res.status === 400) throw Error('收藏内容无效，请检查时间、标签或选区。');
  if (!res.ok) throw Error('写入失败，请检查桌面端后重试。');
  const result = await res.json();
  if (body ? result.id !== 'browser_' + body.capture.request_id : result.ok !== true) {
    throw Error('桌面端未确认操作，请重试。');
  }
  connection.textContent = '已连接 · 配对设置';
  pair.hidden = true;
  return result;
}

async function connect(automatic = false) {
  try {
    await request();
    await chrome.storage.local.set({ pairing });
    input('code').value = '';
    if (!automatic) feedback('已连接到本机素材库。');
  } catch (error) {
    feedback((error as Error).message, true);
  }
}

connection.onclick = () => { pair.hidden = !pair.hidden; };
pair.onsubmit = event => {
  event.preventDefault();
  pairing = input('code').value.trim() || pairing;
  void connect();
};

async function open() {
  const id = location.hash.slice(1);
  const draft = (await chrome.storage.session.get(id))[id] as Draft | undefined;
  await chrome.storage.session.remove(id);
  const stored = (await chrome.storage.local.get('pairing')).pairing;
  pairing = typeof stored === 'string' ? stored : '';
  if (pairing) void connect(true);
  else {
    connection.textContent = '尚未配对';
    pair.hidden = false;
  }
  if (!draft || !pageUrl(draft.page)) throw Error('请从普通 HTTP 或 HTTPS 网页打开快速收藏。');
  element('title').textContent = draft.title || draft.page;
  element('source').textContent = draft.page;
  const detail = element('detail');
  const video = draft.video;
  if (draft.image !== undefined) {
    if (!pageUrl(draft.image)) throw Error('仅支持 HTTP 或 HTTPS 图片，请改用网页选区。');
    kind.add(new Option('图片', 'image'));
    detail.textContent = draft.image;
  } else if (draft.prompt !== undefined) {
    kind.add(new Option('选中文字 · 提示词', 'prompt'));
    detail.textContent = draft.prompt;
  } else {
    if (video) {
      kind.add(new Option('视频 · ' + video.position / 1000 + ' 秒', 'video'));
      end.min = String((video.position + 1) / 1000);
      if (video.duration !== null) end.max = String(video.duration / 1000);
      end.value = String(Math.min(video.position + 15000, video.duration ?? Infinity) / 1000);
    }
    kind.add(new Option('当前网页', 'page'));
    kind.add(new Option('框选可见区域', 'region'));
  }
  detail.hidden = !detail.textContent;
  let crop: Awaited<ReturnType<typeof selectRegion>> | undefined;
  const update = () => {
    const region = kind.value === 'region';
    element('video').hidden = kind.value !== 'video';
    end.disabled = kind.value !== 'video' || mode.value !== 'clip';
    element('endLabel').hidden = end.disabled;
    element('region').hidden = !region;
    if (region && !crop) {
      submit.disabled = true;
      selectRegion(draft, document.querySelector('canvas')!, element('hint'))
        .then(read => { crop = read; })
        .catch(() => feedback('无法截取当前页。请确认原标签页仍处于选中状态，然后从工具栏重新收藏。', true))
        .finally(() => { submit.disabled = false; });
    }
  };
  kind.onchange = mode.onchange = update;
  update();
  form.hidden = false;

  const submission = (): BrowserSubmission => {
    const capture: BrowserCapture = {
      page_url: draft.page, page_title: draft.title.slice(0, 2048),
      captured_at: new Date(draft.started).toISOString(), request_id: id,
      active_ms: Math.max(0, Date.now() - draft.started), target: { kind: 'page' },
    };
    const body: BrowserSubmission = {
      capture, note: input('note').value,
      tags: input('tags').value.split(/[,，]/).map(s => s.trim()).filter(Boolean),
    };
    if (kind.value === 'region') {
      if (!crop) throw Error('请重新打开选区。');
      const { rect, png, captured } = crop();
      capture.captured_at = captured;
      capture.target = { kind: 'region', rect };
      body.region_png = png;
    } else if (kind.value === 'image') {
      capture.target = { kind: 'image', url: draft.image! };
    } else if (kind.value === 'prompt') {
      capture.target = { kind: 'prompt' };
      body.prompt = draft.prompt;
    } else if (kind.value === 'video' && video) {
      const position_ms = video.position;
      capture.target = mode.value === 'clip'
        ? { kind: 'video', position_ms, mode: 'clip', end_ms: Math.round(end.valueAsNumber * 1000) }
        : { kind: 'video', position_ms, mode: mode.value === 'full' ? 'full' : 'link' };
    }
    return body;
  };

  let pending: BrowserSubmission | undefined;
  form.onsubmit = async event => {
    event.preventDefault();
    try {
      pending ??= submission();
      submit.disabled = fields.disabled = true;
      feedback('正在保存…');
      const { id } = await request(pending);
      form.hidden = true;
      feedback('已收藏到收件箱' + (pending.capture.target.kind === 'video' && pending.capture.target.mode === 'link' ? ' · 仅保存来源和时间点' : '') + ' · ' + id);
    } catch (error) {
      fields.disabled = submit.disabled = false;
      submit.textContent = '重试收藏';
      feedback((error as Error).message, true);
    }
  };
  fields.oninput = () => { pending = undefined; };
  document.querySelector('canvas')!.addEventListener('pointerdown', () => { pending = undefined; });
}

open().catch(error => feedback(error.message, true));
