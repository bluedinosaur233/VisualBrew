import { videoLink } from '@visualbrew/core/browser-capture';

export interface Draft {
  started: number;
  tabId: number;
  windowId: number;
  page: string;
  title: string;
  image?: string;
  prompt?: string;
  video?: { position: number; duration: number | null };
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'image', title: '收藏图片到 VisualBrew', contexts: ['image'] });
  chrome.contextMenus.create({ id: 'prompt', title: '保存为 VisualBrew 提示词', contexts: ['selection'] });
});

async function openCapture(tab: chrome.tabs.Tab, info?: chrome.contextMenus.OnClickData) {
  if (tab.id === undefined) return;
  const draft: Draft = {
    started: Date.now(), tabId: tab.id, windowId: tab.windowId,
    page: tab.url ?? info?.pageUrl ?? '', title: tab.title ?? '',
  };
  if (info?.menuItemId === 'image') draft.image = info.srcUrl ?? '';
  if (info?.menuItemId === 'prompt') draft.prompt = info.selectionText ?? '';
  if (!info && videoLink(draft.page, 0)) {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const area = (v: HTMLVideoElement) => v.clientWidth * v.clientHeight;
        const video = Array.from(document.querySelectorAll('video'))
          .filter(v => v.readyState && area(v) && Number.isFinite(v.currentTime))
          .sort((a, b) => area(b) - area(a))[0];
        if (!video) return null;
        return {
          position: Math.round(video.currentTime * 1000),
          duration: Number.isFinite(video.duration) ? Math.floor(video.duration * 1000) : null,
        };
      },
    }).catch(() => []);
    draft.video = frame?.result ?? undefined;
  }
  // Only a random draft ID is visible in the extension window URL.
  const id = crypto.randomUUID();
  await chrome.storage.session.set({ [id]: draft });
  await chrome.windows.create({
    type: 'popup', url: 'popup.html#' + id, width: 510, height: 640,
  });
}

chrome.action.onClicked.addListener(tab => void openCapture(tab));
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (tab) void openCapture(tab, info);
});
