import React from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Clock,
  Copy,
  ExternalLink,
  FileImage,
  FolderOpen,
  ImagePlus,
  LayoutGrid,
  Monitor,
  Palette,
  Play,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CardDetailRecord,
  CardStatus,
  MediaStepName,
  VisualSource,
} from '../types/electron';
import {
  MEDIA_STATUS_STYLES,
  MEDIA_STEP_LABELS,
  VISUAL_SOURCE_OPTIONS,
  buildBreakdownAgentPrompt,
  buildReferenceAgentPrompt,
  buildReorganizeCardPrompt,
  formatPlaybackTime,
  parseRangeSeconds,
} from '../lib/constants';

interface CardDetailModalProps {
  cardId: string;
  onClose: () => void;
  onChanged: () => void;
  onToast: (msg: string) => void;
}

interface EditableSnapshot {
  title: string;
  status: CardStatus;
  visual_source: VisualSource;
  user_note: string;
  plain_memory: string;
  tags: string[];
  candidate_concepts: string[];
  source_prompt: string;
  vibe_recipe: string;
  timestamps: string;
  recipe_hash: string;
}

const FIELD_LABELS: Record<string, string> = {
  title: '标题',
  status: '状态',
  visual_source: '生成方式',
  user_note: '我的备注',
  plain_memory: '大白话记忆词',
  tags: '标签',
  candidate_concepts: '候选概念',
  source_prompt: '原作者提示词',
  vibe_recipe: 'AI 风格配方',
  timestamps: '亮点时间点',
};

function parseTagsInput(raw: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(/[,，]/)) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function sameStringArray(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function snapshotFromRecord(rec: CardDetailRecord): EditableSnapshot {
  const fm = rec.card.frontmatter;
  return {
    title: fm.title.trim(),
    status: fm.status,
    visual_source: fm.visual_source ?? null,
    user_note: fm.user_note.trim(),
    plain_memory: fm.plain_memory.trim(),
    tags: [...fm.tags],
    candidate_concepts: [...fm.candidate_concepts],
    source_prompt: rec.card.source_prompt.trim(),
    vibe_recipe: rec.card.vibe_recipe.trim(),
    timestamps: rec.card.timestamps.trim(),
    recipe_hash: rec.card.recipe_hash,
  };
}

function parseConflictError(err: unknown): {
  conflicting_fields: string[];
  actual_revision?: number;
} | null {
  const msg = err instanceof Error ? err.message : String(err);
  const idx = msg.indexOf('VB_CONFLICT:');
  if (idx === -1) return null;
  try {
    const parsed = JSON.parse(msg.slice(idx + 'VB_CONFLICT:'.length)) as {
      conflicting_fields?: string[];
      actual_revision?: number;
    };
    return {
      conflicting_fields: Array.isArray(parsed.conflicting_fields)
        ? parsed.conflicting_fields
        : [],
      actual_revision: parsed.actual_revision,
    };
  } catch {
    return { conflicting_fields: [] };
  }
}

type VisualTab = 'player' | 'storyboard' | 'web_cover' | 'web_full' | 'web_tokens';

interface TimestampChip {
  code: string;
  seconds: number;
  note: string;
}

const TIMECODE_PATTERN = /(\d{1,3}):([0-5]\d)(?::([0-5]\d))?(?:\.(\d{1,3}))?/g;

/** 把 timestamps 文本按行解析为可点击的时间码芯片（每行取第一个 MM:SS(.ms) / HH:MM:SS(.ms)） */
function parseTimestampChips(raw: string): TimestampChip[] {
  const chips: TimestampChip[] = [];
  for (const line of raw.split(/\r?\n/)) {
    TIMECODE_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TIMECODE_PATTERN.exec(line)) !== null) {
      const before = line[match.index - 1];
      const after = line[match.index + match[0].length];
      // 跳过嵌在更长数字串里的片段（如 1920:1080）
      if ((before && /[\d:]/.test(before)) || (after && /[\d:]/.test(after))) {
        continue;
      }
      const hasHours = match[3] !== undefined;
      const hours = hasHours ? Number(match[1]) : 0;
      const minutes = Number(hasHours ? match[2] : match[1]);
      const seconds = Number(hasHours ? match[3] : match[2]);
      const fraction = match[4] ? Number(`0.${match[4]}`) : 0;
      const beforeText = line.slice(0, match.index).replace(/`+\s*$/, '');
      const afterText = line.slice(match.index + match[0].length).replace(/^\s*`+/, '');
      const note = `${beforeText} ${afterText}`
        .replace(/^\s*(?:[-*+•]|\d+[.)、])\s*/, '')
        .replace(/^[\s:：\-–—·|>]+/, '')
        .trim();
      chips.push({
        code: match[0],
        seconds: hours * 3600 + minutes * 60 + seconds + fraction,
        note,
      });
      break;
    }
  }
  return chips;
}

function visualTabClass(active: boolean): string {
  return `px-2.5 py-1 rounded-md text-xs flex items-center gap-1.5 cursor-pointer transition-colors ${
    active
      ? 'bg-violet-500/15 text-violet-700 dark:text-violet-200 border border-violet-500/35'
      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
  }`;
}

export const CardDetailModal: React.FC<CardDetailModalProps> = ({
  cardId,
  onClose,
  onChanged,
  onToast,
}) => {
  const [record, setRecord] = React.useState<CardDetailRecord | null>(null);
  const [baseline, setBaseline] = React.useState<EditableSnapshot | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [processing, setProcessing] = React.useState(false);
  const [conflictFields, setConflictFields] = React.useState<string[] | null>(null);
  const [externalNotice, setExternalNotice] = React.useState<string | null>(null);

  const [visualTab, setVisualTab] = React.useState<VisualTab>('player');
  const [recipeTab, setRecipeTab] = React.useState<'recipe' | 'source_prompt'>('recipe');

  const [title, setTitle] = React.useState('');
  const [status, setStatus] = React.useState<CardStatus>('inbox');
  const [visualSource, setVisualSource] = React.useState<VisualSource>(null);
  const [userNote, setUserNote] = React.useState('');
  const [plainMemory, setPlainMemory] = React.useState('');
  const [tagsText, setTagsText] = React.useState('');
  const [conceptsText, setConceptsText] = React.useState('');
  const [sourcePrompt, setSourcePrompt] = React.useState('');
  const [vibeRecipe, setVibeRecipe] = React.useState('');
  const [timestamps, setTimestamps] = React.useState('');

  const [breakdownScope, setBreakdownScope] = React.useState<'whole' | 'range'>('whole');
  const [rangeStart, setRangeStart] = React.useState('');
  const [rangeEnd, setRangeEnd] = React.useState('');

  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);

  const applyFullRecord = React.useCallback((rec: CardDetailRecord) => {
    const fm = rec.card.frontmatter;
    setRecord(rec);
    setBaseline(snapshotFromRecord(rec));
    setTitle(fm.title);
    setStatus(fm.status);
    setVisualSource(fm.visual_source ?? null);
    setUserNote(fm.user_note);
    setPlainMemory(fm.plain_memory);
    setTagsText(fm.tags.join(', '));
    setConceptsText(fm.candidate_concepts.join(', '));
    setSourcePrompt(rec.card.source_prompt);
    setVibeRecipe(rec.card.vibe_recipe);
    setTimestamps(rec.card.timestamps);
    setConflictFields(null);
    setExternalNotice(null);
    if (!rec.card.vibe_recipe && rec.card.source_prompt) {
      setRecipeTab('source_prompt');
    }
  }, []);

  const loadDetail = React.useCallback(async () => {
    setLoading(true);
    try {
      const rec = await window.visualbrew.getCard(cardId);
      applyFullRecord(rec);
    } finally {
      setLoading(false);
    }
  }, [cardId, applyFullRecord]);

  React.useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const dirtyDiff = React.useMemo(() => {
    const patch: Record<string, unknown> = {};
    const expectedFields: Record<string, unknown> = {};
    if (!baseline) {
      return { patch, expectedFields, dirtyKeys: [] as string[] };
    }

    if (title.trim() !== baseline.title) {
      patch.title = title.trim();
      expectedFields.title = baseline.title;
    }
    if (status !== baseline.status) {
      patch.status = status;
      expectedFields.status = baseline.status;
    }
    if (visualSource !== baseline.visual_source) {
      patch.visual_source = visualSource;
      expectedFields.visual_source = baseline.visual_source;
    }
    if (userNote.trim() !== baseline.user_note) {
      patch.user_note = userNote.trim();
      expectedFields.user_note = baseline.user_note;
    }
    if (plainMemory.trim() !== baseline.plain_memory) {
      patch.plain_memory = plainMemory.trim();
      expectedFields.plain_memory = baseline.plain_memory;
    }
    const parsedTags = parseTagsInput(tagsText);
    if (!sameStringArray(parsedTags, baseline.tags)) {
      patch.tags = parsedTags;
      expectedFields.tags = baseline.tags;
    }
    const parsedConcepts = parseTagsInput(conceptsText);
    if (!sameStringArray(parsedConcepts, baseline.candidate_concepts)) {
      patch.candidate_concepts = parsedConcepts;
      expectedFields.candidate_concepts = baseline.candidate_concepts;
    }
    if (sourcePrompt.trim() !== baseline.source_prompt) {
      patch.source_prompt = sourcePrompt.trim();
      expectedFields.source_prompt = baseline.source_prompt;
    }
    if (vibeRecipe.trim() !== baseline.vibe_recipe) {
      patch.vibe_recipe = vibeRecipe.trim();
      expectedFields.vibe_recipe = baseline.vibe_recipe;
    }
    if (timestamps.trim() !== baseline.timestamps) {
      patch.timestamps = timestamps.trim();
      expectedFields.timestamps = baseline.timestamps;
    }

    return { patch, expectedFields, dirtyKeys: Object.keys(patch) };
  }, [
    baseline,
    title,
    status,
    visualSource,
    userNote,
    plainMemory,
    tagsText,
    conceptsText,
    sourcePrompt,
    vibeRecipe,
    timestamps,
  ]);

  const dirty = dirtyDiff.dirtyKeys.length > 0;

  // Keep a ref to latest local draft/baseline so background library changes can merge untouched fields cleanly
  const liveStateRef = React.useRef({
    baseline,
    dirtyKeys: dirtyDiff.dirtyKeys,
  });
  liveStateRef.current = { baseline, dirtyKeys: dirtyDiff.dirtyKeys };

  React.useEffect(() => {
    return window.visualbrew.onLibraryChanged(() => {
      void (async () => {
        try {
          const latest = await window.visualbrew.getCard(cardId);
          const { baseline: prevBase, dirtyKeys } = liveStateRef.current;
          if (!prevBase) return;
          const nextSnap = snapshotFromRecord(latest);
          const dirtySet = new Set(dirtyKeys);
          const mergedBase: EditableSnapshot = { ...prevBase };
          const externallyTouchedDirty: string[] = [];

          setRecord(latest);

          if (!dirtySet.has('title')) {
            setTitle(latest.card.frontmatter.title);
            mergedBase.title = nextSnap.title;
          } else if (nextSnap.title !== prevBase.title) {
            externallyTouchedDirty.push('title');
          }

          if (!dirtySet.has('status')) {
            setStatus(latest.card.frontmatter.status);
            mergedBase.status = nextSnap.status;
          } else if (nextSnap.status !== prevBase.status) {
            externallyTouchedDirty.push('status');
          }

          if (!dirtySet.has('visual_source')) {
            setVisualSource(latest.card.frontmatter.visual_source ?? null);
            mergedBase.visual_source = nextSnap.visual_source;
          } else if (nextSnap.visual_source !== prevBase.visual_source) {
            externallyTouchedDirty.push('visual_source');
          }

          if (!dirtySet.has('user_note')) {
            setUserNote(latest.card.frontmatter.user_note);
            mergedBase.user_note = nextSnap.user_note;
          } else if (nextSnap.user_note !== prevBase.user_note) {
            externallyTouchedDirty.push('user_note');
          }

          if (!dirtySet.has('plain_memory')) {
            setPlainMemory(latest.card.frontmatter.plain_memory);
            mergedBase.plain_memory = nextSnap.plain_memory;
          } else if (nextSnap.plain_memory !== prevBase.plain_memory) {
            externallyTouchedDirty.push('plain_memory');
          }

          if (!dirtySet.has('tags')) {
            setTagsText(latest.card.frontmatter.tags.join(', '));
            mergedBase.tags = nextSnap.tags;
          } else if (!sameStringArray(nextSnap.tags, prevBase.tags)) {
            externallyTouchedDirty.push('tags');
          }

          if (!dirtySet.has('candidate_concepts')) {
            setConceptsText(
              latest.card.frontmatter.candidate_concepts.join(', ')
            );
            mergedBase.candidate_concepts = nextSnap.candidate_concepts;
          } else if (
            !sameStringArray(
              nextSnap.candidate_concepts,
              prevBase.candidate_concepts
            )
          ) {
            externallyTouchedDirty.push('candidate_concepts');
          }

          if (!dirtySet.has('source_prompt')) {
            setSourcePrompt(latest.card.source_prompt);
            mergedBase.source_prompt = nextSnap.source_prompt;
          } else if (nextSnap.source_prompt !== prevBase.source_prompt) {
            externallyTouchedDirty.push('source_prompt');
          }

          if (!dirtySet.has('vibe_recipe')) {
            setVibeRecipe(latest.card.vibe_recipe);
            mergedBase.vibe_recipe = nextSnap.vibe_recipe;
            mergedBase.recipe_hash = nextSnap.recipe_hash;
          } else if (nextSnap.vibe_recipe !== prevBase.vibe_recipe) {
            externallyTouchedDirty.push('vibe_recipe');
          }

          if (!dirtySet.has('timestamps')) {
            setTimestamps(latest.card.timestamps);
            mergedBase.timestamps = nextSnap.timestamps;
          } else if (nextSnap.timestamps !== prevBase.timestamps) {
            externallyTouchedDirty.push('timestamps');
          }

          setBaseline(mergedBase);
          if (externallyTouchedDirty.length > 0) {
            const labels = externallyTouchedDirty.map((k) => FIELD_LABELS[k] ?? k).join('、');
            setExternalNotice(
              `后台已更新此卡片的「${labels}」，已保留你当前正在编辑的草稿；保存前可先核对或重载最新内容。`
            );
          }
        } catch {
          // Card may have been deleted externally; ignore silently
        }
      })();
    });
  }, [cardId]);

  const copyWithFeedback = async (key: string, text: string, toastMsg: string) => {
    await window.visualbrew.copyText(text);
    setCopiedId(key);
    onToast(toastMsg);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handleSave = async (forceOverwrite = false) => {
    if (!record || !baseline || dirtyDiff.dirtyKeys.length === 0) return;
    setSaving(true);
    try {
      const options: Record<string, unknown> = {};
      if (!forceOverwrite) {
        options.expectedFields = dirtyDiff.expectedFields;
        if ('vibe_recipe' in dirtyDiff.patch) {
          options.expectedRecipeHash = baseline.recipe_hash;
        }
      }

      const updated = await window.visualbrew.updateCard(
        cardId,
        dirtyDiff.patch,
        options
      );
      const mergedRec: CardDetailRecord = {
        ...record,
        ...updated,
        web_tokens_data: record.web_tokens_data,
      };
      applyFullRecord(mergedRec);
      onChanged();
      onToast(
        forceOverwrite
          ? '已仅覆盖你修改的字段并同步最新内容'
          : '已局部保存到 card.md 并同步索引'
      );
    } catch (err) {
      const conflict = parseConflictError(err);
      if (conflict) {
        setConflictFields(
          conflict.conflicting_fields.length > 0
            ? conflict.conflicting_fields
            : dirtyDiff.dirtyKeys
        );
        onToast('检测到后台同步修改了同一字段，请先处理冲突');
      } else {
        onToast(`保存失败：${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAddTimestamp = () => {
    const sec = videoRef.current?.currentTime ?? 0;
    const label = formatPlaybackTime(sec);
    const next = timestamps.trim()
      ? `${timestamps.trim()}\n- \`${label}\` 亮点备注`
      : `- \`${label}\` 亮点备注`;
    setTimestamps(next);
    onToast(`已打点 ${label}，记得点击保存`);
  };

  const useCurrentTime = (setTime: (value: string) => void) => {
    const video = videoRef.current;
    if (!video || video.readyState < 1) {
      onToast('请先打开播放器，等待视频加载');
      return;
    }
    setTime(formatPlaybackTime(video.currentTime));
  };

  const handleCopyBreakdownPrompt = () => {
    if (!record) return;
    const cardType = record.card.frontmatter.type;
    let range: string | null = null;
    if (cardType === 'video' && breakdownScope === 'range') {
      const start = parseRangeSeconds(rangeStart);
      const end = parseRangeSeconds(rangeEnd);
      if (start === null || end === null || end <= start) {
        onToast('请填写有效时间（如 00:03.125），结束需晚于开始');
        return;
      }
      const duration = record.paths.original && videoRef.current?.duration;
      if (typeof duration === 'number' && Number.isFinite(duration) && end > duration) {
        onToast('结束时间超过了当前视频时长');
        return;
      }
      range = `${rangeStart.trim()}-${rangeEnd.trim()}`;
    }
    void copyWithFeedback(
      'agent-breakdown',
      buildBreakdownAgentPrompt(
        record.card.frontmatter.id,
        title,
        cardType,
        range
      ),
      range
        ? `已复制「拆解 ${range}」指令，发给 Agent 即可按需拆解`
        : '已复制「拆解整条」指令，发给 Agent 即可按需拆解'
    );
  };

  const timestampChips = React.useMemo(() => parseTimestampChips(timestamps), [timestamps]);

  // 播放器尚未挂载（例如正停在分镜 Tab）时先记下目标秒数，切回播放器后再定位
  const pendingSeekRef = React.useRef<number | null>(null);

  const seekVideo = React.useCallback((video: HTMLVideoElement, seconds: number) => {
    const apply = () => {
      const max = Number.isFinite(video.duration) ? video.duration : seconds;
      video.currentTime = Math.max(0, Math.min(seconds, max));
    };
    if (video.readyState >= 1) {
      apply();
    } else {
      video.addEventListener('loadedmetadata', apply, { once: true });
    }
  }, []);

  const handleJumpToTimestamp = (chip: TimestampChip) => {
    if (!record?.paths.original && !record?.paths.preview) {
      onToast('视频文件尚未下载完成，暂时无法跳转');
      return;
    }
    const video = videoRef.current;
    if (video) {
      seekVideo(video, chip.seconds);
      onToast(`已跳转到 ${chip.code}`);
    } else {
      pendingSeekRef.current = chip.seconds;
      setVisualTab('player');
      onToast(`已切回播放器并跳转到 ${chip.code}`);
    }
  };

  React.useEffect(() => {
    if (visualTab !== 'player') return;
    const pending = pendingSeekRef.current;
    const video = videoRef.current;
    if (pending === null || !video) return;
    pendingSeekRef.current = null;
    seekVideo(video, pending);
  }, [visualTab, seekVideo]);

  const handleRetryMedia = async (step?: MediaStepName) => {
    setProcessing(true);
    try {
      await window.visualbrew.processMedia({
        cardId,
        ...(step ? { steps: [step], force: true } : {}),
      });
      await loadDetail();
      onChanged();
      onToast('媒体处理任务已完成刷新');
    } catch (err) {
      onToast(`媒体处理出错：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setProcessing(false);
    }
  };

  const handleAttachImage = async () => {
    const file = await window.visualbrew.chooseFile('image');
    if (!file) return;
    await window.visualbrew.updateCard(cardId, { attach_file: file });
    onToast('已挂接参考图，正在生成封面与色板...');
    setTimeout(() => {
      void loadDetail();
      onChanged();
    }, 900);
  };

  const handleMoveBackToInbox = async () => {
    setSaving(true);
    try {
      const updated = await window.visualbrew.updateCard(cardId, {
        status: 'inbox',
      });
      setRecord((prev) => (prev ? { ...prev, ...updated } : updated));
      setStatus('inbox');
      setBaseline((prev) => (prev ? { ...prev, status: 'inbox' } : prev));
      onChanged();
      onToast('已退回收件箱 (Inbox)，下次整理收件箱时会重新轻整理此卡');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm('确定删除这张参考卡及其本地文件吗？')) return;
    await window.visualbrew.removeCard(cardId);
    onChanged();
    onToast('参考卡已删除');
    onClose();
  };

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (loading || !record) {
    return (
      <div className="fixed inset-0 z-50 bg-black/50 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center">
        <div className="text-sm text-zinc-200">正在读取参考卡...</div>
      </div>
    );
  }

  const fm = record.card.frontmatter;
  const originalUrl = window.visualbrew.toMediaUrl(record.paths.original);
  const previewUrl = window.visualbrew.toMediaUrl(record.paths.preview);
  const coverUrl = window.visualbrew.toMediaUrl(record.paths.cover);
  const storyboardUrl = window.visualbrew.toMediaUrl(record.paths.storyboard);
  const webTokens = record.web_tokens_data;
  // 网页卡默认沿用原有观感：优先「全页长图」，没有长图时回落到「首屏预览」
  const webTab: VisualTab =
    visualTab === 'web_cover' || visualTab === 'web_full' || visualTab === 'web_tokens'
      ? visualTab
      : originalUrl
        ? 'web_full'
        : 'web_cover';

  const activeSteps = (
    Object.entries(record.media_job.steps) as Array<
      [MediaStepName, CardDetailRecord['media_job']['steps'][MediaStepName]]
    >
  ).filter(([, s]) => s.status !== 'skipped');

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/45 dark:bg-black/80 backdrop-blur-sm flex items-center justify-center p-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[1220px] h-[88vh] rounded-2xl bg-white dark:bg-[#101017] border border-zinc-200 dark:border-white/[0.09] shadow-2xl overflow-hidden flex flex-col"
      >
        {/* Modal Header */}
        <div className="h-13 px-5 border-b border-zinc-200/80 dark:border-white/[0.07] bg-zinc-50 dark:bg-[#0D0D13] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span className="px-2 py-0.5 rounded-md bg-zinc-200/80 dark:bg-white/[0.06] text-[11px] font-mono uppercase text-zinc-700 dark:text-zinc-300">
              {fm.type}
              {fm.video_mode ? `:${fm.video_mode}` : ''}
            </span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="flex-1 min-w-0 bg-transparent text-[15px] font-semibold text-zinc-900 dark:text-zinc-100 outline-none focus:bg-white dark:focus:bg-white/[0.04] px-2 py-1 rounded"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              value={visualSource ?? ''}
              onChange={(e) =>
                setVisualSource((e.target.value || null) as VisualSource)
              }
              title="图像生成 / 制作方式分类"
              className="h-8 px-2.5 rounded-lg bg-white dark:bg-[#171722] border border-zinc-200 dark:border-white/[0.08] text-xs text-zinc-700 dark:text-zinc-200 outline-none"
            >
              <option value="">未分生成方式</option>
              {VISUAL_SOURCE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as CardStatus)}
              title="已整理 = 可查找，不要求有配方"
              className="h-8 px-2.5 rounded-lg bg-white dark:bg-[#171722] border border-zinc-200 dark:border-white/[0.08] text-xs text-zinc-700 dark:text-zinc-200 outline-none"
            >
              <option value="inbox">Inbox 待整理</option>
              <option value="ready">Ready 已整理</option>
              <option value="archived">Archived 已归档</option>
            </select>

            {fm.source_url && (
              <button
                onClick={() => window.visualbrew.openExternal(fm.source_url!)}
                title="在浏览器中打开原链接"
                className="h-8 px-2.5 rounded-lg bg-white dark:bg-white/[0.04] hover:bg-zinc-100 dark:hover:bg-white/[0.09] border border-zinc-200 dark:border-white/[0.07] text-xs text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>原链接</span>
              </button>
            )}

            <button
              onClick={() => void handleSave(false)}
              disabled={!dirty || saving}
              className={`h-8 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-all ${
                dirty
                  ? 'bg-violet-600 hover:bg-violet-500 text-white cursor-pointer'
                  : 'bg-zinc-200/70 dark:bg-white/[0.04] text-zinc-500 cursor-default'
              }`}
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? '保存中...' : dirty ? '保存修改' : '已同步'}</span>
            </button>

            <button
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-zinc-200/70 dark:hover:bg-white/[0.08] text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Concurrent Edit Conflict / Background Update Banner */}
        {(conflictFields || externalNotice) && (
          <div className="px-5 py-2.5 border-b border-amber-300/80 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-950/40 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2 text-xs text-amber-900 dark:text-amber-200 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="truncate">
                {conflictFields
                  ? `保存冲突：后台 Agent 或外部进程已同时修改了「${conflictFields
                      .map((k) => FIELD_LABELS[k] ?? k)
                      .join('、')}」，未做静默覆盖。`
                  : externalNotice}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => void loadDetail()}
                disabled={saving}
                className="h-7 px-2.5 rounded-md bg-white dark:bg-white/[0.08] hover:bg-amber-100 dark:hover:bg-white/[0.14] border border-amber-300 dark:border-amber-500/30 text-[11px] font-medium text-amber-900 dark:text-amber-100 cursor-pointer"
              >
                重载最新内容
              </button>
              {conflictFields && (
                <button
                  onClick={() => void handleSave(true)}
                  disabled={saving}
                  className="h-7 px-2.5 rounded-md bg-amber-600 hover:bg-amber-500 text-[11px] font-medium text-white cursor-pointer"
                >
                  仍覆盖冲突字段
                </button>
              )}
            </div>
          </div>
        )}

        {/* Two-Column Body: Left Visual | Right Recipe */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12">
          {/* LEFT COLUMN: Visual Body */}
          <div className="lg:col-span-7 border-r border-zinc-200/80 dark:border-white/[0.06] flex flex-col min-h-0 bg-zinc-100/70 dark:bg-[#0A0A0F]">
            {/* Visual Sub-Toolbar */}
            <div className="px-4 py-2.5 border-b border-zinc-200/70 dark:border-white/[0.05] flex items-center justify-between gap-2 bg-white/70 dark:bg-transparent">
              <div className="flex items-center gap-1.5">
                {fm.type === 'video' && (
                  <>
                    <button
                      onClick={() => setVisualTab('player')}
                      className={visualTabClass(visualTab === 'player')}
                    >
                      <Play className="w-3 h-3" />
                      视频播放
                    </button>
                    <button
                      onClick={() => setVisualTab('storyboard')}
                      className={visualTabClass(visualTab === 'storyboard')}
                    >
                      <LayoutGrid className="w-3 h-3" />
                      分镜故事板
                    </button>
                  </>
                )}

                {fm.type === 'web' && (
                  <>
                    <button
                      onClick={() => setVisualTab('web_cover')}
                      className={visualTabClass(webTab === 'web_cover')}
                      title="首屏封面（derived/cover.webp）"
                    >
                      <Monitor className="w-3 h-3" />
                      首屏预览
                    </button>
                    <button
                      onClick={() => setVisualTab('web_full')}
                      className={visualTabClass(webTab === 'web_full')}
                      title="全页高清长图（media/original.png）"
                    >
                      <FileImage className="w-3 h-3" />
                      全页长图
                    </button>
                    <button
                      onClick={() => setVisualTab('web_tokens')}
                      className={visualTabClass(webTab === 'web_tokens')}
                    >
                      <Palette className="w-3 h-3" />
                      色值与字体
                    </button>
                  </>
                )}

                {(fm.type === 'prompt' || fm.type === 'image') && (
                  <button
                    onClick={handleAttachImage}
                    className="px-2.5 py-1 rounded-md text-xs bg-white dark:bg-white/[0.05] hover:bg-zinc-100 dark:hover:bg-white/[0.1] text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-white/[0.08] flex items-center gap-1.5 cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                    <span>{originalUrl ? '更换参考图' : '补挂参考图'}</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {fm.type === 'video' &&
                  visualTab === 'player' &&
                  (originalUrl || previewUrl) && (
                    <button
                      onClick={handleAddTimestamp}
                      className="px-2.5 py-1 rounded-md text-xs bg-violet-500/15 hover:bg-violet-500/25 text-violet-700 dark:text-violet-200 border border-violet-500/30 flex items-center gap-1 cursor-pointer"
                    >
                      <Clock className="w-3 h-3" />
                      <span>打亮点时间戳</span>
                    </button>
                  )}
                <button
                  onClick={() => window.visualbrew.revealPath(record.paths.itemDir)}
                  className="px-2 py-1 rounded-md text-xs text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 hover:bg-zinc-200/60 dark:hover:bg-white/[0.05] flex items-center gap-1 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>打开文件夹</span>
                </button>
              </div>
            </div>

            {/* Visual Stage */}
            <div className="flex-1 overflow-y-auto p-4 flex items-center justify-center">
              {fm.type === 'video' && visualTab === 'player' ? (
                originalUrl || previewUrl ? (
                  <video
                    ref={videoRef}
                    src={originalUrl || previewUrl || undefined}
                    controls
                    className="max-h-full max-w-full rounded-xl border border-black/10 dark:border-white/[0.08] bg-black"
                  />
                ) : (
                  <div className="text-center space-y-2 text-zinc-500 text-xs">
                    <div>视频文件尚未下载完成</div>
                    {fm.clip_range && (
                      <div className="font-mono text-violet-600 dark:text-violet-300">
                        目标切片区间：{fm.clip_range}
                      </div>
                    )}
                  </div>
                )
              ) : fm.type === 'video' && visualTab === 'storyboard' ? (
                storyboardUrl ? (
                  <img
                    src={storyboardUrl}
                    alt="Storyboard"
                    className="w-full h-auto rounded-xl border border-black/10 dark:border-white/[0.08]"
                  />
                ) : (
                  <div className="text-xs text-zinc-500">
                    尚未生成分镜故事板（storyboard.jpg）
                  </div>
                )
              ) : fm.type === 'web' && webTab === 'web_cover' ? (
                coverUrl ? (
                  <div className="w-full h-full overflow-y-auto flex items-start justify-center">
                    <img
                      src={coverUrl}
                      alt={`${fm.title} 首屏预览`}
                      className="my-auto max-w-full h-auto rounded-xl border border-black/10 dark:border-white/[0.08] shadow-sm"
                    />
                  </div>
                ) : (
                  <div className="text-xs text-zinc-500">
                    尚未生成首屏封面（derived/cover.webp），可点击下方「补做缺失媒体」
                  </div>
                )
              ) : fm.type === 'web' && webTab === 'web_full' ? (
                originalUrl ? (
                  <div className="w-full h-full overflow-y-auto flex items-start justify-center">
                    <img
                      src={originalUrl}
                      alt={`${fm.title} 全页长图`}
                      className="max-w-full h-auto rounded-xl border border-black/10 dark:border-white/[0.08] shadow-sm"
                    />
                  </div>
                ) : (
                  <div className="text-xs text-zinc-500">
                    尚未抓取到全页长图（media/original.png），可点击下方「补做缺失媒体」
                  </div>
                )
              ) : fm.type === 'web' && webTab === 'web_tokens' ? (
                webTokens ? (
                  <div className="w-full h-full overflow-y-auto space-y-5 p-2 self-start">
                    <div>
                      <div className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase mb-2">
                        页面元信息
                      </div>
                      <div className="p-3 rounded-xl bg-white dark:bg-white/[0.03] border border-zinc-200 dark:border-white/[0.06] space-y-1 text-xs">
                        <div className="text-zinc-900 dark:text-zinc-100 font-medium">
                          {webTokens.title}
                        </div>
                        <div className="text-zinc-500 dark:text-zinc-400 font-mono break-all">
                          {webTokens.final_url}
                        </div>
                        {webTokens.description && (
                          <div className="text-zinc-600 dark:text-zinc-400 pt-1">
                            {webTokens.description}
                          </div>
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase mb-2">
                        真实 CSS 色值 ({webTokens.colors.length})
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {webTokens.colors.map((hex) => (
                          <button
                            key={hex}
                            onClick={() =>
                              copyWithFeedback(hex, hex, `已复制色值 ${hex}`)
                            }
                            className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-white/[0.04] hover:bg-zinc-50 dark:hover:bg-white/[0.09] border border-zinc-200 dark:border-white/[0.08] text-xs font-mono text-zinc-800 dark:text-zinc-200 cursor-pointer"
                          >
                            <span
                              className="w-4 h-4 rounded border border-black/15 dark:border-white/20"
                              style={{ backgroundColor: hex }}
                            />
                            {hex}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase mb-2">
                        CSS 首选字体族（仅声明，未验证渲染）
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {webTokens.fonts.length > 0 ? (
                          webTokens.fonts.map((font) => (
                            <span
                              key={font}
                              className="px-2.5 py-1 rounded-lg bg-white dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.08] text-xs text-zinc-800 dark:text-zinc-200"
                            >
                              {font}
                            </span>
                          ))
                        ) : (
                          <span className="text-xs text-zinc-500">未提取到首选字体族</span>
                        )}
                      </div>
                      {webTokens.font_samples?.map(sample => (
                        <div key={sample.selector} className="mt-3 text-xs leading-relaxed break-words">
                          <div>首个 {sample.selector} · CSS 候选顺序</div>
                          <div className="font-mono text-zinc-500 dark:text-zinc-400">{sample.font_family}</div>
                          <div>本次实际渲染 · {sample.rendered_fonts?.join('、') || '未验证'}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-zinc-500">
                    尚未抓取到 web_tokens.json，请点击下方重新运行「网页抓样」
                  </div>
                )
              ) : originalUrl || coverUrl ? (
                <div className="w-full h-full overflow-y-auto flex items-start justify-center">
                  <img
                    src={originalUrl || coverUrl || undefined}
                    alt={fm.title}
                    className="max-w-full h-auto rounded-xl border border-black/10 dark:border-white/[0.08] shadow-sm"
                  />
                </div>
              ) : (
                <div className="max-w-md text-center space-y-3 p-6 rounded-xl bg-white dark:bg-white/[0.02] border border-zinc-200 dark:border-white/[0.06]">
                  <div className="text-xs uppercase tracking-wider text-violet-600 dark:text-violet-300 font-medium">
                    纯文字风格提示词卡
                  </div>
                  <p className="text-sm text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap leading-relaxed">
                    {sourcePrompt ||
                      vibeRecipe ||
                      '暂无预览图，可点击左上角「补挂参考图」'}
                  </p>
                </div>
              )}
            </div>

            {/* Failed Media Step Diagnostic Banner */}
            {activeSteps.some(([, s]) => s.status === 'failed' && s.error) && (
              <div className="px-4 py-2.5 border-t border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-950/35 text-xs text-rose-800 dark:text-rose-200 space-y-1">
                {activeSteps
                  .filter(([, s]) => s.status === 'failed' && s.error)
                  .map(([stepName, stepRec]) => (
                    <div
                      key={stepName}
                      className="leading-relaxed whitespace-pre-wrap break-words"
                    >
                      <span className="font-semibold text-rose-700 dark:text-rose-300">
                        {MEDIA_STEP_LABELS[stepName]}失败：
                      </span>
                      {stepRec.error}
                    </div>
                  ))}
              </div>
            )}

            {/* Bottom Media Pipeline Status Strip */}
            {activeSteps.length > 0 && (
              <div className="px-4 py-2.5 border-t border-zinc-200/80 dark:border-white/[0.06] bg-white dark:bg-[#0D0D13] flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {activeSteps.map(([stepName, stepRec]) => {
                    const style = MEDIA_STATUS_STYLES[stepRec.status];
                    return (
                      <button
                        key={stepName}
                        onClick={() => handleRetryMedia(stepName)}
                        disabled={processing}
                        title={
                          stepRec.error
                            ? `失败原因：${stepRec.error}（点击重试）`
                            : `点击强制重新运行 ${MEDIA_STEP_LABELS[stepName]}`
                        }
                        className={`px-2 py-0.5 rounded-md text-[11px] border flex items-center gap-1 ${style.className} hover:brightness-95 dark:hover:brightness-125 transition-all cursor-pointer`}
                      >
                        <span>{MEDIA_STEP_LABELS[stepName]}</span>
                        <span className="opacity-75">· {style.label}</span>
                      </button>
                    );
                  })}
                </div>
                <button
                  onClick={() => handleRetryMedia()}
                  disabled={processing}
                  className="px-2.5 py-1 rounded-md text-[11px] bg-zinc-100 hover:bg-zinc-200 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] text-zinc-700 dark:text-zinc-300 flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${processing ? 'animate-spin' : ''}`}
                  />
                  <span>{processing ? '处理中...' : '补做缺失媒体'}</span>
                </button>
              </div>
            )}
          </div>

          {/* RIGHT COLUMN: Recipe, Palette, Metadata */}
          <div className="lg:col-span-5 flex flex-col min-h-0 bg-white dark:bg-[#101017]">
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Dominant Palette */}
              {fm.dominant_colors.length > 0 && (
                <div>
                  <div className="text-[11px] font-medium text-zinc-500 mb-1.5">
                    主色板（点击复制 Hex）
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {fm.dominant_colors.map((hex) => (
                      <button
                        key={hex}
                        onClick={() =>
                          copyWithFeedback(`hex-${hex}`, hex, `已复制色值 ${hex}`)
                        }
                        className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-zinc-100 hover:bg-zinc-200/80 dark:bg-white/[0.04] dark:hover:bg-white/[0.09] border border-zinc-200 dark:border-white/[0.07] text-[11px] font-mono text-zinc-800 dark:text-zinc-200 transition-colors cursor-pointer"
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-sm border border-black/15 dark:border-white/20"
                          style={{ backgroundColor: hex }}
                        />
                        <span>{copiedId === `hex-${hex}` ? '已复制' : hex}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* User Note & Plain Memory */}
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                    我的备注 (user_note · Agent 整理时绝不覆盖)
                  </label>
                  <textarea
                    rows={2}
                    value={userNote}
                    onChange={(e) => setUserNote(e.target.value)}
                    placeholder="随手记下喜欢它的原因..."
                    className="w-full rounded-lg bg-zinc-50 dark:bg-[#161621] border border-zinc-200 dark:border-white/[0.08] focus:border-violet-500/50 p-2.5 text-xs text-zinc-900 dark:text-zinc-100 outline-none resize-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                    大白话模糊记忆词 (plain_memory)
                  </label>
                  <textarea
                    rows={2}
                    value={plainMemory}
                    onChange={(e) => setPlainMemory(e.target.value)}
                    placeholder="黑底配淡淡紫色光晕的宣传视频，白色大字弹性弹出，像Linear发布会..."
                    className="w-full rounded-lg bg-zinc-50 dark:bg-[#161621] border border-zinc-200 dark:border-white/[0.08] focus:border-violet-500/50 p-2.5 text-xs text-zinc-900 dark:text-zinc-100 outline-none resize-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                    标签（逗号分隔）
                  </label>
                  <input
                    value={tagsText}
                    onChange={(e) => setTagsText(e.target.value)}
                    placeholder="暗黑科技, 扩散生图, Linear风"
                    className="w-full h-8 px-2.5 rounded-lg bg-zinc-50 dark:bg-[#161621] border border-zinc-200 dark:border-white/[0.08] focus:border-violet-500/50 text-xs text-zinc-900 dark:text-zinc-100 outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                    候选概念（逗号分隔 · 未确认，仅作线索）
                  </label>
                  <input
                    value={conceptsText}
                    onChange={(e) => setConceptsText(e.target.value)}
                    placeholder="后拉观感, 点阵背景"
                    className="w-full h-8 px-2.5 rounded-lg bg-zinc-50 dark:bg-[#161621] border border-zinc-200 dark:border-white/[0.08] focus:border-violet-500/50 text-xs text-zinc-900 dark:text-zinc-100 outline-none"
                  />
                </div>
              </div>

              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                手动添加的候选会保留，删除即驳回，重新添加可恢复。
                {fm.concept_reviews.filter(r => r.decision === 'rejected').map(r => (
                  <span key={r.id ?? r.label} className="ml-2">已驳回 · {r.label}</span>
                ))}
              </div>

              {/* Dual-Tab Recipe Panel */}
              <div className="rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#0D0D14] overflow-hidden">
                <div className="px-3 py-2 border-b border-zinc-200/80 dark:border-white/[0.06] flex items-center justify-between bg-zinc-100/80 dark:bg-[#13131D]">
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setRecipeTab('recipe')}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        recipeTab === 'recipe'
                          ? 'bg-violet-600/15 text-violet-700 dark:text-violet-200'
                          : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                      }`}
                    >
                      AI 风格配方 / DESIGN.md（可选）
                    </button>
                    <button
                      onClick={() => setRecipeTab('source_prompt')}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        recipeTab === 'source_prompt'
                          ? 'bg-violet-600/15 text-violet-700 dark:text-violet-200'
                          : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                      }`}
                    >
                      原作者提示词
                    </button>
                  </div>

                  <button
                    onClick={() =>
                      copyWithFeedback(
                        recipeTab,
                        recipeTab === 'recipe' ? vibeRecipe : sourcePrompt,
                        recipeTab === 'recipe'
                          ? '已复制 AI 风格配方'
                          : '已复制原作者提示词'
                      )
                    }
                    className="px-2 py-1 rounded-md text-[11px] bg-white dark:bg-white/[0.05] hover:bg-zinc-200/70 dark:hover:bg-white/[0.1] border border-zinc-200 dark:border-transparent text-zinc-700 dark:text-zinc-300 flex items-center gap-1 cursor-pointer"
                  >
                    {copiedId === recipeTab ? (
                      <Check className="w-3 h-3 text-emerald-500" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>复制</span>
                  </button>
                </div>

                {recipeTab === 'recipe' ? (
                  <textarea
                    rows={10}
                    value={vibeRecipe}
                    onChange={(e) => setVibeRecipe(e.target.value)}
                    placeholder="可选：轻整理不会写这里。需要深入学习时，用下方「按需专业拆解」；旧配方会原样保留。"
                    className="w-full p-3 bg-transparent text-xs font-mono leading-relaxed text-zinc-800 dark:text-zinc-200 outline-none resize-y"
                  />
                ) : (
                  <textarea
                    rows={10}
                    value={sourcePrompt}
                    onChange={(e) => setSourcePrompt(e.target.value)}
                    placeholder="粘贴生图模型提示词或原作者原始 Prompt..."
                    className="w-full p-3 bg-transparent text-xs font-mono leading-relaxed text-zinc-800 dark:text-zinc-200 outline-none resize-y"
                  />
                )}
              </div>

              {/* Timestamps */}
              {(fm.type === 'video' || timestamps.trim().length > 0) && (
                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                    亮点时间点与笔记 (Timestamps)
                  </label>
                  {fm.type === 'video' && timestampChips.length > 0 && (
                    <div className="mb-2 space-y-1">
                      {timestampChips.map((chip, idx) => (
                        <button
                          key={`${chip.code}-${idx}`}
                          onClick={() => handleJumpToTimestamp(chip)}
                          title={`点击跳转到 ${chip.code}`}
                          className="w-full text-left flex items-start gap-2 px-2 py-1.5 rounded-lg bg-zinc-50 hover:bg-violet-50 dark:bg-white/[0.03] dark:hover:bg-violet-500/15 border border-zinc-200 dark:border-white/[0.07] hover:border-violet-500/35 transition-colors cursor-pointer"
                        >
                          <span className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-700 dark:text-violet-200 font-mono text-[11px]">
                            <Play className="w-2.5 h-2.5" />
                            {chip.code}
                          </span>
                          {chip.note && (
                            <span className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed break-words">
                              {chip.note}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                  <textarea
                    rows={3}
                    value={timestamps}
                    onChange={(e) => setTimestamps(e.target.value)}
                    placeholder="- `00:04` 标题弹性入场 + 底部紫光渐显"
                    className="w-full rounded-lg bg-zinc-50 dark:bg-[#161621] border border-zinc-200 dark:border-white/[0.08] focus:border-violet-500/50 p-2.5 text-xs font-mono text-zinc-800 dark:text-zinc-200 outline-none resize-y"
                  />
                </div>
              )}

              {/* On-demand professional breakdown: whole card or a chosen range */}
              <div className="rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#0D0D14] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    按需专业拆解（想学时再发起，不影响收藏与引用）
                  </div>
                  {fm.type === 'video' && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => setBreakdownScope('whole')}
                        className={visualTabClass(breakdownScope === 'whole')}
                      >
                        整条
                      </button>
                      <button
                        onClick={() => setBreakdownScope('range')}
                        className={visualTabClass(breakdownScope === 'range')}
                      >
                        区间
                      </button>
                    </div>
                  )}
                </div>

                {fm.type === 'video' && breakdownScope === 'range' && (
                  <div className="flex items-center gap-1.5">
                    <input
                      value={rangeStart}
                      onChange={(e) => setRangeStart(e.target.value)}
                      placeholder="起 00:05"
                      className="w-20 h-7 px-2 rounded-md bg-white dark:bg-[#161621] border border-zinc-200 dark:border-white/[0.08] text-xs font-mono text-zinc-800 dark:text-zinc-200 outline-none"
                    />
                    <button
                      onClick={() => useCurrentTime(setRangeStart)}
                      title="取当前播放位置作为起点"
                      className="h-7 px-2 rounded-md text-[11px] bg-white dark:bg-white/[0.05] hover:bg-zinc-100 dark:hover:bg-white/[0.1] border border-zinc-200 dark:border-white/[0.07] text-zinc-600 dark:text-zinc-300 cursor-pointer"
                    >
                      当前
                    </button>
                    <span className="text-xs text-zinc-400">–</span>
                    <input
                      value={rangeEnd}
                      onChange={(e) => setRangeEnd(e.target.value)}
                      placeholder="止 00:12"
                      className="w-20 h-7 px-2 rounded-md bg-white dark:bg-[#161621] border border-zinc-200 dark:border-white/[0.08] text-xs font-mono text-zinc-800 dark:text-zinc-200 outline-none"
                    />
                    <button
                      onClick={() => useCurrentTime(setRangeEnd)}
                      title="取当前播放位置作为终点"
                      className="h-7 px-2 rounded-md text-[11px] bg-white dark:bg-white/[0.05] hover:bg-zinc-100 dark:hover:bg-white/[0.1] border border-zinc-200 dark:border-white/[0.07] text-zinc-600 dark:text-zinc-300 cursor-pointer"
                    >
                      当前
                    </button>
                  </div>
                )}

                <button
                  onClick={handleCopyBreakdownPrompt}
                  className="w-full h-8 px-3 rounded-lg bg-white dark:bg-white/[0.05] hover:bg-violet-50 dark:hover:bg-violet-500/20 text-zinc-700 dark:text-zinc-200 hover:text-violet-700 dark:hover:text-violet-200 border border-zinc-200 dark:border-white/[0.08] text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  {copiedId === 'agent-breakdown' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                      <span>已复制拆解指令</span>
                    </>
                  ) : (
                    <>
                      <BookOpen className="w-3.5 h-3.5 text-violet-500 dark:text-violet-400" />
                      <span>复制拆解指令</span>
                    </>
                  )}
                </button>
              </div>

              {/* Card technical meta */}
              <div className="pt-2 border-t border-zinc-200/80 dark:border-white/[0.05] text-[10px] font-mono text-zinc-400 dark:text-zinc-500 flex items-center justify-between">
                <span>ID: {fm.id}</span>
                <span>
                  rev {fm.revision} · hash {record.recipe_hash}
                  {typeof fm.organize_elapsed_ms === 'number'
                    ? ` · 上次整理 ${(fm.organize_elapsed_ms / 1000).toFixed(1)}s`
                    : ''}
                </span>
              </div>
            </div>

            {/* Right Footer CTA */}
            <div className="p-3.5 border-t border-zinc-200/80 dark:border-white/[0.07] bg-zinc-50 dark:bg-[#0D0D13] flex items-center justify-between gap-2">
              <button
                onClick={() =>
                  copyWithFeedback(
                    'agent-ref',
                    buildReferenceAgentPrompt(fm.id, title, fm.type),
                    '已复制「给 Agent 参考」快捷指令'
                  )
                }
                className="flex-1 h-9 px-3 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                {copiedId === 'agent-ref' ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>已复制给 Agent</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>复制给 Agent 参考</span>
                  </>
                )}
              </button>

              <button
                onClick={() =>
                  copyWithFeedback(
                    'agent-reorg',
                    buildReorganizeCardPrompt(fm.id, title),
                    '已复制「轻整理此卡」指令，发给 Agent 即可补齐可搜索信息（不写配方）'
                  )
                }
                title="复制针对此卡的轻整理指令（只补标题、记忆词、标签、位置和候选概念）"
                className="h-9 px-3 rounded-lg bg-white dark:bg-white/[0.05] hover:bg-violet-50 dark:hover:bg-violet-500/20 text-zinc-700 dark:text-zinc-200 hover:text-violet-700 dark:hover:text-violet-200 border border-zinc-200 dark:border-white/[0.08] text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                {copiedId === 'agent-reorg' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                    <span>已复制轻整理</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 text-violet-500" />
                    <span>轻整理此卡</span>
                  </>
                )}
              </button>

              {status !== 'inbox' && (
                <button
                  onClick={() => void handleMoveBackToInbox()}
                  disabled={saving}
                  title="退回 Inbox 收件箱等待批量重新整理"
                  className="h-9 px-2.5 rounded-lg bg-white dark:bg-white/[0.04] hover:bg-amber-50 dark:hover:bg-amber-500/15 text-zinc-600 dark:text-zinc-300 hover:text-amber-700 dark:hover:text-amber-300 border border-zinc-200 dark:border-white/[0.07] text-xs cursor-pointer transition-colors"
                >
                  退回 Inbox
                </button>
              )}

              <button
                onClick={handleDelete}
                title="删除此卡片"
                className="h-9 px-2.5 rounded-lg bg-white dark:bg-white/[0.04] hover:bg-rose-50 dark:hover:bg-rose-500/20 text-zinc-500 dark:text-zinc-400 hover:text-rose-600 dark:hover:text-rose-300 border border-zinc-200 dark:border-white/[0.07] transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
