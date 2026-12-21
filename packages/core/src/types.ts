export type CardType = 'video' | 'web' | 'image' | 'prompt';

export type VisualSource = 'diffusion' | 'code_art' | 'design_ui' | 'photo_real' | null;

export const ALL_VISUAL_SOURCES = [
  'diffusion',
  'code_art',
  'design_ui',
  'photo_real',
] as const;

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

export const ALL_COLOR_FAMILIES: readonly ColorFamily[] = [
  'red',
  'orange',
  'yellow',
  'green',
  'cyan',
  'blue',
  'purple',
  'black',
  'white_gray',
] as const;

export type MediaStepName =
  | 'original'
  | 'preview'
  | 'cover'
  | 'storyboard'
  | 'web_capture';

export const ALL_MEDIA_STEPS: readonly MediaStepName[] = [
  'original',
  'preview',
  'cover',
  'storyboard',
  'web_capture',
] as const;

export type MediaStepStatus =
  | 'pending'
  | 'pending_desktop'
  | 'running'
  | 'done'
  | 'failed'
  | 'skipped';

export interface MediaStepRecord {
  status: MediaStepStatus;
  output?: string | null;
  error?: string | null;
  updated_at: string;
  attempts: number;
  /** Wall-clock time of the latest attempt in milliseconds (null while running or never run). */
  duration_ms?: number | null;
}

export interface MediaJob {
  /** A frozen browser crop cannot be regenerated from the page URL. */
  browser_region?: boolean;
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

export interface ConceptReview {
  id: string | null;
  label: string;
  decision: 'kept' | 'rejected';
}

export interface CardFrontmatter {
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
  /** Unconfirmed concept names proposed during light organize; never treated as verified terms. */
  candidate_concepts: string[];
  /** Card-local user edits. Keeping a candidate does not verify a technique. */
  concept_reviews: ConceptReview[];
  user_note: string;
  plain_memory: string;
  /** Agent wall-clock time spent on the latest light organize pass for this card, in milliseconds. */
  organize_elapsed_ms: number | null;
  has_source_prompt: boolean;
  has_vibe_recipe: boolean;
  extra_frontmatter?: Record<string, unknown>;
}

export interface CustomMarkdownSection {
  heading: string;
  content: string;
}

/** Half-open interval on the local original, including for imported clips. */
export interface SegmentDraft {
  start_ms: number;
  end_ms: number;
  note?: string;
  borrow?: string;
  avoid?: string;
  tags?: string[];
}

export interface VideoSegment extends Required<SegmentDraft> {
  id: string;
  card_id: string;
}

export type SegmentChange =
  | { action: 'add'; draft: SegmentDraft }
  | { action: 'edit'; expected: VideoSegment; draft: SegmentDraft }
  | { action: 'delete'; expected: VideoSegment };

export interface SegmentConceptRef {
  id: string;
  zh: string;
  en: string;
  kind: 'standard' | 'descriptive';
  status: 'candidate';
  match_basis: 'explicit_term' | 'alias' | 'plain_cue';
  matched_in: 'tag' | 'note' | 'borrow';
  matched_text: string;
  user_kept: boolean;
}

export type SearchMatchField =
  | 'region'
  | 'concept'
  | 'segment'
  | 'title'
  | 'tag'
  | 'plain_memory'
  | 'user_note'
  | 'mood'
  | 'color'
  | 'source_prompt'
  | 'vibe_recipe'
  | 'timestamps'
  | 'extra';

export type SearchMatchKind =
  | 'exact_term'
  | 'descriptive_term'
  | 'text'
  | 'synonym'
  | 'color'
  | 'tag';

export interface SearchMatchReason {
  field: SearchMatchField;
  kind: SearchMatchKind;
  label: string;
  snippet?: string;
  term_id?: string;
  segment_id?: string | null;
  region_id?: string;
}

export type SegmentMatch = (
  | VideoSegment
  | (Omit<VideoSegment, 'id' | 'end_ms'> & { id: null; end_ms: number | null; code?: string })
) & { range: string; source_range: string | null; concepts?: SegmentConceptRef[] };

export interface CardDocument {
  frontmatter: CardFrontmatter;
  source_prompt: string;
  vibe_recipe: string;
  timestamps: string;
  segments: VideoSegment[];
  custom_sections: CustomMarkdownSection[];
  recipe_hash: string;
  content_hash: string;
}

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

export interface CardRecord {
  card: CardDocument;
  media_job: MediaJob;
  paths: CardMediaPaths;
  recipe_hash: string;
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
  region_matches?: import('./regions.js').RegionMatch[];
}

export interface WebTokens {
  /** CSS pixels, relative to the saved long screenshot, before display scaling. */
  capture?: { width: number; height: number; document_height: number; truncated: boolean };
  style_samples?: Array<{
    selector: string;
    rect: { x: number; y: number; width: number; height: number };
    font_size: string;
    font_weight: string;
    font_family: string;
    color: string;
    background: string;
    radius: string;
    border: string[];
    shadow: string;
    padding: string;
    gap: string;
    columns: string;
  }>;
  url: string;
  final_url: string;
  title: string;
  description: string;
  favicon?: string | null;
  colors: string[];
  background_colors: string[];
  text_colors: string[];
  /** Legacy aggregate of first CSS choices, not a list of rendered fonts. */
  fonts: string[];
  font_samples?: Array<{
    selector: string;
    font_family: string;
    rendered_fonts: string[] | null;
  }>;
  viewport: { width: number; height: number };
  captured_at: string;
  meta?: Record<string, string>;
}

export interface WebCaptureOptions {
  url: string;
  outputScreenshotPath: string;
  outputViewportPath?: string;
  outputTokensPath: string;
  timeoutMs?: number;
}

export interface WebCaptureResult {
  screenshotPath: string;
  viewportScreenshotPath?: string;
  tokensPath: string;
  tokens: WebTokens;
}

export interface WebCaptureProvider {
  readonly name: string;
  capture(options: WebCaptureOptions): Promise<WebCaptureResult>;
}

export interface VisualBrewLibraryConfig {
  version: 1;
  shortcut: string;
  video_quality: 'best' | '1080p' | '720p';
  http_bridge_port: number;
  theme: 'dark' | 'light';
  yt_dlp_cookies_browser?: 'none' | 'chrome' | 'edge' | 'firefox' | 'brave';
  yt_dlp_cookies_file?: string | null;
}

export interface GlobalVisualBrewConfig {
  activeLibraryPath: string;
}

export interface AddCardInput {
  browser_capture?: import('./browser-capture.js').BrowserCapture;
  region_png?: Uint8Array;
  input?: string;
  type?: CardType;
  visual_source?: VisualSource;
  title?: string;
  source_url?: string | null;
  source_file?: string | null;
  source_platform?: SourcePlatform;
  video_mode?: VideoMode;
  clip_range?: string | null;
  user_note?: string;
  plain_memory?: string;
  source_prompt?: string;
  vibe_recipe?: string;
  timestamps?: string;
  tags?: string[];
  mood?: string[];
  status?: CardStatus;
  /** Whether to immediately run local media steps during add (default: false for instant ID return, or true when requested). */
  processMediaNow?: boolean;
}

export interface EnrichCardPatch {
  title?: string;
  visual_source?: VisualSource;
  tags?: string[];
  mood?: string[];
  candidate_concepts?: string[];
  plain_memory?: string;
  vibe_recipe?: string;
  timestamps?: string;
  status?: CardStatus;
  dominant_colors?: string[];
  color_families?: ColorFamily[];
  duration_sec?: number | null;
  organize_elapsed_ms?: number | null;
}

export interface EnrichOptions {
  expectedRecipeHash?: string;
  expectedRevision?: number;
  /**
   * Append the submitted `timestamps` lines to the existing notes instead of replacing them.
   * Existing lines are never rewritten or removed, and duplicate lines are skipped.
   */
  appendTimestamps?: boolean;
}

export interface UpdateCardPatch {
  title?: string;
  type?: CardType;
  visual_source?: VisualSource;
  video_mode?: VideoMode;
  clip_range?: string | null;
  status?: CardStatus;
  source_url?: string | null;
  source_platform?: SourcePlatform;
  duration_sec?: number | null;
  dominant_colors?: string[];
  color_families?: ColorFamily[];
  tags?: string[];
  mood?: string[];
  candidate_concepts?: string[];
  user_note?: string;
  plain_memory?: string;
  source_prompt?: string;
  vibe_recipe?: string;
  timestamps?: string;
  attach_file?: string;
}

export interface UpdateOptions {
  expectedRevision?: number;
  expectedRecipeHash?: string;
  /**
   * Optional baseline values for fields being patched.
   * Only keys present in BOTH `patch` and `expectedFields` are checked against
   * the latest disk card so concurrent edits to disjoint fields merge safely,
   * while same-field concurrent edits raise VisualBrewConflictError.
   */
  expectedFields?: Partial<UpdateCardPatch>;
}

export interface SearchOptions {
  q?: string;
  type?: CardType;
  visual_source?: Exclude<VisualSource, null>;
  video_mode?: Exclude<VideoMode, null>;
  status?: CardStatus;
  color?: string;
  tag?: string;
  platform?: SourcePlatform;
  sort?: 'relevance' | 'updated_desc' | 'created_desc' | 'created_asc' | 'title_asc';
  limit?: number;
  offset?: number;
  skipSync?: boolean;
}

export interface ProcessMediaOptions {
  cardId?: string;
  steps?: MediaStepName[];
  force?: boolean;
  includePendingDesktop?: boolean;
}

export interface ProcessMediaResult {
  processed: Array<{
    card_id: string;
    executed_steps: MediaStepName[];
    skipped_steps: MediaStepName[];
    failed_steps: Array<{ step: MediaStepName; error: string }>;
    media_job: MediaJob;
  }>;
}

export interface SyncIndexOptions {
  full?: boolean;
  /** Skip incremental scan if a sync completed within this window (ms). */
  minIntervalMs?: number;
}

export interface SyncIndexResult {
  mode: 'incremental' | 'full';
  indexed: number;
  updated: number;
  removed: number;
  total: number;
  duration_ms: number;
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

export class VisualBrewError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'VisualBrewError';
    this.code = code;
    this.details = details;
  }

  toJSON(): Record<string, unknown> {
    return {
      error: true,
      code: this.code,
      message: this.message,
      ...(this.details ? { details: this.details } : {}),
    };
  }
}

export class VisualBrewNotFoundError extends VisualBrewError {
  constructor(cardId: string) {
    super('NOT_FOUND', `Card not found: ${cardId}`, { card_id: cardId });
    this.name = 'VisualBrewNotFoundError';
  }
}

export class VisualBrewConflictError extends VisualBrewError {
  readonly cardId: string;
  readonly expectedRecipeHash?: string;
  readonly actualRecipeHash: string;
  readonly expectedRevision?: number;
  readonly actualRevision: number;
  readonly conflictingFields: string[];
  readonly latestCard: CardDocument;

  constructor(params: {
    cardId: string;
    message: string;
    expectedRecipeHash?: string;
    actualRecipeHash: string;
    expectedRevision?: number;
    actualRevision: number;
    conflictingFields?: string[];
    latestCard: CardDocument;
  }) {
    super('CONFLICT', params.message, {
      card_id: params.cardId,
      expected_recipe_hash: params.expectedRecipeHash ?? null,
      actual_recipe_hash: params.actualRecipeHash,
      expected_revision: params.expectedRevision ?? null,
      actual_revision: params.actualRevision,
      conflicting_fields: params.conflictingFields ?? [],
      latest_vibe_recipe: params.latestCard.vibe_recipe,
      latest_revision: params.actualRevision,
    });
    this.name = 'VisualBrewConflictError';
    this.cardId = params.cardId;
    this.expectedRecipeHash = params.expectedRecipeHash;
    this.actualRecipeHash = params.actualRecipeHash;
    this.expectedRevision = params.expectedRevision;
    this.actualRevision = params.actualRevision;
    this.conflictingFields = params.conflictingFields ?? [];
    this.latestCard = params.latestCard;
  }
}

export class VisualBrewLockError extends VisualBrewError {
  constructor(cardId: string, message?: string) {
    super('LOCK_TIMEOUT', message ?? `Failed to acquire lock for card: ${cardId}`, {
      card_id: cardId,
    });
    this.name = 'VisualBrewLockError';
  }
}
