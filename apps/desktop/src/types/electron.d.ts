import type { BreakdownReview, DictionaryChange, VisualDictionary, VideoBreakdown, SearchMatchReason, SegmentChange, SegmentMatch, VideoSegment, VisualBrewCore } from '@visualbrew/core';

export type CardType = 'video' | 'web' | 'image' | 'prompt';
export type VisualSource = 'diffusion' | 'code_art' | 'design_ui' | 'photo_real' | null;
export type VideoMode = 'full' | 'clip' | null;
export type CardStatus = 'inbox' | 'ready' | 'archived';
export type SourcePlatform = 'bilibili' | 'youtube' | 'x' | 'web' | 'local';
export type ColorFamily =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'cyan'
  | 'blue'
  | 'purple'
  | 'black'
  | 'white_gray';
export type MediaStepName = 'original' | 'preview' | 'cover' | 'storyboard' | 'web_capture';
export type MediaStepStatus =
  | 'pending'
  | 'pending_desktop'
  | 'running'
  | 'done'
  | 'failed'
  | 'skipped';

export interface CardMediaPaths {
  itemDir: string;
  cardMd: string;
  mediaJobJson: string;
  mediaDir: string;
  derivedDir: string;
  original: string | null;
  preview: string | null;
  cover: string | null;
  storyboard: string | null;
  webTokens: string | null;
  viewport?: string | null;
}

export interface CardSummary {
  id: string;
  title: string;
  type: CardType;
  visual_source: VisualSource;
  video_mode: VideoMode;
  clip_range: string | null;
  status: CardStatus;
  source_url: string | null;
  source_platform: SourcePlatform;
  created_at: string;
  updated_at: string;
  revision: number;
  duration_sec: number | null;
  dominant_colors: string[];
  color_families: ColorFamily[];
  tags: string[];
  mood: string[];
  candidate_concepts: string[];
  user_note: string;
  plain_memory: string;
  has_source_prompt: boolean;
  has_vibe_recipe: boolean;
  recipe_hash: string;
  media_state: Record<MediaStepName, MediaStepStatus>;
  paths: CardMediaPaths;
  score?: number;
  concept_match?: { id: string; label: string; status: 'candidate' };
  match_reasons?: SearchMatchReason[];
  segment_matches?: SegmentMatch[];
  region_matches?: import('@visualbrew/core').RegionMatch[];
}

export interface MediaStepRecord {
  status: MediaStepStatus;
  output?: string | null;
  error?: string | null;
  updated_at: string;
  attempts: number;
  duration_ms?: number | null;
}

export interface MediaJob {
  version: 1;
  card_id: string;
  card_type: CardType;
  source_url: string | null;
  source_file: string | null;
  source_platform: SourcePlatform;
  video_mode: VideoMode;
  clip_range: string | null;
  steps: Record<MediaStepName, MediaStepRecord>;
  created_at: string;
  updated_at: string;
}

export type WebTokens = import('@visualbrew/core').WebTokens;

export interface CardDetailRecord {
  card: {
    frontmatter: {
      extra_frontmatter?: Record<string, unknown>;
      id: string;
      title: string;
      type: CardType;
      visual_source: VisualSource;
      video_mode: VideoMode;
      clip_range: string | null;
      status: CardStatus;
      source_url: string | null;
      source_platform: SourcePlatform;
      created_at: string;
      updated_at: string;
      revision: number;
      duration_sec: number | null;
      dominant_colors: string[];
      color_families: ColorFamily[];
      tags: string[];
      mood: string[];
      candidate_concepts: string[];
      concept_reviews: Array<{ id: string | null; label: string; decision: 'kept' | 'rejected' }>;
      user_note: string;
      plain_memory: string;
      organize_elapsed_ms: number | null;
      has_source_prompt: boolean;
      has_vibe_recipe: boolean;
    };
    source_prompt: string;
    vibe_recipe: string;
    timestamps: string;
    segments: VideoSegment[];
    custom_sections: Array<{ heading: string; content: string }>;
    recipe_hash: string;
  };
  media_job: MediaJob;
  paths: CardMediaPaths;
  recipe_hash: string;
  web_tokens_data?: WebTokens | null;
}

export interface LibraryStats {
  total: number;
  by_status: { inbox: number; ready: number; archived: number };
  by_type: { video: number; web: number; image: number; prompt: number };
  by_visual_source: {
    diffusion: number;
    code_art: number;
    design_ui: number;
    photo_real: number;
  };
  pending_media: number;
  pending_desktop: number;
  popular_tags: Array<{ tag: string; count: number }>;
}

export interface ToolCheckStatus {
  name: 'ffmpeg' | 'ffprobe' | 'yt-dlp';
  available: boolean;
  path: string | null;
  source: 'portable' | 'system' | 'missing';
  version: string | null;
}

export interface DoctorReport {
  library_path: string;
  library_exists: boolean;
  sqlite_exists: boolean;
  sqlite_card_count: number;
  disk_card_count: number;
  portable_bin_dir: string;
  tools: {
    ffmpeg: ToolCheckStatus;
    ffprobe: ToolCheckStatus;
    ytDlp: ToolCheckStatus;
  };
  pending_media_cards: number;
  pending_desktop_cards: number;
  healthy: boolean;
}

export type DirectAgentTarget =
  | 'antigravity'
  | 'minimax'
  | 'agents'
  | 'codex'
  | 'claude';

export interface DesktopAgentSkillState {
  installed: boolean;
  up_to_date: boolean;
  status: 'up_to_date' | 'outdated' | 'not_installed';
  installed_hash: string | null;
  destination: string;
}

export interface LibraryInfo {
  portable_cli?: string;
  browser_ready: boolean;
  library_path: string;
  config: {
    version: 1;
    shortcut: string;
    video_quality: 'best' | '1080p' | '720p';
    http_bridge_port: number;
    theme: 'dark' | 'light';
    yt_dlp_cookies_browser?: 'none' | 'chrome' | 'edge' | 'firefox' | 'brave';
    yt_dlp_cookies_file?: string | null;
  };
  auth_status?: {
    bilibili: boolean;
    youtube: boolean;
    x: boolean;
    total: number;
  };
  agent_skills_installed?: {
    source_hash: string;
    targets: Record<DirectAgentTarget, DesktopAgentSkillState>;
    outdated_count: number;
    installed_count: number;
  };
}

export interface ShortcutUpdateResult {
  ok: boolean;
  shortcut: string;
  default_shortcut: string;
  error?: string;
  rolled_back?: boolean;
}

export interface VisualBrewBridge {
  searchCards: (options?: Record<string, unknown>) => Promise<CardSummary[]>;
  getCard: (cardId: string) => Promise<CardDetailRecord>;
  getDictionary: (cardId?: string) => Promise<VisualDictionary>;
  changeDictionary: (change: DictionaryChange) => Promise<void>;
  getBreakdown: (cardId: string) => Promise<VideoBreakdown>;
  getRegions: (cardId: string) => Promise<import('@visualbrew/core').RegionBreakdown>;
  reviewRegion: (cardId: string, id: string, expected: BreakdownReview | null, review: BreakdownReview) =>
    Promise<import('@visualbrew/core').RegionBreakdown>;
  reviewBreakdown: (cardId: string, id: string, expected: BreakdownReview | null, review: BreakdownReview) => Promise<VideoBreakdown>;
  changeSegment: (cardId: string, change: SegmentChange, duration?: number) => Promise<CardDetailRecord>;
  resolveSegment: (cardId: string, segmentId: string) => Promise<ReturnType<VisualBrewCore['resolveSegment']>>;
  addCard: (input: Record<string, unknown>) => Promise<CardDetailRecord>;
  addCardFromBuffer: (payload: {
    bytes: Uint8Array;
    ext?: string;
    type?: 'image' | 'prompt';
    visual_source?: VisualSource;
    title?: string;
    user_note?: string;
    source_prompt?: string;
    tags?: string[];
  }) => Promise<CardDetailRecord>;
  updateCard: (
    cardId: string,
    patch: Record<string, unknown>,
    options?: Record<string, unknown>
  ) => Promise<CardDetailRecord>;
  enrichCard: (
    cardId: string,
    patch: Record<string, unknown>,
    options?: Record<string, unknown>
  ) => Promise<CardDetailRecord>;
  removeCard: (cardId: string) => Promise<boolean>;
  processMedia: (options?: Record<string, unknown>) => Promise<unknown>;
  reindex: (full?: boolean) => Promise<{ total: number; duration_ms: number }>;
  getLibraryStats: (options?: { skipSync?: boolean }) => Promise<LibraryStats>;
  getLibraryInfo: () => Promise<LibraryInfo>;
  copyPairingCode: () => Promise<boolean>;
  updateLibraryConfig: (patch: Record<string, unknown>) => Promise<LibraryInfo['config']>;
  chooseLibraryDirectory: () => Promise<string | null>;
  chooseFile: (kind?: 'image' | 'media' | 'cookies') => Promise<string | null>;
  checkDoctor: () => Promise<DoctorReport>;
  installPortableTools: () => Promise<{ install: unknown; doctor: DoctorReport }>;
  setupAgentSkill: (
    target: DirectAgentTarget
  ) => Promise<{ target: string; destination: string }>;
  syncAllAgentSkills: () => Promise<{
    updated: Array<{ target: DirectAgentTarget; destination: string }>;
    source_hash: string;
  }>;
  uninstallAgentSkill: (
    target: DirectAgentTarget
  ) => Promise<{ target: string; removed: boolean; directory: string }>;
  getGenericInstallPrompt: () => Promise<string>;
  getAgentsSnippet: () => Promise<string>;
  openExternal: (url: string) => Promise<void>;
  revealPath: (filePath: string) => Promise<unknown>;
  copyText: (text: string, agentPrompt?: boolean) => Promise<boolean>;
  openQuickCapture: () => Promise<boolean>;
  closeQuickCapture: () => Promise<boolean>;
  updateGlobalShortcut: (accelerator: string) => Promise<ShortcutUpdateResult>;
  setShortcutRecording: (recording: boolean) => Promise<boolean>;
  getDefaultShortcut: () => Promise<string>;
  openAuthLoginWindow: (
    site: 'bilibili' | 'x'
  ) => Promise<{
    cookie_count: number;
    cookies_file: string;
    logged_in: { bilibili: boolean; youtube: boolean; x: boolean; total: number };
  }>;
  mergeCookiesFile: (sourcePath: string) => Promise<{
    imported_count: number;
    cookie_count: number;
    cookies_file: string;
    logged_in: { bilibili: boolean; youtube: boolean; x: boolean; total: number };
  }>;
  clearAuthCookies: () => Promise<boolean>;
  toMediaUrl: (absolutePath: string | null | undefined) => string | null;
  onLibraryChanged: (callback: (payload: { reason: string }) => void) => () => void;
}

declare global {
  interface Window {
    visualbrew: VisualBrewBridge;
  }
}

export {};
