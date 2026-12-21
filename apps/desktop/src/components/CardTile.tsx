import React from 'react';
import type { SegmentMatch } from '@visualbrew/core';
import {
  AlertCircle,
  Film,
  Globe,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Scissors,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type { CardSummary } from '../types/electron';
import {
  extractDomain,
  formatDuration,
  getVisualSourceMeta,
} from '../lib/constants';

interface CardTileProps {
  card: CardSummary;
  onSelect: (card: CardSummary, segment?: SegmentMatch, regionId?: string) => void;
  onRetryMedia: (cardId: string) => void;
}

export const CardTile: React.FC<CardTileProps> = ({
  card,
  onSelect,
  onRetryMedia,
}) => {
  const [hovered, setHovered] = React.useState(false);

  const coverUrl = window.visualbrew.toMediaUrl(
    card.paths.cover || card.paths.original
  );
  const previewVideoUrl = window.visualbrew.toMediaUrl(card.paths.preview);

  const stepStatuses = Object.values(card.media_state);
  const hasFailedMedia = stepStatuses.includes('failed');
  const isMediaBusy =
    stepStatuses.includes('running') || stepStatuses.includes('pending');
  const isPendingDesktop = card.media_state.web_capture === 'pending_desktop';
  const isWebCapturing =
    card.type === 'web' &&
    (isPendingDesktop || card.media_state.web_capture === 'running');

  const domain = extractDomain(card.source_url);
  const durationLabel = formatDuration(card.duration_sec);
  const visualSourceMeta = getVisualSourceMeta(card.visual_source);

  return (
    <div
      onClick={() => onSelect(card, card.segment_matches?.[0], card.region_matches?.[0]?.id)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="break-inside-avoid mb-4 group relative rounded-xl overflow-hidden bg-white dark:bg-[#12121A] border border-zinc-200/85 dark:border-white/[0.07] hover:border-violet-400/70 dark:hover:border-violet-500/45 shadow-sm hover:shadow-lg hover:shadow-zinc-900/10 dark:hover:shadow-black/40 transition-all duration-200 cursor-pointer"
    >
      {/* Visual Surface */}
      <div className="relative bg-zinc-100 dark:bg-[#0B0B11] overflow-hidden">
        {card.type === 'prompt' && !coverUrl ? (
          <div className="p-5 min-h-[170px] bg-gradient-to-br from-violet-50 via-white to-indigo-50/70 dark:from-[#161425] dark:via-[#11111A] dark:to-[#0D0D14] flex flex-col justify-between gap-4">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-violet-600 dark:text-violet-300/90">
              <Wand2 className="w-3.5 h-3.5" />
              <span>STYLE PROMPT</span>
            </div>
            <p className="text-[13px] leading-relaxed text-zinc-700 dark:text-zinc-200 line-clamp-5 whitespace-pre-wrap">
              {card.plain_memory || card.user_note || card.title}
            </p>
            <div className="h-0.5 w-10 rounded-full bg-violet-500/50" />
          </div>
        ) : card.type === 'video' ? (
          <div className="relative aspect-video bg-zinc-900 dark:bg-[#0B0B11]">
            {hovered && previewVideoUrl ? (
              <video
                src={previewVideoUrl}
                autoPlay
                loop
                muted
                playsInline
                className="w-full h-full object-cover"
              />
            ) : coverUrl ? (
              <img
                src={coverUrl}
                alt={card.title}
                loading="lazy"
                className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-zinc-400">
                <Film className="w-7 h-7 opacity-45" />
                <span className="text-[11px]">
                  {card.source_url && !card.paths.original
                    ? (isMediaBusy ? '仅有来源 · 正在下载' : '仅有来源 · 未下载')
                    : isMediaBusy ? '正在下载并生成分镜...' : '等待视频媒体处理'}
                </span>
              </div>
            )}

            {/* Video mode & duration badge */}
            <div className="absolute bottom-2 right-2 flex items-center gap-1.5">
              {card.video_mode === 'clip' && (
                <span className="px-1.5 py-0.5 rounded bg-violet-600/90 backdrop-blur text-[10px] font-medium text-white flex items-center gap-1">
                  <Scissors className="w-2.5 h-2.5" />
                  {card.clip_range || '片段'}
                </span>
              )}
              {card.video_mode === 'full' && (
                <span className="px-1.5 py-0.5 rounded bg-black/70 backdrop-blur text-[10px] text-zinc-100 border border-white/10">
                  整视频
                </span>
              )}
              {durationLabel && (
                <span className="px-1.5 py-0.5 rounded bg-black/75 backdrop-blur font-mono text-[10px] text-zinc-100">
                  {durationLabel}
                </span>
              )}
            </div>
          </div>
        ) : card.type === 'web' ? (
          <div className="relative min-h-[160px] bg-zinc-100 dark:bg-[#0D0D15]">
            {coverUrl ? (
              <img
                src={coverUrl}
                alt={card.title}
                loading="lazy"
                className="w-full h-auto block group-hover:scale-[1.015] transition-transform duration-300"
              />
            ) : (
              <div className="h-[175px] px-4 flex flex-col items-center justify-center gap-2.5 text-center">
                <Globe className="w-7 h-7 text-zinc-400" />
                <div className="text-[12px] text-zinc-700 dark:text-zinc-300 font-medium truncate max-w-full">
                  {domain || card.title}
                </div>
                {isWebCapturing && (
                  <div className="w-40 space-y-1.5">
                    <div className="text-[10px] text-amber-600 dark:text-amber-300/90">
                      正在自动补抓网页截图与样式...
                    </div>
                    <div className="h-1 w-full rounded-full bg-zinc-300 dark:bg-white/10 overflow-hidden relative">
                      <div className="absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-violet-500 to-transparent animate-shimmer" />
                    </div>
                  </div>
                )}
              </div>
            )}
            {domain && (
              <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-black/75 backdrop-blur border border-white/10 text-[10px] font-mono text-zinc-100 flex items-center gap-1 max-w-[85%] truncate">
                <Globe className="w-2.5 h-2.5 shrink-0 text-violet-300" />
                <span className="truncate">{domain}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="relative min-h-[140px] bg-zinc-100 dark:bg-[#0B0B11]">
            {coverUrl ? (
              <img
                src={coverUrl}
                alt={card.title}
                loading="lazy"
                className="w-full h-auto block group-hover:scale-[1.015] transition-transform duration-300"
              />
            ) : (
              <div className="h-[160px] flex items-center justify-center text-zinc-400">
                <ImageIcon className="w-7 h-7" />
              </div>
            )}
            {(card.type === 'prompt' || card.has_source_prompt) && (
              <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-violet-600/90 backdrop-blur text-[10px] font-semibold text-white">
                Prompt
              </span>
            )}
          </div>
        )}

        {/* Top-Left: Curation Status Indicator (organized ≠ has a recipe) */}
        <div className="absolute top-2 left-2 flex items-center gap-1.5">
          {card.status === 'inbox' && (
            <span
              title="待整理 (Inbox)"
              className="px-2 py-0.5 rounded-full bg-black/70 backdrop-blur border border-amber-400/40 text-[10px] font-medium text-amber-200 flex items-center gap-1"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              待整理
            </span>
          )}
          {card.status === 'ready' && (
            <span
              title="已整理（可查找，不要求有配方）"
              className="px-2 py-0.5 rounded-full bg-black/70 backdrop-blur border border-emerald-400/40 text-[10px] font-medium text-emerald-200 flex items-center gap-1"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              已整理
            </span>
          )}
          {card.has_vibe_recipe && (
            <span
              title="含风格配方（可选）"
              className="p-1 rounded-full bg-black/70 backdrop-blur border border-violet-400/40 text-violet-200"
            >
              <Sparkles className="w-2.5 h-2.5" />
            </span>
          )}
        </div>

        {/* Top-Right: Media Pipeline Status Indicator */}
        <div className="absolute top-2 right-2 flex items-center gap-1">
          {hasFailedMedia && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onRetryMedia(card.id);
              }}
              title="部分媒体处理失败，点击重试"
              className="px-1.5 py-0.5 rounded-full bg-rose-600/90 hover:bg-rose-500 border border-rose-300/40 text-white text-[10px] flex items-center gap-1 cursor-pointer"
            >
              <AlertCircle className="w-3 h-3" />
              <RefreshCw className="w-2.5 h-2.5" />
            </button>
          )}
          {!hasFailedMedia && (isMediaBusy || isPendingDesktop) && (
            <span
              title={isPendingDesktop ? '等待桌面补抓网页' : '后台处理媒体中'}
              className="p-1 rounded-full bg-black/70 backdrop-blur border border-sky-400/40 text-sky-200"
            >
              <Loader2 className="w-3 h-3 animate-spin" />
            </span>
          )}
        </div>
      </div>

      {/* Footer Info Strip */}
      <div className="p-3 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100 leading-snug line-clamp-2">
            {card.title}
          </h3>
          {card.dominant_colors.length > 0 && (
            <div className="flex items-center -space-x-1 shrink-0 pt-0.5">
              {card.dominant_colors.slice(0, 3).map((hex) => (
                <span
                  key={hex}
                  title={hex}
                  className="w-3 h-3 rounded-full border border-black/15 dark:border-black/60 shadow-sm"
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          )}
        </div>

        {card.region_matches?.map(r => (
          <button key={r.id} onClick={e => { e.stopPropagation(); onSelect(card, undefined, r.id); }}
            className="block w-full text-left rounded-md p-2 bg-violet-500/10 hover:bg-violet-500/20 text-violet-800 dark:text-violet-200 text-xs cursor-pointer truncate">
            定位区域 · {r.name}
          </button>
        ))}
        {card.segment_matches?.map((s, index) => (
          <button
            key={s.id ?? index}
            onClick={e => { e.stopPropagation(); onSelect(card, s); }}
            className="block w-full text-left rounded-md p-2 bg-violet-500/10 hover:bg-violet-500/20 text-violet-800 dark:text-violet-200 text-xs cursor-pointer"
          >
            <span className="font-mono">{s.range}</span> · {s.id ? '收藏片段' : '时间笔记'}
            <span className="block break-words mt-1">
              {[s.note, s.borrow && '借鉴 ' + s.borrow, s.avoid && '避免 ' + s.avoid,
                ...s.tags.map(tag => '#' + tag)].filter(Boolean).join(' · ')}
            </span>
            {s.concepts && s.concepts.length > 0 && (
              <span className="mt-1 flex flex-wrap gap-1">
                {s.concepts.map((c) => (
                  <span
                    key={c.id}
                    className="px-1.5 py-0.5 rounded bg-violet-500/15 text-[10px] text-violet-700 dark:text-violet-200"
                  >
                    {c.zh} ({c.kind === 'standard' ? '术语' : '观感'})
                  </span>
                ))}
              </span>
            )}
          </button>
        ))}
        {card.match_reasons && card.match_reasons.some((r) => r.field !== 'segment' && r.field !== 'region') ? (
          <div className="space-y-0.5">
            {card.match_reasons
              .filter((r) => r.field !== 'segment' && r.field !== 'region')
              .slice(0, 2)
              .map((reason, idx) => (
                <p
                  key={`${reason.field}-${idx}`}
                  className={`text-[11px] leading-snug line-clamp-1 ${
                    reason.field === 'concept'
                      ? 'text-violet-700 dark:text-violet-300 font-medium'
                      : 'text-emerald-700 dark:text-emerald-300/90'
                  }`}
                  title={reason.snippet ? `${reason.label}：${reason.snippet}` : reason.label}
                >
                  命中 · {reason.label}
                  {reason.snippet && reason.field === 'user_note' ? `「${reason.snippet}」` : ''}
                </p>
              ))}
          </div>
        ) : card.concept_match ? (
          <p className="text-[11px] text-violet-700 dark:text-violet-300">
            命中候选概念 · {card.concept_match.label}
          </p>
        ) : null}
        {(card.plain_memory || card.user_note) && (
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 line-clamp-2 leading-relaxed">
            {card.plain_memory || card.user_note}
          </p>
        )}

        {(visualSourceMeta || card.tags.length > 0) && (
          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            {visualSourceMeta && (
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${visualSourceMeta.badgeClass}`}
              >
                {visualSourceMeta.shortLabel}
              </span>
            )}
            {card.tags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-white/[0.04] text-[10px] text-zinc-600 dark:text-zinc-400"
              >
                #{tag}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
