import React from 'react';
import { Copy, Repeat, Save } from 'lucide-react';
import type { BreakdownEntry, BreakdownReview, VideoBreakdown, VideoSegment, VisualCase } from '@visualbrew/core';
import { resolveVisualTerm } from '@visualbrew/core/visual-terms';
import type { CardDetailRecord } from '../types/electron';
import { buildBreakdownAgentPrompt, formatPlaybackTime, parseRangeSeconds } from '../lib/constants';
import type { useSegmentPlayback } from './SegmentPanel';

interface Props {
  visible: boolean;
  record: CardDetailRecord;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  playback: ReturnType<typeof useSegmentPlayback>;
  cases: VisualCase[];
  onOpenDictionary: (termId: string) => void;
  showPlayer: () => void;
  onToast: (message: string) => void;
}

const action = 'inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md cursor-pointer hover:bg-violet-500/10 disabled:opacity-50 disabled:cursor-default';
const field = 'min-w-0 max-w-full px-2 py-1.5 bg-[var(--vb-surface)] border border-[var(--vb-border-strong)] rounded-md focus:border-violet-500 outline-none';
const accent = 'text-violet-700 dark:text-violet-300';
const muted = 'text-[var(--vb-text-muted)]';
const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const time = (ms: number) => formatPlaybackTime(ms / 1000);
const rangeOf = (s: VideoSegment) => time(s.start_ms) + '-' + time(s.end_ms);

function RequestForm({ record, videoRef, onToast }: Props) {
  const { segments, frontmatter: fm } = record.card;
  const [scope, setScope] = React.useState('whole');
  const [start, setStart] = React.useState('');
  const [end, setEnd] = React.useState('');
  const mark = segments.find(s => s.id === scope);
  const copy = async () => {
    let range = mark ? rangeOf(mark) : null;
    if (scope === 'range') {
      const from = parseRangeSeconds(start);
      const to = parseRangeSeconds(end);
      if (from === null || to === null || from >= to) return onToast('请填写有效起止时间，如 00:03.125，结束须晚于开始');
      const duration = record.paths.original && videoRef.current?.duration;
      if (to > (fm.duration_sec ?? Infinity) || (duration && to > duration)) return onToast('结束时间超过原件时长');
      range = start.trim() + '-' + end.trim();
    } else if (scope !== 'whole' && !mark) {
      return onToast('片段引用已失效，请重新选择');
    }
    try {
      await window.visualbrew.copyText(buildBreakdownAgentPrompt(fm.id, fm.title, 'video', range, mark?.id), true);
      onToast('已复制拆解指令，发给 Agent 执行后这里会自动更新');
    } catch (e) {
      onToast(message(e));
    }
  };
  return <div className="space-y-2">
    <div className="flex gap-2">
      <select aria-label="拆解范围" className={field + ' flex-1'} value={scope} onChange={e => setScope(e.target.value)}>
        <option value="whole">整条视频</option>
        <option value="range">自选区间</option>
        {segments.map(s => <option key={s.id} value={s.id}>{rangeOf(s)} · {s.note || '收藏片段'}</option>)}
        {scope !== 'whole' && scope !== 'range' && !mark && <option value={scope}>原标记已删除</option>}
      </select>
      <button className={action + ' bg-violet-600 hover:bg-violet-500 text-white shrink-0'} onClick={copy}>
        <Copy size={13}/>复制拆解指令
      </button>
    </div>
    {scope === 'range' && <div className="flex flex-wrap gap-2">
      {(['起点', '终点'] as const).map((label, i) => {
        const set = i ? setEnd : setStart;
        return <div key={label} className="flex items-center gap-1">
          <input aria-label={'拆解' + label} value={i ? end : start} onChange={e => set(e.target.value)}
            className={field + ' font-mono w-24'} placeholder="00:00.000"/>
          <button className={action} onClick={() => {
            const video = videoRef.current;
            if (!record.paths.original || !video?.readyState) return onToast('请先打开播放器，等待原件加载');
            set(formatPlaybackTime(video.currentTime));
          }}>当前作{label}</button>
        </div>;
      })}
    </div>}
    <p className={muted}>把指令发给 Agent。执行后会自动显示讲解，可继续播放和收藏。</p>
  </div>;
}

export function BreakdownPanel(props: Props) {
  const { visible, record, playback, showPlayer, onToast } = props;
  const cardId = record.card.frontmatter.id;
  const [data, setData] = React.useState<VideoBreakdown>();
  const [error, setError] = React.useState('');
  const [concept, setConcept] = React.useState('');
  const [selected, setSelected] = React.useState<string>();
  const load = React.useCallback(async () => {
    try {
      setData(await window.visualbrew.getBreakdown(cardId));
      setError('');
    } catch (e) {
      setError(message(e));
    }
  }, [cardId]);
  React.useEffect(() => {
    if (!visible) return;
    void load();
    return window.visualbrew.onLibraryChanged(load);
  }, [visible, load]);

  const latest = data?.latest;
  const entries = [...(data?.entries ?? [])].sort((a, b) => a.start_ms - b.start_ms);
  const concepts = new Set(entries.map(e => e.term_id ?? 'plain'));
  const latestTime = data?.entries[0]?.created_at;
  const active = entries.find(e => e.id === selected) ?? entries.find(e => e.created_at === latestTime);
  const original = record.paths.original;
  return <section hidden={!visible} aria-label="视觉拆解"
    className="flex-1 min-h-0 overflow-y-auto p-4 text-xs leading-relaxed space-y-3 break-words">
    <RequestForm {...props}/>
    <div className="flex items-center justify-between gap-2">
      <span role="status" className={latest?.error ? 'text-amber-600 dark:text-amber-300' : muted}>
        {latest ? (latest.range || '整条') + ' · ' + ({
          processing: 'Agent 处理中', failed: '拆解失败', missing: '缺少素材', ready: '已完成',
        })[latest.status] : data ? '尚未拆解' : ''}
        {latest?.error && ' · ' + latest.error + '。可重新复制指令重试。'}
      </span>
      <button className={action + ' shrink-0'} onClick={load}>刷新</button>
    </div>
    {error && <div role="alert" className="text-rose-500">{error}</div>}
    {!original && <p className="text-amber-600 dark:text-amber-300">本地原件未就绪，无法核对区间。静音预览最多覆盖开头 12 秒，请先补做媒体。</p>}
    {latest?.has_audio === false && <p className={muted}>原件无音轨，无法判断声音和画面的配合。</p>}
    {entries.length > 0 && <>
      <div className="flex items-center gap-2 border-t border-[var(--vb-border)] pt-3">
        <strong className="shrink-0">讲解 · {entries.length}</strong>
        <select className={field + ' ml-auto'} aria-label="按概念筛选" value={concept} onChange={e => {
          setConcept(e.target.value);
          setSelected(entries.find(item => !e.target.value || (item.term_id ?? 'plain') === e.target.value)?.id);
        }}>
          <option value="">全部 · 按时间</option>
          {[...concepts].map(id => <option key={id} value={id}>{resolveVisualTerm(id)?.zh ?? '仅画面描述'}</option>)}
        </select>
      </div>
      {entries.map(entry => {
        const playing = playback.target?.lessonId === entry.id;
        const expanded = active === entry;
        const term = entry.term_id && resolveVisualTerm(entry.term_id);
        const association = props.cases.find(c => c.term_id === entry.term_id && c.position.kind === 'video' &&
          c.position.start_ms === entry.start_ms && c.position.end_ms === entry.end_ms);
        return <article key={entry.id} hidden={!!concept && concept !== (entry.term_id ?? 'plain')}
          className={'border rounded-xl overflow-hidden ' + (expanded ? 'border-violet-500/40' : 'border-[var(--vb-border)]')}>
          <button aria-expanded={expanded} className="w-full p-3 text-left space-y-1 hover:bg-violet-500/5 cursor-pointer"
            onClick={() => {
              setSelected(entry.id);
              if (!original) return;
              showPlayer();
              playback.select(playing ? null : {
                lessonId: entry.id, start_ms: entry.start_ms, end_ms: entry.end_ms, loop: true,
              });
            }}>
            <span className={'flex items-center gap-1.5 ' + accent}>
              <span className="font-mono">{entry.range}</span>
              {original && <><Repeat size={13}/>{playing ? '退出循环' : '循环观看'}</>}
              <span className={'ml-auto text-[10px] ' + muted}>{new Date(entry.created_at).toLocaleString()}</span>
            </span>
            <span className="block font-medium text-sm">{entry.observation}</span>
            <span className={'block ' + muted}>{term ? term.zh + ' · ' + term.en : '仅画面描述'}
              {entry.review?.correction && ' · 已纠错'}</span>
          </button>
          {term && <button className={action + ' mx-2 mb-2 ' + accent}
            onClick={() => props.onOpenDictionary(association?.replacement ?? term.id)}>
            {association?.replacement ? '已更正为' + resolveVisualTerm(association.replacement)?.zh :
              association?.status === 'rejected' ? '关联已驳回' : '查看同类案例'}
          </button>}
          <div hidden={!expanded}>
            <LessonDetail entry={entry} record={record} onToast={onToast} onSaved={setData}/>
          </div>
        </article>;
      })}
    </>}
  </section>;
}

function LessonDetail({ entry, record, onToast, onSaved }: Pick<Props, 'record' | 'onToast'> & {
  entry: BreakdownEntry;
  onSaved: (data: VideoBreakdown) => void;
}) {
  const { frontmatter: fm, segments } = record.card;
  const term = entry.term_id ? resolveVisualTerm(entry.term_id) : undefined;
  const [draft, setDraft] = React.useState<{ expected: BreakdownReview | null; value: BreakdownReview }>();
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');
  const mark = segments.find(s => s.id === entry.segment_id);
  const stale = entry.segment_id && (!mark || mark.start_ms !== entry.segment_bounds?.start_ms ||
    mark.end_ms !== entry.segment_bounds.end_ms);
  const value = draft?.value ?? entry.review ?? {
    description: entry.description, correction: '', borrow: '', avoid: '',
  };
  const change = (key: keyof BreakdownReview, text: string) => setDraft({
    expected: draft ? draft.expected : entry.review, value: { ...value, [key]: text },
  });
  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      onSaved(await window.visualbrew.reviewBreakdown(fm.id, entry.id, draft.expected, value));
      setDraft(undefined);
      setError('');
      onToast('已保存个人修改，原讲解已保留');
    } catch (e) {
      setError(message(e));
    } finally {
      setSaving(false);
    }
  };
  const copy = async (reference: boolean) => {
    const borrow = value.borrow || mark?.borrow;
    const avoid = value.avoid || mark?.avoid;
    const text = reference ? [
      '请只参考 VisualBrew《' + fm.title + '》本地原件 ' + entry.range + '。按原件核实画面。',
      'vbrew get ' + fm.id + ' --json',
      mark && '先核对收藏片段 vbrew get ' + fm.id + ' --segment ' + mark.id + ' --json，标记失效或区间变动请提醒我。',
      entry.source_range && entry.source_range !== entry.range && '源时间 ' + entry.source_range + '，无需再加偏移。',
      record.paths.original || '原件缺失，暂时无法核实该段。',
      'vbrew clip ' + fm.id + ' --range ' + entry.range + ' --json',
      'vbrew frames ' + fm.id + ' --range ' + entry.range + ' --fps 4 --json',
      fm.user_note && '卡片备注 ' + fm.user_note,
      mark?.note && '片段备注 ' + mark.note,
      borrow && '想借鉴 ' + borrow, avoid && '避免 ' + avoid,
      value.correction && '我的纠错 ' + value.correction,
      '创作描述 ' + value.description,
    ].filter(Boolean).join('\n') : value.description;
    try {
      await window.visualbrew.copyText(text, reference);
      onToast(reference ? '已复制原片区间和个人取舍' : '已复制创作描述');
    } catch (e) {
      onToast(message(e));
    }
  };
  return <div className="border-t border-[var(--vb-border)] px-3 py-3 space-y-3">
    {stale && <p className="text-amber-600 dark:text-amber-300">标记已删除或区间已修改，引用失效。此处仍按拆解时的时间回看。</p>}
    {entry.review?.correction && <p className="font-medium">我的纠错 · {entry.review.correction}</p>}
    {term && <div className="bg-violet-500/5 rounded-lg p-2 space-y-1">
      <div className={accent}>{term.kind === 'standard' ? '通行术语' : '描述性说法'} · {term.explanation}</div>
      {term.source && <button className="underline cursor-pointer" onClick={() => window.visualbrew.openExternal(term.source!)}>查阅定义出处</button>}
      <details>
        <summary className="cursor-pointer">比较易混淆概念</summary>
        {term.compare.map(id => {
          const other = resolveVisualTerm(id);
          return other && <p key={id} className="mt-1"><strong>{other.zh} · {other.en}</strong> {other.cues}</p>;
        })}
      </details>
    </div>}
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2">
      {[
        ['看过什么', entry.evidence + (entry.has_audio === false ? '（无音轨）' : entry.has_audio === null ? '（音轨未核实）' : '')],
        ['判断依据', entry.basis], ['仍不确定', entry.uncertainty], ['表达效果', entry.effect],
        ['适合', entry.suitable], ['不适合', entry.unsuitable], ['实现建议', entry.suggestion],
      ].map(([label, text]) => text && <React.Fragment key={label}>
        <dt className={muted}>{label}</dt><dd className="min-w-0">{text}</dd>
      </React.Fragment>)}
    </dl>
    <fieldset disabled={saving} className="space-y-2 min-w-0 border-t border-[var(--vb-border)] pt-2">
      <div className="flex items-center justify-between">
        <strong>我的创作描述</strong>
        <button className={action} onClick={() => copy(false)}><Copy size={13}/>复制描述</button>
      </div>
      <textarea className={field + ' w-full'} rows={3} aria-label="我的创作描述" value={value.description}
        onChange={e => change('description', e.target.value)}/>
      {value.description !== entry.description && <p className={muted}>原句 · {entry.description}</p>}
      <input className={field + ' w-full'} aria-label="我的纠错" placeholder="我的纠错 · 术语、依据或其他可能" value={value.correction}
        onChange={e => change('correction', e.target.value)}/>
      <div className="grid grid-cols-2 gap-2">
        <input className={field} aria-label="想借鉴" placeholder={mark?.borrow || '想借鉴什么'} value={value.borrow}
          onChange={e => change('borrow', e.target.value)}/>
        <input className={field} aria-label="避免" placeholder={mark?.avoid || '避免什么'} value={value.avoid}
          onChange={e => change('avoid', e.target.value)}/>
      </div>
      {error && <p role="alert" className="text-rose-500">{error}</p>}
      <div className="flex items-center flex-wrap gap-1">
        <button className={action} disabled={!draft || !value.description.trim()} onClick={save}><Save size={13}/>保存个人修改</button>
        {draft && <button className={action} onClick={() => { setDraft(undefined); setError(''); }}>撤销</button>}
        <button className={action + ' ml-auto bg-violet-500/10 ' + accent} disabled={!!stale}
          onClick={() => copy(true)}><Copy size={13}/>引用区间与取舍</button>
      </div>
    </fieldset>
  </div>;
}
