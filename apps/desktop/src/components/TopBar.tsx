import React from 'react';
import { ArrowUpDown, Plus, Search, X } from 'lucide-react';
import type { ColorFamily } from '../types/electron';
import { COLOR_PALETTE_DOTS } from '../lib/constants';

export type SortMode =
  | 'relevance'
  | 'updated_desc'
  | 'created_desc'
  | 'created_asc'
  | 'title_asc';

interface TopBarProps {
  query: string;
  onQueryChange: (q: string) => void;
  selectedColor?: ColorFamily;
  onSelectColor: (c: ColorFamily | undefined) => void;
  sort: SortMode;
  onSortChange: (s: SortMode) => void;
  onOpenCapture: () => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
}

export const TopBar: React.FC<TopBarProps> = ({
  query,
  onQueryChange,
  selectedColor,
  onSelectColor,
  sort,
  onSortChange,
  onOpenCapture,
  searchInputRef,
}) => {
  return (
    <header className="h-14 shrink-0 px-5 border-b border-zinc-200/80 dark:border-white/[0.06] bg-white/90 dark:bg-[#0B0B10]/90 backdrop-blur-md flex items-center justify-between gap-4">
      {/* Fuzzy Search Box */}
      <div className="relative flex-1 max-w-md">
        <Search className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          ref={searchInputRef}
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="搜索标题、大白话记忆、标签、提示词... (按 / 聚焦)"
          className="w-full h-9 pl-9 pr-8 rounded-lg bg-zinc-100/90 dark:bg-[#14141C] border border-zinc-200/90 dark:border-white/[0.08] focus:border-violet-500/60 focus:ring-2 focus:ring-violet-500/20 outline-none text-[13px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 transition-all"
        />
        {query && (
          <button
            onClick={() => onQueryChange('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Color Family Filter Dots */}
      <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-zinc-100/90 dark:bg-white/[0.025] border border-zinc-200/80 dark:border-white/[0.06]">
        {COLOR_PALETTE_DOTS.map((dot) => {
          const active = selectedColor === dot.id;
          return (
            <button
              key={dot.id}
              onClick={() => onSelectColor(active ? undefined : dot.id)}
              title={`按${dot.label}色系筛选`}
              className={`w-4 h-4 rounded-full transition-transform border border-black/15 dark:border-white/20 cursor-pointer ${
                active
                  ? `scale-125 ring-2 ring-offset-2 ring-offset-white dark:ring-offset-[#0B0B10] ${dot.ring}`
                  : 'hover:scale-115 opacity-85 hover:opacity-100'
              }`}
              style={{ backgroundColor: dot.swatch }}
            />
          );
        })}
        {selectedColor && (
          <button
            onClick={() => onSelectColor(undefined)}
            title="清除色系筛选"
            className="ml-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-100"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* Sort & Primary Capture CTA */}
      <div className="flex items-center gap-2.5 shrink-0">
        <div className="relative flex items-center">
          <ArrowUpDown className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 absolute left-2.5 pointer-events-none" />
          <select
            value={sort}
            onChange={(e) => onSortChange(e.target.value as SortMode)}
            className="h-9 pl-8 pr-3 rounded-lg bg-zinc-100/90 dark:bg-[#14141C] border border-zinc-200/90 dark:border-white/[0.08] text-[12px] text-zinc-700 dark:text-zinc-300 outline-none focus:border-violet-500/50 cursor-pointer"
          >
            <option value="relevance">
              {query.trim() ? '相关度优先' : '默认（搜词按相关度）'}
            </option>
            <option value="updated_desc">最近更新</option>
            <option value="created_desc">最新收录</option>
            <option value="created_asc">最早收录</option>
            <option value="title_asc">标题 A-Z</option>
          </select>
        </div>

        <button
          onClick={onOpenCapture}
          className="h-9 px-3.5 rounded-lg bg-violet-600 hover:bg-violet-500 active:bg-violet-700 text-white text-[13px] font-medium flex items-center gap-1.5 shadow-sm shadow-violet-600/25 transition-all cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>收录</span>
        </button>
      </div>
    </header>
  );
};
