import { contextBridge, ipcRenderer } from 'electron';

const api = {
  searchCards: (options?: unknown) => ipcRenderer.invoke('cards:search', options),
  getCard: (cardId: string) => ipcRenderer.invoke('cards:get', cardId),
  getDictionary: (cardId?: string) => ipcRenderer.invoke('dictionary:get', cardId),
  changeDictionary: (change: unknown) => ipcRenderer.invoke('dictionary:change', change),
  getBreakdown: (cardId: string) => ipcRenderer.invoke('breakdown:get', cardId),
  getRegions: (cardId: string) => ipcRenderer.invoke('regions:get', cardId),
  reviewRegion: (cardId: string, id: string, expected: unknown, review: unknown) =>
    ipcRenderer.invoke('regions:review', cardId, id, expected, review),
  reviewBreakdown: (cardId: string, id: string, expected: unknown, review: unknown) =>
    ipcRenderer.invoke('breakdown:review', cardId, id, expected, review),
  changeSegment: (cardId: string, change: unknown, duration?: number) =>
    ipcRenderer.invoke('segments:change', cardId, change, duration),
  resolveSegment: (cardId: string, segmentId: string) =>
    ipcRenderer.invoke('segments:resolve', cardId, segmentId),
  addCard: (input: unknown) => ipcRenderer.invoke('cards:add', input),
  addCardFromBuffer: (payload: {
    bytes: Uint8Array;
    ext?: string;
    type?: 'image' | 'prompt';
    visual_source?: 'diffusion' | 'code_art' | 'design_ui' | 'photo_real' | null;
    title?: string;
    user_note?: string;
    source_prompt?: string;
    tags?: string[];
  }) => ipcRenderer.invoke('cards:addFromBuffer', payload),
  updateCard: (cardId: string, patch: unknown, options?: unknown) =>
    ipcRenderer.invoke('cards:update', cardId, patch, options),
  enrichCard: (cardId: string, patch: unknown, options?: unknown) =>
    ipcRenderer.invoke('cards:enrich', cardId, patch, options),
  removeCard: (cardId: string) => ipcRenderer.invoke('cards:remove', cardId),
  processMedia: (options?: unknown) =>
    ipcRenderer.invoke('cards:processMedia', options),
  reindex: (full = true) => ipcRenderer.invoke('cards:reindex', full),

  getLibraryStats: (options?: { skipSync?: boolean }) =>
    ipcRenderer.invoke('library:stats', options),
  getLibraryInfo: () => ipcRenderer.invoke('library:getInfo'),
  copyPairingCode: () => ipcRenderer.invoke('browser:copyPairingCode'),
  updateLibraryConfig: (patch: unknown) =>
    ipcRenderer.invoke('library:updateConfig', patch),
  chooseLibraryDirectory: () => ipcRenderer.invoke('library:chooseDirectory'),
  chooseFile: (kind: 'image' | 'media' | 'cookies' = 'media') =>
    ipcRenderer.invoke('dialog:chooseFile', kind),

  checkDoctor: () => ipcRenderer.invoke('doctor:check'),
  installPortableTools: () => ipcRenderer.invoke('doctor:installTools'),
  setupAgentSkill: (
    target: 'antigravity' | 'minimax' | 'agents' | 'codex' | 'claude'
  ) => ipcRenderer.invoke('agent:setupSkill', target),
  syncAllAgentSkills: () => ipcRenderer.invoke('agent:syncAllSkills'),
  uninstallAgentSkill: (
    target: 'antigravity' | 'minimax' | 'agents' | 'codex' | 'claude'
  ) => ipcRenderer.invoke('agent:uninstallSkill', target),
  getGenericInstallPrompt: () =>
    ipcRenderer.invoke('agent:getGenericInstallPrompt'),
  getAgentsSnippet: () => ipcRenderer.invoke('agent:getAgentsSnippet'),

  openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
  revealPath: (filePath: string) => ipcRenderer.invoke('shell:revealPath', filePath),
  copyText: (text: string, agentPrompt = false) => ipcRenderer.invoke('clipboard:writeText', text, agentPrompt),

  openQuickCapture: () => ipcRenderer.invoke('window:openQuickCapture'),
  closeQuickCapture: () => ipcRenderer.invoke('window:closeQuickCapture'),
  updateGlobalShortcut: (accelerator: string) =>
    ipcRenderer.invoke('shortcut:update', accelerator),
  setShortcutRecording: (recording: boolean) =>
    ipcRenderer.invoke('shortcut:setRecording', recording),
  getDefaultShortcut: () => ipcRenderer.invoke('shortcut:getDefault'),

  openAuthLoginWindow: (site: 'bilibili' | 'x') =>
    ipcRenderer.invoke('auth:openLoginWindow', site),
  mergeCookiesFile: (sourcePath: string) =>
    ipcRenderer.invoke('auth:mergeCookiesFile', sourcePath),
  clearAuthCookies: () => ipcRenderer.invoke('auth:clearSessionCookies'),

  toMediaUrl: (absolutePath: string | null | undefined): string | null => {
    if (!absolutePath) return null;
    return `vbrew-media://local?path=${encodeURIComponent(absolutePath)}`;
  },

  onLibraryChanged: (callback: (payload: { reason: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { reason: string }) =>
      callback(payload);
    ipcRenderer.on('library:changed', listener);
    return () => {
      ipcRenderer.removeListener('library:changed', listener);
    };
  },
};

contextBridge.exposeInMainWorld('visualbrew', api);
