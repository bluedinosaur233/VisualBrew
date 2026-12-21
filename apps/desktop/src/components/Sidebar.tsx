import React from 'react';
import {
  BookOpen,
  Camera,
  Check,
  Code2,
  Copy,
  Film,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Inbox,
  Layers,
  Layout,
  Moon,
  RefreshCw,
  Scissors,
  Settings,
  Sparkles,
  Sun,
  Tag,
  Wand2,
} from 'lucide-react';
import type {
  CardStatus,
  CardType,
  DoctorReport,
  LibraryStats,
  VideoMode,
  VisualSource,
} from '../types/electron';
import { buildInboxAgentPrompt } from '../lib/constants';

export interface ActiveFilter {
  status?: CardStatus;
  type?: CardType;
  visual_source?: Exclude<VisualSource, null>;
  video_mode?: Exclude<VideoMode, null>;
  tag?: string;
}

interface SidebarProps {
  stats: LibraryStats | null;
  libraryPath: string;
  doctor: DoctorReport | null;
  filter: ActiveFilter;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onChangeFilter: (next: ActiveFilter) => void;
  onOpenSettings: () => void;
  onOpenDictionary: () => void;
  onResumeMedia: () => void;
  isProcessingMedia: boolean;
  onToast: (msg: string) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  stats,
  libraryPath,
  doctor,
  filter,
  theme,
  onToggleTheme,
  onChangeFilter,
  onOpenSettings,
  onOpenDictionary,
  onResumeMedia,
  isProcessingMedia,
  onToast,
}) => {
  const [copiedInbox, setCopiedInbox] = React.useState(false);

  const handleCopyInboxPrompt = async (e: React.MouseEvent) => {
    e.stopPropagation();
    await window.visualbrew.copyText(buildInboxAgentPrompt(), true);
    setCopiedInbox(true);
    onToast('已复制「轻整理 VisualBrew 收件箱」指令，可直接粘贴给任意 Coding Agent');
    setTimeout(() => setCopiedInbox(false), 1800);
  };

  const isAllActive =
    !filter.status && !filter.type && !filter.visual_source && !filter.tag;
  const isInboxActive =
    filter.status === 'inbox' &&
    !filter.type &&
    !filter.visual_source &&
    !filter.tag;
  const pendingTotal =
    (stats?.pending_media ?? 0) + (stats?.pending_desktop ?? 0);
  const toolsHealthy =
    doctor?.tools.ffmpeg.available && doctor.tools.ffprobe.available && doctor.tools.ytDlp.available;

  const navBtn = (active: boolean) =>
    `w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] transition-colors cursor-pointer ${
      active
        ? 'bg-violet-600/12 dark:bg-violet-500/18 text-violet-700 dark:text-violet-100 border border-violet-500/25 font-medium'
        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.04] border border-transparent'
    }`;

  return (
    <aside className="w-[234px] shrink-0 h-screen bg-white dark:bg-[#0D0D13] border-r border-zinc-200/80 dark:border-white/[0.07] flex flex-col select-none">
      {/* Brand Header */}
      <div className="px-4 pt-4 pb-3 flex items-center gap-2.5 border-b border-zinc-200/70 dark:border-white/[0.05]">
        <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-violet-500 to-indigo-600 flex items-center justify-center shadow-sm shadow-violet-500/30">
          <Sparkles className="w-4 h-4 text-white" />
        </div>
        <div className="min-w-0">
          <div className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 leading-tight">
            VisualBrew
          </div>
          <div className="text-[10px] text-zinc-400 dark:text-zinc-500 tracking-wide uppercase">
            Style Recipe Studio
          </div>
        </div>
      </div>

      {/* Navigation */}
      <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5">
        {/* Core Views */}
        <div className="space-y-1">
          <button onClick={() => onChangeFilter({})} className={navBtn(isAllActive)}>
            <span className="flex items-center gap-2.5">
              <Layers className="w-4 h-4 opacity-80" />
              <span>全部素材</span>
            </span>
            <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500">
              {stats?.total ?? 0}
            </span>
          </button>

          <button onClick={onOpenDictionary} className={navBtn(false)}>
            <span className="flex items-center gap-2.5">
              <BookOpen className="w-4 h-4 text-violet-500" />
              视觉词典
            </span>
          </button>
          <div className="space-y-1.5">
            <button
              onClick={() => onChangeFilter({ status: 'inbox' })}
              className={navBtn(isInboxActive)}
            >
              <span className="flex items-center gap-2.5">
                <Inbox className="w-4 h-4 text-amber-500 dark:text-amber-400" />
                <span>收件箱 Inbox</span>
              </span>
              {(stats?.by_status.inbox ?? 0) > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                  {stats?.by_status.inbox}
                </span>
              )}
            </button>

            <button
              onClick={handleCopyInboxPrompt}
              title="一键复制给 Coding Agent 轻整理收件箱的指令（只补可搜索信息，不写配方）"
              className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-zinc-100 hover:bg-violet-50 dark:bg-white/[0.03] dark:hover:bg-violet-500/15 text-zinc-700 hover:text-violet-700 dark:text-zinc-300 dark:hover:text-violet-200 border border-zinc-200/80 hover:border-violet-300 dark:border-white/[0.06] dark:hover:border-violet-500/30 transition-all cursor-pointer"
            >
              {copiedInbox ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                  <span>已复制轻整理指令</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-violet-500 dark:text-violet-400" />
                  <span>复制「轻整理收件箱」指令</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Media Type Channels */}
        <div>
          <div className="px-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
            媒介分类
          </div>
          <div className="space-y-0.5">
            <button
              onClick={() => onChangeFilter({ type: 'video' })}
              className={navBtn(filter.type === 'video' && !filter.video_mode)}
            >
              <span className="flex items-center gap-2.5">
                <Film className="w-4 h-4 opacity-80" />
                <span>视频参考</span>
              </span>
              <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500">
                {stats?.by_type.video ?? 0}
              </span>
            </button>

            {filter.type === 'video' && (
              <div className="pl-7 pr-1 py-1 flex items-center gap-1.5">
                <button
                  onClick={() =>
                    onChangeFilter({ type: 'video', video_mode: 'full' })
                  }
                  className={`flex-1 px-2 py-1 rounded text-[11px] border transition-colors cursor-pointer ${
                    filter.video_mode === 'full'
                      ? 'bg-violet-500/15 text-violet-700 dark:text-violet-200 border-violet-500/35'
                      : 'bg-zinc-50 dark:bg-white/[0.02] text-zinc-500 dark:text-zinc-400 border-zinc-200 dark:border-white/[0.06] hover:text-zinc-900 dark:hover:text-zinc-200'
                  }`}
                >
                  整视频
                </button>
                <button
                  onClick={() =>
                    onChangeFilter({ type: 'video', video_mode: 'clip' })
                  }
                  className={`flex-1 px-2 py-1 rounded text-[11px] border flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                    filter.video_mode === 'clip'
                      ? 'bg-violet-500/15 text-violet-700 dark:text-violet-200 border-violet-500/35'
                      : 'bg-zinc-50 dark:bg-white/[0.02] text-zinc-500 dark:text-zinc-400 border-zinc-200 dark:border-white/[0.06] hover:text-zinc-900 dark:hover:text-zinc-200'
                  }`}
                >
                  <Scissors className="w-3 h-3" />
                  片段
                </button>
              </div>
            )}

            <button
              onClick={() => onChangeFilter({ type: 'web' })}
              className={navBtn(filter.type === 'web')}
            >
              <span className="flex items-center gap-2.5">
                <Globe className="w-4 h-4 opacity-80" />
                <span>网页前端</span>
              </span>
              <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500">
                {stats?.by_type.web ?? 0}
              </span>
            </button>

            <button
              onClick={() => onChangeFilter({ type: 'image' })}
              className={navBtn(filter.type === 'image')}
            >
              <span className="flex items-center gap-2.5">
                <ImageIcon className="w-4 h-4 opacity-80" />
                <span>图片参考</span>
              </span>
              <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500">
                {stats?.by_type.image ?? 0}
              </span>
            </button>

            <button
              onClick={() => onChangeFilter({ type: 'prompt' })}
              className={navBtn(filter.type === 'prompt')}
            >
              <span className="flex items-center gap-2.5">
                <Wand2 className="w-4 h-4 opacity-80" />
                <span>风格提示词</span>
              </span>
              <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500">
                {stats?.by_type.prompt ?? 0}
              </span>
            </button>
          </div>
        </div>

        {/* Visual Generation Source Classification (Diffusion vs Code Art vs UI vs Photo) */}
        <div>
          <div className="px-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
            生图 / 制作方式
          </div>
          <div className="space-y-0.5">
            <button
              onClick={() => onChangeFilter({ visual_source: 'diffusion' })}
              className={navBtn(filter.visual_source === 'diffusion')}
            >
              <span className="flex items-center gap-2.5">
                <Sparkles className="w-4 h-4 text-fuchsia-500 dark:text-fuchsia-400" />
                <span>扩散模型生图</span>
              </span>
              <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500">
                {stats?.by_visual_source?.diffusion ?? 0}
              </span>
            </button>

            <button
              onClick={() => onChangeFilter({ visual_source: 'code_art' })}
              className={navBtn(filter.visual_source === 'code_art')}
            >
              <span className="flex items-center gap-2.5">
                <Code2 className="w-4 h-4 text-sky-500 dark:text-sky-400" />
                <span>代码绘制 / 图表</span>
              </span>
              <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500">
                {stats?.by_visual_source?.code_art ?? 0}
              </span>
            </button>

            <button
              onClick={() => onChangeFilter({ visual_source: 'design_ui' })}
              className={navBtn(filter.visual_source === 'design_ui')}
            >
              <span className="flex items-center gap-2.5">
                <Layout className="w-4 h-4 text-violet-500 dark:text-violet-400" />
                <span>UI / 平面设计</span>
              </span>
              <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500">
                {stats?.by_visual_source?.design_ui ?? 0}
              </span>
            </button>

            <button
              onClick={() => onChangeFilter({ visual_source: 'photo_real' })}
              className={navBtn(filter.visual_source === 'photo_real')}
            >
              <span className="flex items-center gap-2.5">
                <Camera className="w-4 h-4 text-emerald-500 dark:text-emerald-400" />
                <span>实拍 / 影视参考</span>
              </span>
              <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500">
                {stats?.by_visual_source?.photo_real ?? 0}
              </span>
            </button>
          </div>
        </div>

        {/* Popular Tags */}
        {stats && stats.popular_tags.length > 0 && (
          <div>
            <div className="px-2.5 mb-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500 flex items-center gap-1.5">
              <Tag className="w-3 h-3" />
              <span>热门标签</span>
            </div>
            <div className="px-1.5 flex flex-wrap gap-1.5">
              {stats.popular_tags.map((item) => {
                const active = filter.tag === item.tag;
                return (
                  <button
                    key={item.tag}
                    onClick={() =>
                      onChangeFilter(active ? {} : { tag: item.tag })
                    }
                    className={`px-2 py-0.5 rounded-md text-[11px] border transition-colors cursor-pointer ${
                      active
                        ? 'bg-violet-500/15 text-violet-700 dark:text-violet-200 border-violet-500/40'
                        : 'bg-zinc-100 dark:bg-white/[0.03] text-zinc-600 dark:text-zinc-400 border-zinc-200/80 dark:border-white/[0.06] hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    #{item.tag}
                    <span className="ml-1 opacity-55 font-mono text-[10px]">
                      {item.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Footer: Library Path + Tool Health + Theme Toggle + Settings */}
      <div className="p-2.5 border-t border-zinc-200/80 dark:border-white/[0.06] space-y-1.5 bg-zinc-50/80 dark:bg-[#0A0A0F]">
        {pendingTotal > 0 && (
          <button
            onClick={onResumeMedia}
            disabled={isProcessingMedia}
            className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11px] bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 border border-sky-500/25 transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <RefreshCw
                className={`w-3.5 h-3.5 ${isProcessingMedia ? 'animate-spin' : ''}`}
              />
              <span>
                {isProcessingMedia ? '正在处理媒体...' : `待处理媒体 (${pendingTotal})`}
              </span>
            </span>
            <span className="text-[10px] opacity-80">补跑</span>
          </button>
        )}

        <button
          onClick={() => window.visualbrew.revealPath(libraryPath)}
          title={libraryPath}
          className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-[11px] text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-300 hover:bg-zinc-200/50 dark:hover:bg-white/[0.03] transition-colors text-left cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate font-mono">{libraryPath}</span>
        </button>

        <div className="flex items-center justify-between gap-1.5">
          <button
            onClick={onOpenSettings}
            className="flex-1 flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11px] bg-white dark:bg-white/[0.03] hover:bg-zinc-100 dark:hover:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.06] text-zinc-700 dark:text-zinc-300 transition-colors cursor-pointer"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                toolsHealthy ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            <span className="truncate">
              {toolsHealthy ? '工具就绪' : '缺少媒体工具'}
            </span>
          </button>

          <button
            onClick={onToggleTheme}
            title={theme === 'light' ? '切换深色主题' : '切换浅色主题'}
            className="p-1.5 rounded-lg bg-white dark:bg-white/[0.03] hover:bg-zinc-100 dark:hover:bg-white/[0.08] border border-zinc-200 dark:border-white/[0.06] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors cursor-pointer"
          >
            {theme === 'light' ? (
              <Moon className="w-4 h-4" />
            ) : (
              <Sun className="w-4 h-4" />
            )}
          </button>

          <button
            onClick={onOpenSettings}
            title="设置与 Agent 接入"
            className="p-1.5 rounded-lg bg-white dark:bg-white/[0.03] hover:bg-zinc-100 dark:hover:bg-white/[0.08] border border-zinc-200 dark:border-white/[0.06] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors cursor-pointer"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>
    </aside>
  );
};
