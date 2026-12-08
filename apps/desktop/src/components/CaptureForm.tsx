import React from 'react';
import {
  Clipboard,
  Film,
  FolderUp,
  Globe,
  Image as ImageIcon,
  Scissors,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import type { CardType, VideoMode, VisualSource } from '../types/electron';
import { VISUAL_SOURCE_OPTIONS } from '../lib/constants';

interface CaptureFormProps {
  compact?: boolean;
  onSuccess: (message: string) => void;
  onCancel: () => void;
}

function inferPreviewKind(raw: string, selectedFile: string | null): CardType {
  if (selectedFile) {
    return /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(selectedFile) ? 'video' : 'image';
  }
  const s = raw.trim();
  if (/^https?:\/\//i.test(s)) {
    if (/(bilibili\.com|b23\.tv|youtube\.com|youtu\.be)/i.test(s)) {
      return 'video';
    }
    if (/\.(png|jpe?g|webp|gif|avif)(\?.*)?$/i.test(s)) {
      return 'image';
    }
    if (/\.(mp4|mov|webm|mkv)(\?.*)?$/i.test(s)) {
      return 'video';
    }
    return 'web';
  }
  return 'prompt';
}

export const CaptureForm: React.FC<CaptureFormProps> = ({
  compact = false,
  onSuccess,
  onCancel,
}) => {
  const [input, setInput] = React.useState('');
  const [selectedFile, setSelectedFile] = React.useState<string | null>(null);
  const [pastedImage, setPastedImage] = React.useState<{
    bytes: Uint8Array;
    previewUrl: string;
    ext: string;
  } | null>(null);
  const [visualSource, setVisualSource] = React.useState<VisualSource>(null);
  const [sourcePrompt, setSourcePrompt] = React.useState('');
  const [videoMode, setVideoMode] = React.useState<Exclude<VideoMode, null>>('full');
  const [clipRange, setClipRange] = React.useState('');
  const [userNote, setUserNote] = React.useState('');
  const [title, setTitle] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const detectedType = pastedImage
    ? 'image'
    : inferPreviewKind(input, selectedFile);

  const showImagePromptExtras =
    detectedType === 'image' || detectedType === 'prompt';

  const handlePaste = async (e: React.ClipboardEvent) => {
    const items = Array.from(e.clipboardData.items);
    const imgItem = items.find((item) => item.type.startsWith('image/'));
    if (imgItem) {
      e.preventDefault();
      const file = imgItem.getAsFile();
      if (!file) return;
      const buf = new Uint8Array(await file.arrayBuffer());
      const ext = file.type.includes('jpeg')
        ? 'jpg'
        : file.type.includes('webp')
          ? 'webp'
          : 'png';
      const previewUrl = URL.createObjectURL(file);
      // If user had already typed prompt text in the main box, move it into sourcePrompt so nothing is lost!
      if (input.trim() && !/^https?:\/\//i.test(input.trim()) && !sourcePrompt.trim()) {
        setSourcePrompt(input.trim());
        setInput('');
      }
      setPastedImage({ bytes: buf, previewUrl, ext });
      setSelectedFile(null);
    }
  };

  const handlePickFile = async () => {
    const filePath = await window.visualbrew.chooseFile('media');
    if (filePath) {
      if (input.trim() && !/^https?:\/\//i.test(input.trim()) && !sourcePrompt.trim()) {
        setSourcePrompt(input.trim());
      }
      setSelectedFile(filePath);
      setPastedImage(null);
      setInput('');
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!pastedImage && !selectedFile && !input.trim() && !sourcePrompt.trim()) {
      setError('请粘贴网址、生图提示词、Ctrl+V 参考图，或选择本地图片/视频文件');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      if (pastedImage) {
        await window.visualbrew.addCardFromBuffer({
          bytes: pastedImage.bytes,
          ext: pastedImage.ext,
          type: 'image',
          visual_source: visualSource,
          title: title.trim() || undefined,
          user_note: userNote.trim() || undefined,
          source_prompt: sourcePrompt.trim() || undefined,
        });
      } else {
        await window.visualbrew.addCard({
          input: selectedFile || input.trim() || undefined,
          visual_source: visualSource,
          title: title.trim() || undefined,
          user_note: userNote.trim() || undefined,
          source_prompt: sourcePrompt.trim() || undefined,
          ...(detectedType === 'video'
            ? {
                video_mode: clipRange.trim() ? 'clip' : videoMode,
                clip_range: clipRange.trim() || undefined,
              }
            : {}),
        });
      }
      onSuccess('已极速收录到收件箱，正在后台异步处理媒体');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const typeBadge = () => {
    switch (detectedType) {
      case 'video':
        return {
          icon: Film,
          label: '视频参考',
          cls: 'text-violet-700 dark:text-violet-300 bg-violet-500/12 border-violet-500/30',
        };
      case 'web':
        return {
          icon: Globe,
          label: '网页前端',
          cls: 'text-sky-700 dark:text-sky-300 bg-sky-500/12 border-sky-500/30',
        };
      case 'image':
        return {
          icon: ImageIcon,
          label: '图片参考',
          cls: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/12 border-emerald-500/30',
        };
      default:
        return {
          icon: Wand2,
          label: '风格提示词',
          cls: 'text-amber-700 dark:text-amber-300 bg-amber-500/12 border-amber-500/30',
        };
    }
  };

  const badge = typeBadge();
  const BadgeIcon = badge.icon;

  return (
    <form
      onSubmit={handleSubmit}
      onPaste={handlePaste}
      className="flex flex-col gap-3"
    >
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400" />
          <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            {compact ? 'VisualBrew 快速收录' : '收录新视觉参考'}
          </span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] border flex items-center gap-1 ${badge.cls}`}
          >
            <BadgeIcon className="w-3 h-3" />
            {badge.label}
          </span>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="p-1 rounded-lg hover:bg-zinc-200/70 dark:hover:bg-white/[0.08] text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 no-drag cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Main Input / Pasted Image / File Pill */}
      {pastedImage ? (
        <div className="relative rounded-xl overflow-hidden border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-black/40 p-2 flex items-center gap-3">
          <img
            src={pastedImage.previewUrl}
            alt="Clipboard preview"
            className="h-18 w-24 object-cover rounded-lg border border-black/10"
          />
          <div className="flex-1 min-w-0 text-xs text-zinc-700 dark:text-zinc-300">
            <div className="font-medium">已粘贴参考图（可在下方顺手附带生图提示词）</div>
            <div className="text-zinc-500 font-mono text-[11px]">
              {(pastedImage.bytes.byteLength / 1024).toFixed(1)} KB · .{pastedImage.ext}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setPastedImage(null)}
            className="p-1.5 rounded-lg hover:bg-zinc-200 dark:hover:bg-white/10 text-zinc-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : selectedFile ? (
        <div className="rounded-xl border border-violet-300 dark:border-violet-500/30 bg-violet-50 dark:bg-violet-500/10 px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
          <span className="truncate font-mono text-violet-900 dark:text-violet-100">
            {selectedFile}
          </span>
          <button
            type="button"
            onClick={() => setSelectedFile(null)}
            className="text-violet-600 dark:text-violet-300 hover:text-violet-900 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <textarea
          autoFocus
          rows={compact ? 2 : 3}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              void handleSubmit();
            }
          }}
          placeholder="粘贴 B站/YouTube/网页链接、生图提示词，或直接按 Ctrl+V 粘贴参考图..."
          className="w-full rounded-xl bg-zinc-100/90 dark:bg-[#161621] border border-zinc-200 dark:border-white/[0.09] focus:border-violet-500/60 focus:ring-2 focus:ring-violet-500/15 p-3 text-[13px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 outline-none resize-none"
        />
      )}

      {/* Visual Generation Source Classification (Diffusion vs Code Art vs UI vs Photo) */}
      {showImagePromptExtras && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
            生成 / 制作方式分类（可选）
          </div>
          <div className="flex flex-wrap gap-1.5">
            {VISUAL_SOURCE_OPTIONS.map((opt) => {
              const active = visualSource === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  title={opt.description}
                  onClick={() => setVisualSource(active ? null : opt.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-all cursor-pointer ${
                    active
                      ? 'bg-violet-600 text-white border-violet-600 shadow-xs'
                      : 'bg-zinc-100 dark:bg-[#161621] text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-white/[0.08] hover:border-violet-400'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Companion Prompt box when capturing an Image (for Image + Prompt together!) */}
      {(pastedImage || (selectedFile && detectedType === 'image') || (detectedType === 'image' && /^https?:\/\//i.test(input.trim()))) && (
        <textarea
          rows={2}
          value={sourcePrompt}
          onChange={(e) => setSourcePrompt(e.target.value)}
          placeholder="附带生图提示词 / 绘图代码说明（可选，会同时存入「原作者提示词」供生图模型或 Agent 复用）..."
          className="w-full rounded-lg bg-zinc-100/90 dark:bg-[#161621] border border-zinc-200 dark:border-white/[0.08] focus:border-violet-500/50 p-2.5 text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 outline-none resize-none"
        />
      )}

      {/* Video Mode & Clip Range controls */}
      {detectedType === 'video' && (
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-lg bg-zinc-100 dark:bg-[#161621] p-0.5 border border-zinc-200 dark:border-white/[0.08]">
            <button
              type="button"
              onClick={() => {
                setVideoMode('full');
                setClipRange('');
              }}
              className={`px-2.5 py-1 rounded-md text-xs transition-colors cursor-pointer ${
                videoMode === 'full' && !clipRange
                  ? 'bg-violet-600 text-white'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              整视频
            </button>
            <button
              type="button"
              onClick={() => setVideoMode('clip')}
              className={`px-2.5 py-1 rounded-md text-xs flex items-center gap-1 transition-colors cursor-pointer ${
                videoMode === 'clip' || clipRange
                  ? 'bg-violet-600 text-white'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              <Scissors className="w-3 h-3" />
              片段切片
            </button>
          </div>

          {(videoMode === 'clip' || clipRange) && (
            <input
              value={clipRange}
              onChange={(e) => setClipRange(e.target.value)}
              placeholder="切片区间，例如 00:12-00:25"
              className="flex-1 min-w-[180px] h-8 px-2.5 rounded-lg bg-zinc-100 dark:bg-[#161621] border border-zinc-200 dark:border-white/[0.09] focus:border-violet-500/50 text-xs font-mono text-zinc-900 dark:text-zinc-100 outline-none"
            />
          )}
        </div>
      )}

      {/* Note + Optional Title */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <input
          value={userNote}
          onChange={(e) => setUserNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void handleSubmit();
            }
          }}
          placeholder="随手一句备注（为什么喜欢它？）"
          className="h-9 px-3 rounded-lg bg-zinc-100/90 dark:bg-[#161621] border border-zinc-200 dark:border-white/[0.08] focus:border-violet-500/50 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 outline-none"
        />
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="标题（可选，留空自动识别）"
          className="h-9 px-3 rounded-lg bg-zinc-100/90 dark:bg-[#161621] border border-zinc-200 dark:border-white/[0.08] focus:border-violet-500/50 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 outline-none"
        />
      </div>

      {error && (
        <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 rounded-lg px-3 py-2">
          {error}
        </div>
      )}

      {/* Footer Actions */}
      <div className="flex items-center justify-between pt-1">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handlePickFile}
            className="h-8 px-2.5 rounded-lg bg-zinc-100 hover:bg-zinc-200/80 dark:bg-white/[0.04] dark:hover:bg-white/[0.09] border border-zinc-200 dark:border-white/[0.07] text-xs text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5 cursor-pointer"
          >
            <FolderUp className="w-3.5 h-3.5" />
            <span>选择图片/视频</span>
          </button>
          <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-zinc-400 dark:text-zinc-500">
            <Clipboard className="w-3 h-3" />
            Ctrl+V 贴图
          </span>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="h-9 px-4 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-medium cursor-pointer transition-colors"
        >
          {submitting ? '正在入库...' : '极速入库 (Enter)'}
        </button>
      </div>
    </form>
  );
};
