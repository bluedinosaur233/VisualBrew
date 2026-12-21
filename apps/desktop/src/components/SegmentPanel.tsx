import React from 'react';
import { BookmarkPlus, Copy, Pencil, Play, Repeat, Trash2 } from 'lucide-react';
import type { SegmentChange, VideoSegment, VisualCase } from '@visualbrew/core';
import { resolveVisualTerm } from '@visualbrew/core/visual-terms';
import type { CardDetailRecord } from '../types/electron';
import { formatPlaybackTime, parseRangeSeconds } from '../lib/constants';

type Target = { id?: string | null; lessonId?: string; start_ms: number; end_ms: number | null; loop?: boolean };
type Player = React.RefObject<HTMLVideoElement | null>;

export const POINT_PREVIEW_SECONDS = 5;

export function useSegmentPlayback(
  videoRef: Player, record: CardDetailRecord | null, visible: boolean,
  initial: Target | undefined, toast: (text: string) => void,
  highlights: readonly { start_ms: number }[]
) {
  const [target, select] = React.useState<Target | null>(initial ?? null);
  // Resolve saved IDs against the latest card, including when a search result is stale.
  const current = target?.id ? record?.card.segments.find(s => s.id === target.id) : target;
  const start = current?.start_ms;
  const end = current?.end_ms;
  // A single timestamp has no verified end. Bound only its playback, never
  // the saved note or search range. Notes may be out of chronological order.
  const playbackEnd = start !== undefined && end === null
    ? highlights.reduce((limit, h) => h.start_ms > start ? Math.min(limit, h.start_ms) : limit,
        start + POINT_PREVIEW_SECONDS * 1000)
    : end;
  const original = record?.paths.original;
  const loaded = Boolean(record);

  React.useEffect(() => {
    if (!target || !loaded || !visible) return;
    const video = videoRef.current;
    function stop(message: string) {
      select(null);
      toast(message);
    }
    if (start === undefined || playbackEnd == null) return stop('片段引用已失效，原标记已删除');
    if (!video || (!original && end != null)) return stop('本地原件缺失，无法播放此区间');
    const from = start / 1000;
    let to = playbackEnd / 1000;
    let disposed = false;
    let timer = 0;
    const play = () => {
      void video.play().catch(() => {
        if (!disposed) stop('播放失败，请检查原件或手动播放');
      });
    };
    // Re-arm on media events after a seek, pause or rate change. Video may keep
    // playing even when Chromium stops rendering animation frames in the background.
    const events = ['timeupdate', 'playing', 'seeked', 'ratechange', 'ended'];
    const check = () => {
      window.clearTimeout(timer);
      if (disposed || video.seeking) return;
      if (video.currentTime >= to || video.ended) {
        if (!target.loop) {
          video.pause();
          if (video.currentTime !== to) video.currentTime = to;
          select(null);
          return;
        }
        video.currentTime = from;
        if (video.paused) play();
      } else if (!video.paused && video.playbackRate > 0) {
        const remaining = (to - video.currentTime) * 1000 / video.playbackRate;
        timer = window.setTimeout(check, Math.max(5, remaining));
      }
    };
    const seek = () => {
      if (end === null) to = Math.min(to, video.duration);
      if (from >= video.duration || to > video.duration) {
        return stop('此时间超出了当前视频时长');
      }
      video.currentTime = from;
      for (const event of events) video.addEventListener(event, check);
      play();
    };
    const failed = () => stop('无法读取视频，请检查本地原件');
    if (video.error) return failed();
    if (video.readyState >= 1) seek();
    else video.addEventListener('loadedmetadata', seek, { once: true });
    video.addEventListener('error', failed);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      for (const event of events) video.removeEventListener(event, check);
      video.removeEventListener('loadedmetadata', seek);
      video.removeEventListener('error', failed);
    };
  }, [videoRef, visible, loaded, original, start, end, playbackEnd, target, toast]);
  return { target, select };
}

interface Props {
  record: CardDetailRecord;
  videoRef: Player;
  playback: ReturnType<typeof useSegmentPlayback>;
  onSaved: (record: CardDetailRecord) => void;
  cases: VisualCase[];
  onOpenDictionary: (termId: string) => void;
  onToast: (text: string) => void;
}

const time = (ms: number) => formatPlaybackTime(ms / 1000);
const inputClass = 'min-w-0 rounded-md px-2 py-1.5 bg-white dark:bg-black/20 border border-zinc-200 dark:border-white/10 focus:border-violet-500 outline-none';
const buttonClass = 'inline-flex items-center justify-center gap-1 rounded-md px-2 py-1.5 hover:bg-violet-500/10 hover:text-violet-600 dark:hover:text-violet-300 cursor-pointer disabled:opacity-45';

export function SegmentPanel({ record, videoRef, playback, onSaved, onToast, cases, onOpenDictionary }: Props) {
  const { target, select } = playback;
  const { segments, frontmatter: fm } = record.card;
  const [editor, setEditor] = React.useState<{
    expected?: VideoSegment; start: string; end: string; note: string; borrow: string; avoid: string; tags: string;
  } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const panel = React.useRef<HTMLElement>(null);
  const original = record.paths.original;
  const currentTime = () => {
    const video = videoRef.current;
    if (!original || !video || video.readyState < 1) {
      onToast('请等待本地原件加载完成');
      return '';
    }
    return formatPlaybackTime(Math.min(video.currentTime, fm.duration_sec ?? Infinity));
  };
  const open = (s?: VideoSegment) => {
    panel.current?.scrollTo(0, 0);
    setError('');
    select(null);
    setEditor({
      expected: s, start: s ? time(s.start_ms) : currentTime(), end: s ? time(s.end_ms) : '',
      note: s?.note ?? '', borrow: s?.borrow ?? '', avoid: s?.avoid ?? '', tags: s?.tags.join(', ') ?? '',
    });
  };
  const apply = async (change: SegmentChange) => {
    setBusy(true);
    setError('');
    try {
      const updated = await window.visualbrew.changeSegment(
        fm.id, change, original ? videoRef.current?.duration : undefined
      );
      select(null);
      onSaved(updated);
      setEditor(null);
      onToast(change.action === 'delete' ? '已删除标记，原件和其他片段已保留' : '片段已保存到 card.md');
    } catch (e) {
      panel.current?.scrollTo(0, 0);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const submitDraft = (preview: boolean) => {
    if (!editor) return;
    const start = parseRangeSeconds(editor.start);
    const end = parseRangeSeconds(editor.end);
    if (start === null || end === null || end <= start) {
      return setError('请输入分:秒或分:秒.毫秒，结束时间须晚于开始时间');
    }
    if (end > (fm.duration_sec ?? Infinity) || (original && end > (videoRef.current?.duration ?? Infinity))) {
      return setError('结束时间超过了本地原件时长');
    }
    setError('');
    const draft = {
      start_ms: Math.round(start * 1000), end_ms: Math.round(end * 1000),
      note: editor.note, borrow: editor.borrow, avoid: editor.avoid, tags: editor.tags.split(/[,，]/),
    };
    if (preview) return select(draft);
    void apply(editor.expected ? { action: 'edit', expected: editor.expected, draft } : { action: 'add', draft });
  };
  const copy = async (id: string) => {
    try {
      const ref = await window.visualbrew.resolveSegment(fm.id, id);
      const s = ref.segment;
      await window.visualbrew.copyText([
        '请只参考 VisualBrew《' + ref.title + '》中的收藏片段。先核对最新标记，若引用失效请提示我并停止使用该段。',
        'vbrew get ' + fm.id + ' --segment ' + s.id + ' --json',
        '本地原件区间 ' + s.range + (s.source_range && s.source_range !== s.range ? '（源时间 ' + s.source_range + '，无需再加偏移）' : ''),
        s.note && '备注 ' + s.note, s.borrow && '想借鉴 ' + s.borrow, s.avoid && '避免 ' + s.avoid,
        s.tags.length ? '标签 ' + s.tags.join('、') : '',
        ref.original ? '原件 ' + ref.original : '本地原件缺失，请先检查媒体状态。',
        '按需取样 vbrew frames ' + fm.id + ' --segment ' + s.id + ' --fps 4 --json',
        '按需导出 vbrew clip ' + fm.id + ' --segment ' + s.id + ' --json',
      ].filter(Boolean).join('\n'), true);
      onToast('已复制片段引用和个人取舍');
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section ref={panel} className="max-h-[35vh] overflow-y-auto border-t border-zinc-200 dark:border-white/10 bg-white dark:bg-[#111119] px-4 pb-2 text-xs space-y-2">
      <div className="sticky top-0 bg-inherit flex flex-wrap items-center gap-2 py-1">
        <strong>收藏片段 · {segments.length}</strong>
        {target && (
          <button className={buttonClass + ' bg-violet-500/15'} onClick={() => select(null)}>
            {target.loop ? '退出循环' : '退出预览'}
          </button>
        )}
        {!original && <span className="text-amber-600">原件未就绪，暂不能预览区间</span>}
        {!editor && <button className={buttonClass + ' ml-auto bg-violet-500/10 text-violet-700 dark:text-violet-300'}
          disabled={!original || busy} onClick={() => open()}>
          <BookmarkPlus size={14} />从当前标记起点
        </button>}
      </div>
      {error && <div role="alert" className="text-rose-600 dark:text-rose-300 break-words">{error}</div>}
      {editor && <fieldset disabled={busy} className="space-y-2 min-w-0">
        <div className="flex flex-wrap items-center gap-1">
          {(['start', 'end'] as const).map(key => {
            const label = key === 'start' ? '起点' : '终点';
            return <React.Fragment key={key}>
              <input className={inputClass + ' w-24 font-mono'} aria-label={label} placeholder="00:00.000"
                value={editor[key]} onChange={e => setEditor({ ...editor, [key]: e.target.value })} />
              <button className={buttonClass} disabled={!original} onClick={() => {
                const value = currentTime();
                if (value) setEditor({ ...editor, [key]: value });
              }}>当前作{label}</button>
            </React.Fragment>;
          })}
          <button className={buttonClass} disabled={!original} onClick={() => submitDraft(true)}><Play size={13}/>预览</button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {([['note', '片段备注'], ['tags', '标签，逗号分隔'], ['borrow', '想借鉴什么'], ['avoid', '避免什么']] as const)
            .map(([key, label]) => <input key={key} aria-label={label} className={inputClass}
              value={editor[key]} placeholder={label + '（选填）'}
              onChange={e => setEditor({ ...editor, [key]: e.target.value })} />)}
        </div>
        <div className="flex justify-end gap-2">
          <button className={buttonClass} onClick={() => { setEditor(null); select(null); setError(''); }}>取消</button>
          <button className="rounded-md bg-violet-600 hover:bg-violet-500 text-white px-3 py-1.5 cursor-pointer"
            onClick={() => submitDraft(false)}>{editor.expected ? '保存片段修改' : '保存片段'}</button>
        </div>
      </fieldset>}
      {[...segments].sort((a, b) => a.start_ms - b.start_ms).map(s => (
        <div key={s.id} className={'border-t border-zinc-200 dark:border-white/10 py-1 ' +
          (target?.id === s.id ? 'bg-violet-500/10' : '')}>
          <div className="flex items-center gap-1 flex-wrap">
            <button className={buttonClass + ' font-mono text-violet-700 dark:text-violet-300'}
              disabled={!original} onClick={() => select(s)}>
              <Play size={13}/>{time(s.start_ms)}–{time(s.end_ms)}
            </button>
            <button className={buttonClass} disabled={!original} onClick={() => select({ ...s, loop: true })}>
              <Repeat size={13}/>循环
            </button>
            <button className={buttonClass + ' ml-auto'} onClick={() => void copy(s.id)}><Copy size={13}/>复制给 Agent</button>
            <button className={buttonClass} disabled={!!editor || busy} onClick={() => open(s)}><Pencil size={13}/>编辑</button>
            <button className={buttonClass + ' text-rose-500'} disabled={!!editor || busy} onClick={() => {
              if (window.confirm('删除这条标记？已有案例将保留，对此标记的引用会失效。原件和其他片段不受影响。')) {
                void apply({ action: 'delete', expected: s });
              }
            }}><Trash2 size={13}/>删除标记</button>
          </div>
          <p className="px-2 break-words leading-relaxed text-zinc-600 dark:text-zinc-300">
            {[s.note, s.borrow && '借鉴 ' + s.borrow, s.avoid && '避免 ' + s.avoid,
              ...s.tags.map(tag => '#' + tag)].filter(Boolean).join(' · ')}
          </p>
          {cases.filter(c => c.status !== 'rejected' && c.position.kind === 'video' &&
            c.position.start_ms === s.start_ms && c.position.end_ms === s.end_ms).map(c =>
            <button key={c.key} className={buttonClass + ' text-violet-600 dark:text-violet-300'}
              onClick={() => onOpenDictionary(c.term_id)}>
              {resolveVisualTerm(c.term_id)?.zh} · 同类案例
            </button>)}
        </div>
      ))}
    </section>
  );
}
