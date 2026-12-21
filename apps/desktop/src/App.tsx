import React from 'react';
import type { SegmentMatch } from '@visualbrew/core';
import type {
  CardSummary,
  ColorFamily,
  DoctorReport,
  LibraryInfo,
  LibraryStats,
} from './types/electron';
import { Sidebar, type ActiveFilter } from './components/Sidebar';
import { TopBar, type SortMode } from './components/TopBar';
import { GalleryGrid } from './components/GalleryGrid';
import { CardDetailModal } from './components/CardDetailModal';
import { DictionaryModal } from './components/DictionaryModal';
import { CaptureForm } from './components/CaptureForm';
import { SettingsModal } from './components/SettingsModal';

function applyThemeClass(theme: 'light' | 'dark'): void {
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

const QuickCaptureView: React.FC = () => {
  React.useEffect(() => {
    void window.visualbrew.getLibraryInfo().then((info) => {
      applyThemeClass(info.config.theme === 'dark' ? 'dark' : 'light');
    });
  }, []);

  return (
    <div className="h-screen w-screen bg-white dark:bg-[#111118] border border-zinc-200 dark:border-white/[0.1] p-4 flex flex-col justify-between drag-region overflow-y-auto">
      <div className="no-drag">
        <CaptureForm
          compact
          onSuccess={() => {
            void window.visualbrew.closeQuickCapture();
          }}
          onCancel={() => {
            void window.visualbrew.closeQuickCapture();
          }}
        />
      </div>
    </div>
  );
};

export const App: React.FC = () => {
  const isQuickCaptureMode = window.location.hash.includes('mode=quick-capture');
  if (isQuickCaptureMode) {
    return <QuickCaptureView />;
  }
  return <MainGalleryApp />;
};

const MainGalleryApp: React.FC = () => {
  const [cards, setCards] = React.useState<CardSummary[]>([]);
  const [stats, setStats] = React.useState<LibraryStats | null>(null);
  const [libraryInfo, setLibraryInfo] = React.useState<LibraryInfo | null>(null);
  const [doctor, setDoctor] = React.useState<DoctorReport | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [theme, setTheme] = React.useState<'light' | 'dark'>('light');

  const [filter, setFilter] = React.useState<ActiveFilter>({});
  const [query, setQuery] = React.useState('');
  const [debouncedQuery, setDebouncedQuery] = React.useState('');
  const [selectedColor, setSelectedColor] = React.useState<ColorFamily | undefined>();
  const [sort, setSort] = React.useState<SortMode>('relevance');

  const [selectedCardId, setSelectedCardId] = React.useState<string | null>(null);
  const [selectedSegment, setSelectedSegment] = React.useState<SegmentMatch>();
  const [selectedRegion, setSelectedRegion] = React.useState<string>();
  const [dictionary, setDictionary] = React.useState<string | null>(null);
  const [captureOpen, setCaptureOpen] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [isProcessingMedia, setIsProcessingMedia] = React.useState(false);
  const [toast, setToast] = React.useState<string | null>(null);

  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const toastTimerRef = React.useRef<number | null>(null);
  const searchSeqRef = React.useRef(0);

  React.useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setDebouncedQuery('');
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [query]);

  const showToast = React.useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3000);
  }, []);

  const handleChangeTheme = React.useCallback(async (next: 'light' | 'dark') => {
    setTheme(next);
    applyThemeClass(next);
    await window.visualbrew.updateLibraryConfig({ theme: next });
  }, []);

  const refreshCards = React.useCallback(async () => {
    const seq = ++searchSeqRef.current;
    setLoading(true);
    try {
      const list = await window.visualbrew.searchCards({
        q: debouncedQuery || undefined,
        status: filter.status,
        type: filter.type,
        visual_source: filter.visual_source,
        video_mode: filter.video_mode,
        tag: filter.tag,
        color: selectedColor,
        sort: sort === 'relevance' ? (debouncedQuery ? 'relevance' : 'updated_desc') : sort,
      });
      if (seq === searchSeqRef.current) {
        setCards(list);
      }
    } finally {
      if (seq === searchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [debouncedQuery, filter, selectedColor, sort]);

  const refreshStats = React.useCallback(async () => {
    const st = await window.visualbrew.getLibraryStats();
    setStats(st);
  }, []);

  const refreshMeta = React.useCallback(async () => {
    const [info, doc] = await Promise.all([
      window.visualbrew.getLibraryInfo(),
      window.visualbrew.checkDoctor(),
    ]);
    setLibraryInfo(info);
    setDoctor(doc);
    const resolvedTheme = info.config.theme === 'dark' ? 'dark' : 'light';
    setTheme(resolvedTheme);
    applyThemeClass(resolvedTheme);
  }, []);

  const refreshCardsAndStats = React.useCallback(async () => {
    await Promise.all([refreshCards(), refreshStats()]);
  }, [refreshCards, refreshStats]);

  const refreshAll = React.useCallback(async () => {
    await Promise.all([refreshCards(), refreshStats(), refreshMeta()]);
  }, [refreshCards, refreshStats, refreshMeta]);

  React.useEffect(() => {
    void refreshCards();
  }, [refreshCards]);

  React.useEffect(() => {
    void refreshStats();
  }, [refreshStats]);

  React.useEffect(() => {
    void refreshMeta();
  }, [refreshMeta]);

  React.useEffect(() => {
    return window.visualbrew.onLibraryChanged(({ reason }) => {
      if (reason === 'dictionary') {
        if (debouncedQuery) void refreshCards();
        return;
      }
      if (reason === 'library-switched') {
        setDictionary(null);
        setSelectedCardId(null);
      }
      void refreshCardsAndStats();
    });
  }, [refreshCardsAndStats, debouncedQuery, refreshCards]);

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (dictionary !== null) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (isInput) return;
      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key.toLowerCase() === 'n' && !selectedCardId && !settingsOpen) {
        e.preventDefault();
        setCaptureOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedCardId, settingsOpen, dictionary]);

  const handleResumeMedia = async (cardId?: string) => {
    setIsProcessingMedia(true);
    try {
      await window.visualbrew.processMedia(cardId ? { cardId } : {});
      await refreshAll();
      showToast('媒体处理队列已完成更新');
    } catch (err) {
      showToast(`媒体处理出错：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsProcessingMedia(false);
    }
  };

  const handleDropFiles = async (files: File[]) => {
    let added = 0;
    for (const file of files) {
      const electronPath = (file as File & { path?: string }).path;
      if (electronPath) {
        await window.visualbrew.addCard({ input: electronPath });
        added++;
      } else if (file.type.startsWith('image/')) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const ext = file.name.split('.').pop() || 'png';
        await window.visualbrew.addCardFromBuffer({
          bytes,
          ext,
          title: file.name.replace(/\.[^.]+$/, ''),
        });
        added++;
      }
    }
    if (added > 0) {
      await refreshCardsAndStats();
      showToast(`已极速收录 ${added} 个文件，后台提色与预处理已启动`);
    }
  };

  return (
    <div className="h-screen w-screen flex bg-[#F6F7F9] dark:bg-[#09090D] text-zinc-900 dark:text-zinc-100 overflow-hidden">
      <Sidebar
        stats={stats}
        libraryPath={libraryInfo?.library_path || ''}
        doctor={doctor}
        filter={filter}
        theme={theme}
        onToggleTheme={() =>
          void handleChangeTheme(theme === 'light' ? 'dark' : 'light')
        }
        onChangeFilter={setFilter}
        onOpenDictionary={() => setDictionary('')}
        onOpenSettings={() => setSettingsOpen(true)}
        onResumeMedia={() => void handleResumeMedia()}
        isProcessingMedia={isProcessingMedia}
        onToast={showToast}
      />

      <div className="flex-1 min-w-0 flex flex-col h-screen">
        <TopBar
          query={query}
          onQueryChange={setQuery}
          selectedColor={selectedColor}
          onSelectColor={setSelectedColor}
          sort={sort}
          onSortChange={setSort}
          onOpenCapture={() => setCaptureOpen(true)}
          searchInputRef={searchInputRef}
        />

        <GalleryGrid
          cards={cards}
          loading={loading}
          onFirstSetup={stats?.total === 0 ? () => setSettingsOpen(true) : undefined}
          onSelectCard={(card, segment, region) => {
            setSelectedCardId(card.id); setSelectedSegment(segment); setSelectedRegion(region);
          }}
          onRetryMedia={(id) => void handleResumeMedia(id)}
          onOpenCapture={() => setCaptureOpen(true)}
          onDropFiles={(files) => void handleDropFiles(files)}
        />
      </div>

      {/* Card Detail Modal */}
      {selectedCardId && (
        <CardDetailModal
          cardId={selectedCardId}
          inactive={dictionary !== null}
          onOpenDictionary={setDictionary}
          initialSegment={selectedSegment}
          initialRegion={selectedRegion}
          onClose={() => setSelectedCardId(null)}
          onChanged={() => void refreshCardsAndStats()}
          onToast={showToast}
        />
      )}

      {dictionary !== null && (
        <DictionaryModal initialTerm={dictionary} onClose={() => setDictionary(null)}
          onChanged={() => void refreshCardsAndStats()} onToast={showToast} />
      )}

      {/* In-App Capture Modal */}
      {captureOpen && (
        <div
          onClick={() => setCaptureOpen(false)}
          className="fixed inset-0 z-50 bg-black/45 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#111119] border border-zinc-200 dark:border-white/[0.1] shadow-2xl p-5"
          >
            <CaptureForm
              onSuccess={(msg) => {
                setCaptureOpen(false);
                void refreshCardsAndStats();
                showToast(msg);
              }}
              onCancel={() => setCaptureOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Settings & Doctor Modal */}
      {settingsOpen && (
        <SettingsModal
          libraryInfo={libraryInfo}
          doctor={doctor}
          theme={theme}
          onChangeTheme={(next) => void handleChangeTheme(next)}
          onClose={() => setSettingsOpen(false)}
          onRefreshAll={refreshAll}
          onToast={showToast}
        />
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-[60] px-4 py-2.5 rounded-xl bg-zinc-900 dark:bg-[#181824] border border-zinc-700 dark:border-violet-500/35 text-xs text-white dark:text-zinc-100 shadow-2xl">
          {toast}
        </div>
      )}
    </div>
  );
};
