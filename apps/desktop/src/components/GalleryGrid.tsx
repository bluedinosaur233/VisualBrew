import React from 'react';
import { Plus, Sparkles, Upload } from 'lucide-react';
import type { CardSummary } from '../types/electron';
import { CardTile } from './CardTile';

interface GalleryGridProps {
  cards: CardSummary[];
  loading: boolean;
  onSelectCard: React.ComponentProps<typeof CardTile>['onSelect'];
  onRetryMedia: (cardId: string) => void;
  onOpenCapture: () => void;
  onFirstSetup?: () => void;
  onDropFiles: (files: File[]) => void;
}

export const GalleryGrid: React.FC<GalleryGridProps> = ({
  cards,
  loading,
  onSelectCard,
  onRetryMedia,
  onOpenCapture,
  onFirstSetup,
  onDropFiles,
}) => {
  const [dragging, setDragging] = React.useState(false);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!dragging) setDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) {
      setDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      onDropFiles(files);
    }
  };

  return (
    <main
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex-1 overflow-y-auto px-5 py-5 bg-[#F6F7F9] dark:bg-[#09090D]"
    >
      {dragging && (
        <div className="fixed inset-0 z-40 bg-violet-500/15 dark:bg-violet-950/50 backdrop-blur-sm border-2 border-dashed border-violet-500/70 m-4 rounded-2xl flex flex-col items-center justify-center gap-3 pointer-events-none">
          <Upload className="w-10 h-10 text-violet-600 dark:text-violet-300" />
          <div className="text-lg font-semibold text-violet-900 dark:text-violet-100">
            松开鼠标即可极速收录到 VisualBrew
          </div>
          <div className="text-xs text-violet-700/80 dark:text-violet-300/80">
            支持生图参考、代码绘图、视频文件自动归档与后台提色/分镜处理
          </div>
        </div>
      )}

      {loading && cards.length === 0 ? (
        <div className="h-full flex items-center justify-center text-zinc-500 text-sm">
          正在加载视觉参考库...
        </div>
      ) : cards.length === 0 ? (
        <div className="h-full min-h-[420px] flex flex-col items-center justify-center text-center max-w-md mx-auto gap-4">
          <div className="w-14 h-14 rounded-2xl bg-violet-500/10 border border-violet-500/20 flex items-center justify-center">
            <Sparkles className="w-7 h-7 text-violet-600 dark:text-violet-400" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              {onFirstSetup ? '从一张图片开始' : '还没有匹配的视觉参考卡'}
            </h2>
            {onFirstSetup ? (
              <div className="text-xs text-zinc-600 dark:text-zinc-300 leading-6">
                <p>拖入图片，在顶部搜索文件名，打开卡片点「复制给 Agent 参考」。</p>
                <p>左下角可打开素材库。图片无需视频工具，也可以直接交给 Agent。</p>
                <button onClick={onFirstSetup} className="text-violet-600 dark:text-violet-300 hover:underline cursor-pointer">
                  打开设置，切换目录、安装或更新 Skill、按需配置视频工具
                </button>
              </div>
            ) : (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">试试其他关键词或清除筛选条件。</p>
            )}
          </div>
          <button
            onClick={onOpenCapture}
            className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{onFirstSetup ? '立即收录第一张参考卡' : '收录参考卡'}</span>
          </button>
        </div>
      ) : (
        <div className="columns-1 sm:columns-2 lg:columns-3 xl:columns-4 2xl:columns-5 gap-4">
          {cards.map((card) => (
            <CardTile
              key={card.id}
              card={card}
              onSelect={onSelectCard}
              onRetryMedia={onRetryMedia}
            />
          ))}
        </div>
      )}
    </main>
  );
};
