import type { BrowserRegion } from '@visualbrew/core/browser-capture';
import type { Draft } from './background.js';

async function viewport(draft: Draft) {
  const tab = await chrome.tabs.get(draft.tabId);
  if (!tab.active || tab.windowId !== draft.windowId || tab.url !== draft.page) throw Error('原标签页已切换，请重新收藏。');
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: draft.tabId },
    func: () => ({
      viewport_width: innerWidth, viewport_height: innerHeight,
      scroll_x: Math.round(scrollX), scroll_y: Math.round(scrollY),
    }),
  });
  if (!frame.result) throw Error('当前页面不允许截取选区。');
  return frame.result;
}

export async function selectRegion(draft: Draft, canvas: HTMLCanvasElement, hint: HTMLElement) {
  const view = await viewport(draft);
  const screenshot = await chrome.tabs.captureVisibleTab(draft.windowId, { format: 'png' });
  if (JSON.stringify(view) !== JSON.stringify(await viewport(draft))) throw Error('页面位置已改变，请重新选择。');
  const captured = new Date().toISOString();
  const image = new Image();
  image.src = screenshot;
  await image.decode();
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0);

  // Pointer coordinates are in preview pixels. Crop in bitmap pixels and
  // persist the location in the original viewport's CSS coordinate space.
  const point = (event: PointerEvent) => {
    const bounds = canvas.getBoundingClientRect();
    const ratio = (n: number) => Math.min(1, Math.max(0, n));
    return {
      x: Math.round(ratio((event.clientX - bounds.left) / bounds.width) * image.width),
      y: Math.round(ratio((event.clientY - bounds.top) / bounds.height) * image.height),
    };
  };
  let start: ReturnType<typeof point> | undefined;
  let selection: { x: number; y: number; w: number; h: number; rect: BrowserRegion } | undefined;
  const draw = (event: PointerEvent) => {
    if (!start) return;
    const end = point(event);
    const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y);
    const w = Math.abs(start.x - end.x), h = Math.abs(start.y - end.y);
    const scaleX = view.viewport_width / image.width, scaleY = view.viewport_height / image.height;
    const left = Math.round(x * scaleX), top = Math.round(y * scaleY);
    const rect = {
      ...view, x: left, y: top,
      width: Math.round((x + w) * scaleX) - left, height: Math.round((y + h) * scaleY) - top,
    };
    selection = rect.width && rect.height ? { x, y, w, h, rect } : undefined;
    context.drawImage(image, 0, 0);
    context.fillStyle = '#17112988';
    context.fillRect(0, 0, image.width, image.height);
    if (selection) {
      context.drawImage(image, x, y, w, h, x, y, w, h);
      context.strokeStyle = '#b692ff';
      context.lineWidth = 2 * image.width / canvas.clientWidth;
      context.strokeRect(x, y, w, h);
    }
    hint.textContent = rect.width + ' × ' + rect.height + ' CSS px · 拖动可重新框选';
  };
  canvas.onpointerdown = event => {
    canvas.setPointerCapture(event.pointerId);
    start = point(event);
    draw(event);
  };
  canvas.onpointermove = draw;
  canvas.onpointerup = event => { draw(event); start = undefined; };
  return () => {
    if (!selection) throw Error('请先在预览上拖动框选。');
    const { x, y, w, h, rect } = selection;
    const crop = document.createElement('canvas');
    crop.width = w;
    crop.height = h;
    crop.getContext('2d')!.drawImage(image, x, y, w, h, 0, 0, w, h);
    return { rect, captured, png: crop.toDataURL('image/png') };
  };
}
