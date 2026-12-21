import React from 'react';
import { ArrowUpRight, BookOpen, Bookmark, Check, Layers, RefreshCw, Search, X } from 'lucide-react';
import type { DictionaryChange, VisualCase, VisualDictionary, VisualTerm } from '@visualbrew/core';
import { findVisualTerms, resolveVisualTerm, VISUAL_TERMS } from '@visualbrew/core/visual-terms';
import { useDictionary } from '../lib/useDictionary';
import { CardDetailModal } from './CardDetailModal';

const categories = { camera: '运镜', transition: '转场', effect: '特效', style: '视觉风格', type: '字体' };
const media = { video: '视频', web: '网页', image: '图片', prompt: '提示词' };
const button = 'inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 cursor-pointer hover:bg-violet-500/10 disabled:opacity-50 disabled:cursor-default';
const accent = 'text-violet-700 dark:text-violet-300';
const muted = 'text-zinc-500 dark:text-zinc-400';
const field = 'min-w-0 bg-[var(--vb-surface)] border border-[var(--vb-border-strong)] rounded-lg px-2.5 py-2 outline-none focus:border-violet-500';
const panel = 'rounded-xl border border-[var(--vb-border)] bg-[var(--vb-surface)] p-4';
const active = ' bg-violet-500/10 ' + accent;
const valid = (c: VisualCase) => c.status === 'confirmed' && !c.unavailable;
type Change = (change: DictionaryChange) => Promise<boolean>;

interface Props {
  initialTerm: string;
  onClose: () => void;
  onToast: (message: string) => void;
  onChanged: () => void;
}

export function DictionaryModal({ initialTerm, onClose, onToast, onChanged }: Props) {
  const { data, error, refresh } = useDictionary();
  const [query, setQuery] = React.useState('');
  const [category, setCategory] = React.useState('');
  const [favorites, setFavorites] = React.useState(false);
  const [selected, setSelected] = React.useState(initialTerm);
  const [board, setBoard] = React.useState(false);
  const [preview, setPreview] = React.useState<VisualCase>();
  const [drafts, setDrafts] = React.useState<Record<string, { value: string; expected: string }>>({});
  const [busy, setBusy] = React.useState(false);
  const close = () => {
    if (!Object.keys(drafts).length || window.confirm('还有未保存的个人解释，确定放弃修改并关闭词典？')) onClose();
  };
  React.useEffect(() => {
    if (preview) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.isComposing) close(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const change: Change = async action => {
    setBusy(true);
    try {
      await window.visualbrew.changeDictionary(action);
      return true;
    } catch (e) {
      onToast(String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const go = (id: string) => {
    setPreview(undefined);
    setBoard(false);
    setCategory('');
    setQuery('');
    setFavorites(false);
    setSelected(id);
  };
  const open = async (item: VisualCase) => {
    // Check again on navigation, including deleted marks and missing originals.
    const current = await window.visualbrew.getDictionary(item.card_id).catch(e => {
      onToast(String(e));
      return null;
    });
    if (!current) return;
    const latest = current.cases.find(c => c.key === item.key);
    if (!latest || latest.unavailable || latest.status === 'rejected') {
      void refresh();
      return onToast(latest?.unavailable ?? '案例已失效，请重新选择');
    }
    setPreview(latest);
  };

  const byTerm = new Map<string, VisualCase[]>();
  for (const c of data?.cases ?? []) {
    if (!byTerm.has(c.term_id)) byTerm.set(c.term_id, []);
    byTerm.get(c.term_id)!.push(c);
  }
  const terms = findVisualTerms(query).filter(t => (!category || t.category === category) &&
    (!favorites || data?.terms[t.id]?.favorite));
  const term = terms.find(t => t.id === selected) ??
    terms.find(t => byTerm.get(t.id)?.some(valid)) ??
    terms.find(t => byTerm.has(t.id)) ?? terms[0];
  const personal = data?.terms[term?.id];
  const draft = drafts[term?.id];
  const note = personal?.note ?? '';
  const editNote = (value?: string) => setDrafts(prev => {
    const next = { ...prev };
    if (value === undefined || value === note) delete next[term.id];
    else next[term.id] = { value, expected: draft?.expected ?? note };
    return next;
  });
  const saveNote = async () => {
    if (draft && await change({ action: 'note', term_id: term.id, ...draft })) {
      editNote();
      onToast('已保存个人解释');
    }
  };
  return <>
    <div inert={!!preview} className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-5"
      onClick={close}>
      <section aria-label="个人视觉词典" role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}
        className="w-full max-w-[1120px] h-[88vh] flex flex-col rounded-2xl shadow-2xl overflow-hidden bg-[var(--vb-bg)] text-xs">
        <header className="flex gap-2 items-center border-b border-[var(--vb-border)] bg-[var(--vb-surface)] px-5 py-3">
          <BookOpen size={18} className={accent}/><h2 className="text-base font-semibold mr-auto">个人视觉词典</h2>
          <button className={button + (board ? active : '')} aria-pressed={board}
            onClick={() => setBoard(!board)}><Layers size={15}/>参考板 · {data?.board.length ?? 0}</button>
          <button aria-label="刷新词典" title="重新读取本地记录" className={button} onClick={refresh}><RefreshCw size={15}/></button>
          <button aria-label="关闭词典" className={button} onClick={close}><X size={18}/></button>
        </header>
        {error && <p role="alert" className="p-3 text-rose-500">{error}</p>}
        {!!data?.warnings.length && <p className="p-2 text-amber-600">{data.warnings.join(' · ')}</p>}
        {!data ? !error && <p className="p-5">正在读取本地记录…</p> :
          <div className="flex flex-1 min-h-0">
            <aside className="flex flex-col w-[30%] min-w-60 max-w-80 bg-[var(--vb-surface)] border-r border-[var(--vb-border)]">
              <div className="p-4 space-y-3">
                <label className="flex items-center relative">
                  <Search size={14} className={'absolute left-3 ' + muted}/>
                  <input autoFocus type="search" aria-label="查找概念" placeholder="中文、英文、别名或画面描述"
                    className={field + ' w-full pl-8'} value={query}
                    onChange={e => { setQuery(e.target.value); setBoard(false); setSelected(''); }}/>
                </label>
                <div className="flex gap-2">
                  <select aria-label="概念类别" className={field + ' flex-1'} value={category}
                    onChange={e => { setCategory(e.target.value); setBoard(false); setSelected(''); }}>
                    <option value="">全部类别</option>
                    {Object.entries(categories).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
                  </select>
                  <button className={button + (favorites ? active : '')} aria-pressed={favorites}
                    onClick={() => { setFavorites(!favorites); setBoard(false); }}>
                    <Bookmark size={14}/>已收藏
                  </button>
                </div>
              </div>
              <nav className="overflow-y-auto px-2 pb-3">
                {!terms.length && <p className={'px-2 ' + muted}>没有符合条件的概念</p>}
                {terms.map(t => {
                  const items = byTerm.get(t.id) ?? [];
                  const count = items.filter(valid).length;
                  const pending = items.filter(c => c.status === 'pending' && !c.unavailable).length;
                  return <button key={t.id} aria-current={!board && t === term} onClick={() => {
                    setSelected(t.id); setBoard(false);
                  }} className={'w-full flex items-center justify-between gap-2 p-3 text-left rounded-lg cursor-pointer ' +
                    (!board && t === term ? active : 'hover:bg-zinc-500/5')}>
                    <span><strong className="text-sm">{t.zh}</strong>
                      {data.terms[t.id]?.favorite && <Bookmark className="inline ml-1" size={12} fill="currentColor"/>}
                      {drafts[t.id] && ' · 未保存'}
                      <span className={'block mt-0.5 ' + muted}>{t.en}</span>
                    </span>
                    <span className={'text-right tabular-nums ' + muted}>{count} 例
                      {!!pending && <span className="block mt-1 text-amber-700 dark:text-amber-300">{pending} 待核实</span>}
                    </span>
                  </button>;
                })}
              </nav>
            </aside>
            <main key={board ? 'board' : term?.id} className="min-w-0 flex-1 overflow-y-auto px-6 py-5 space-y-4 leading-relaxed break-words">
              {board ? <Board data={data} open={open} change={change} go={go}/> : !term ?
                <p className={muted}>试试其他说法，或切换类别和收藏筛选。</p> : <>
                <div className="flex items-start gap-4">
                  <div className="flex-1">
                    <p className={muted}>{categories[term.category]} · {term.kind === 'standard' ? '通行术语' : '描述性说法'}</p>
                    <h2 className="text-2xl font-semibold mt-1">{term.zh}
                      <span className={'ml-3 text-lg font-medium ' + accent}>{term.en}</span>
                    </h2>
                  </div>
                  <button className={button + active} disabled={busy}
                    onClick={() => change({ action: 'favorite', term_id: term.id, value: !personal?.favorite })}>
                    <Bookmark size={14} fill={personal?.favorite ? 'currentColor' : 'none'}/>
                    {personal?.favorite ? '取消收藏' : '收藏概念'}
                  </button>
                </div>
                <div className={panel + ' space-y-2'}>
                  <p className="text-sm">{term.explanation}
                    {term.source && <button className={'ml-2 text-xs cursor-pointer underline ' + accent}
                      onClick={() => window.visualbrew.openExternal(term.source!)}>定义出处</button>}</p>
                  <p className={muted}>{term.aliases.join(' · ')}</p>
                  <p className="text-[13px]"><strong className="mr-2">辨认线索</strong>{term.cues}</p>
                  <div className="flex items-center flex-wrap"><strong className="mr-2">易混淆概念</strong>
                    {term.compare.map(id => <button key={id} className={button + ' ' + accent} onClick={() => go(id)}>
                      {resolveVisualTerm(id)?.zh}<ArrowUpRight size={12}/>
                    </button>)}
                  </div>
                  <div className="flex gap-2 items-center pt-2 border-t border-[var(--vb-border)]">
                    <label className="shrink-0 font-semibold" htmlFor="personal-note">我的解释</label>
                    <textarea id="personal-note" className={field + ' flex-1'} rows={2} disabled={busy}
                      value={draft?.value ?? note} placeholder="用自己的话记下如何辨认、何时使用"
                      onChange={e => editNote(e.target.value)}/>
                    {draft && <button className={button} onClick={() => editNote()}>撤销</button>}
                    <button className={button + active} disabled={busy || !draft} onClick={saveNote}>保存解释</button>
                  </div>
                </div>
                <CaseList term={term} cases={byTerm.get(term.id) ?? []} data={data} change={change} go={go} open={open}/>
              </>}
            </main>
          </div>}
      </section>
    </div>
    {preview && <CardDetailModal cardId={preview.card_id} initialCase={preview} onClose={() => setPreview(undefined)}
      onOpenDictionary={go} onToast={onToast} onChanged={onChanged}/>}
  </>;
}

interface ListProps {
  data: VisualDictionary;
  change: Change;
  open: (c: VisualCase) => void;
  go: (id: string) => void;
}

// Decode only visible originals. A card cover can show a different frame or a different part of the page.
function CasePreview({ item, open }: { item: VisualCase; open: ListProps['open'] }) {
  const ref = React.useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    if (!ref.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const url = window.visualbrew.toMediaUrl(item.original);
  if (!url || failed) return null;
  const pos = item.position;
  return <button ref={ref} className="float-left mr-4 w-32 xl:w-40 aspect-video rounded-lg bg-zinc-900 overflow-hidden cursor-pointer"
    aria-label={'查看' + item.title + ' · ' + item.label} onClick={() => open(item)}>
    {visible && (item.type === 'video' ?
      <video muted preload="metadata" className="w-full h-full object-contain" onError={() => setFailed(true)}
        src={url} onLoadedMetadata={e => { if (pos.kind === 'video') e.currentTarget.currentTime = pos.start_ms / 1000; }}/> :
      pos.kind === 'region' ?
        <canvas width={320} height={180} className="w-full h-full" ref={canvas => {
          if (!canvas) return;
          const img = new Image();
          img.onerror = () => setFailed(true);
          img.onload = () => {
            const { x, y, width, height } = pos.rect;
            const sx = img.naturalWidth / 10000, sy = img.naturalHeight / 10000;
            const w = width * sx, h = height * sy;
            const scale = Math.min(canvas.width / w, canvas.height / h);
            canvas.getContext('2d')?.drawImage(img, x * sx, y * sy, w, h,
              (canvas.width - w * scale) / 2, (canvas.height - h * scale) / 2, w * scale, h * scale);
          };
          img.src = url;
          return () => { img.onload = img.onerror = null; };
        }}/> :
        <img alt="" src={url} className="w-full h-full object-cover object-top" onError={() => setFailed(true)}/>)}
  </button>;
}

function CaseList({ term, cases, data, change, go, open }: ListProps & { term: VisualTerm; cases: VisualCase[] }) {
  const confirmed = cases.filter(valid);
  const pending = cases.filter(c => c.status === 'pending' && !c.unavailable);
  const unavailable = cases.filter(c => c.status !== 'rejected' && c.unavailable);
  const rejected = cases.filter(c => c.status === 'rejected');
  const row = (c: VisualCase) => {
    const saved = data.board.some(b => b.key === c.key);
    const review = (status: VisualCase['status']) => change({ action: 'review', key: c.key, status });
    return <article key={c.key} className={panel + ' flow-root space-y-2'}>
      {!c.unavailable && c.status !== 'rejected' && <CasePreview item={c} open={open}/>}
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-sm">{c.title}</strong>
        <span className={muted}>{media[c.type]} · {c.label}</span>
        {c.correctedFrom && <span className={accent}>已从「{resolveVisualTerm(c.correctedFrom)?.zh}」更正</span>}
        {c.unavailable ? <span className="ml-auto text-amber-600">{c.unavailable} · {c.status === 'confirmed' ? '已确认' :
          c.status === 'pending' ? '待核实' : '已驳回'}</span> :
          c.status !== 'rejected' && <button className={button + ' ml-auto shrink-0 ' + accent} onClick={() => open(c)}>
            {c.position.kind === 'video' ? '播放区间' : c.position.kind === 'region' ? '定位区域' : '打开卡片'}
            <ArrowUpRight size={14}/>
          </button>}
      </div>
      {c.note && <p className="whitespace-pre-wrap text-[13px]">{c.note}</p>}
      <div className="flex gap-1 flex-wrap items-center">
        {c.cardRejected ? <span className={muted}>已在原卡驳回，可在卡片中重新添加候选概念。</span> :
          c.status === 'rejected' ? <button className={button} onClick={() => review('pending')}>恢复到待核实</button> : <>
            {valid(c) && <button className={button + active}
              onClick={() => change({ action: 'board', key: c.key, add: !saved })}>
              <Layers size={13}/>{saved ? '移出参考板' : '加入参考板'}
            </button>}
            {c.status === 'pending' && !c.unavailable && <button className={button + active}
              onClick={() => review('confirmed')}><Check size={14}/>确认关联</button>}
            <select className={field + ' max-w-40'} aria-label="更正概念" disabled={!!c.unavailable} value="" onChange={async e => {
              const replaceWith = e.target.value;
              if (replaceWith && await change({ action: 'review', key: c.key, status: 'rejected', replaceWith })) go(replaceWith);
            }}>
              <option value="">更正为…</option>
              {VISUAL_TERMS.filter(t => t.id !== term.id).map(t =>
                <option key={t.id} value={t.id}>{t.zh} · {t.en}</option>)}
            </select>
            <button className={button + ' ' + muted} onClick={() => review('rejected')}>驳回</button>
          </>}
        {c.manualRegion && <button className={button + ' ml-auto text-rose-500'} onClick={() => {
          if (window.confirm('删除该区域标记？已加入参考板的条目会保留旧备注并显示失效。')) {
            void change({ action: 'removeRegion', key: c.key });
          }
        }}>删除区域</button>}
      </div>
    </article>;
  };
  return <>
    <h3 className="text-sm font-semibold">已确认 · {confirmed.length} 个案例 · {new Set(confirmed.map(c => c.card_id)).size} 张卡片</h3>
    {confirmed.length ? confirmed.map(row) :
      <p className={muted}>还没有已确认案例。核实下方线索，或在图片和网页长图上框选区域。</p>}
    {!!pending.length && <>
      <h3 className="font-semibold text-sm text-amber-700 dark:text-amber-300">待核实 · {pending.length}</h3>
      {pending.map(row)}
    </>}
    {!!unavailable.length && <>
      <h3 className="font-semibold text-sm">来源不可用 · {unavailable.length}</h3>
      {unavailable.map(row)}
    </>}
    {!!rejected.length && <details className="space-y-2">
      <summary className={'cursor-pointer ' + muted}>已驳回 · {rejected.length}</summary>
      {rejected.map(row)}
    </details>}
  </>;
}

function Board({ data, open, change, go }: ListProps) {
  return <>
    <h2 className="text-lg font-semibold">参考板</h2>
    {!data.board.length && <p className={muted}>从已确认案例中选择「加入参考板」，在这里一起回看。</p>}
    {data.board.map(ref => {
      const item = data.cases.find(c => c.key === ref.key);
      return <article className={panel + ' flow-root space-y-2'} key={ref.key}>
        {item && valid(item) && <CasePreview item={item} open={open}/>}
        <div className="flex flex-wrap gap-1 items-center">
          <strong className="text-sm">{item?.title ?? ref.title} · {ref.label}</strong>
          <button className={button + ' ' + accent} onClick={() => go(ref.term_id)}>
            {resolveVisualTerm(ref.term_id)?.zh}
          </button>
          {item && valid(item) ? <button className={button + active} onClick={() => open(item)}>回看案例</button> :
            <span className="text-amber-600">{item?.unavailable || '引用失效'}</span>}
          <button className={button + ' ml-auto'} onClick={() => change({ action: 'board', key: ref.key, add: false })}>
            移出参考板
          </button>
        </div>
        <p className="whitespace-pre-wrap">{ref.note}</p>
      </article>;
    })}
  </>;
}
