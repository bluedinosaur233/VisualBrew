import React from 'react';
import { Scan } from 'lucide-react';
import type { RegionRect, VisualCase } from '@visualbrew/core';
import { resolveVisualTerm, VISUAL_TERMS } from '@visualbrew/core/visual-terms';

interface Props {
  cardId: string;
  url: string;
  alt: string;
  cases: VisualCase[];
  initialKey?: string;
  lessonRect?: RegionRect;
  clearLesson: () => void;
  requestLesson: (rect: RegionRect) => void;
  onOpenDictionary: (term: string) => void;
  onToast: (message: string) => void;
}

const button = 'px-2 py-1 rounded-md cursor-pointer hover:bg-violet-500/10 text-violet-700 dark:text-violet-300 disabled:opacity-50';
const field = 'min-w-0 bg-[var(--vb-surface)] border border-[var(--vb-border-strong)] rounded-md px-2 py-1';
function point(e: React.PointerEvent) {
  const bounds = e.currentTarget.getBoundingClientRect();
  const unit = (v: number) => Math.max(0, Math.min(10000, Math.round(v * 10000)));
  return { x: unit((e.clientX - bounds.left) / bounds.width), y: unit((e.clientY - bounds.top) / bounds.height) };
}

export function RegionViewer({ cardId, url, alt, cases, initialKey, lessonRect, clearLesson,
  requestLesson, onOpenDictionary, onToast }: Props) {
  const [selected, setSelected] = React.useState(initialKey);
  const [drawing, setDrawing] = React.useState(false);
  const [rect, setRect] = React.useState<RegionRect>();
  const [term, setTerm] = React.useState('');
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const anchor = React.useRef<ReturnType<typeof point> | null>(null);
  const highlight = React.useRef<HTMLDivElement>(null);
  const regions = cases.filter(c => c.position.kind === 'region' && c.status !== 'rejected' && !c.unavailable);
  const item = regions.find(c => c.key === selected);
  const box = drawing ? rect : lessonRect ?? (item?.position.kind === 'region' ? item.position.rect : null);
  const focus = () => highlight.current?.scrollIntoView({ block: 'center', inline: 'nearest' });
  React.useLayoutEffect(() => { if (box && !drawing) focus(); }, [item?.key, lessonRect, drawing]);

  const save = async () => {
    if (!rect || !term) return;
    setBusy(true);
    try {
      await window.visualbrew.changeDictionary({
        action: 'region', region: { card_id: cardId, term_id: term, rect, note },
      });
      setDrawing(false);
      setNote('');
      onToast('区域已保存到视觉词典');
      onOpenDictionary(term);
    } catch (e) {
      onToast(String(e));
    } finally {
      setBusy(false);
    }
  };

  return <section aria-label="区域标记" className="w-full h-full flex flex-col gap-2 text-xs">
    <div className="flex-1 min-h-0 overflow-y-auto text-center">
      <div className={'relative inline-block align-top max-w-full overflow-hidden rounded-xl shadow-sm ' +
          (drawing ? 'cursor-crosshair touch-none select-none' : '')}
        onPointerDown={e => {
          if (!drawing || e.button !== 0 || busy) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          anchor.current = point(e);
          setRect(undefined);
        }}
        onPointerMove={e => {
          const a = anchor.current;
          if (!a || !drawing) return;
          const b = point(e);
          setRect({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
            width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });
        }}
        onLostPointerCapture={() => { anchor.current = null; }}>
        <img src={url} alt={alt} draggable={!drawing} className="block max-w-full h-auto" onLoad={focus}/>
        {box && <div ref={highlight} aria-label="已选区域"
          className="absolute pointer-events-none border-2 border-violet-500 ring-1 ring-white shadow-[0_0_0_99999px_rgba(15,15,30,0.32)]"
          style={{ left: box.x / 100 + '%', top: box.y / 100 + '%',
            width: box.width / 100 + '%', height: box.height / 100 + '%' }}/>}
      </div>
    </div>
    {drawing ? <fieldset disabled={busy} className="flex flex-wrap gap-1.5 items-center">
      <span className="w-full">在原图上拖出矩形，选择概念后保存。重新拖动可替换选区。</span>
      <select aria-label="区域概念" className={field + ' max-w-48'} value={term} onChange={e => setTerm(e.target.value)}>
        <option value="">选择概念</option>
        {VISUAL_TERMS.map(t => <option key={t.id} value={t.id}>{t.zh} · {t.en}</option>)}
      </select>
      <input aria-label="区域备注" className={field + ' flex-1'} value={note} placeholder="区域备注（选填）"
        onChange={e => setNote(e.target.value)}/>
      <button className={button} onClick={() => setDrawing(false)}>取消</button>
      <button className={button} disabled={!rect?.width || !rect.height}
        onClick={() => rect && requestLesson(rect)}>复制选区拆解指令</button>
      <button className={button + ' bg-violet-500/10'} disabled={!rect?.width || !rect.height || !term}
        onClick={save}>保存区域</button>
    </fieldset> : <div className="flex items-center gap-2">
      <button className={button + ' flex items-center gap-1 shrink-0'} onClick={() => {
        setDrawing(true); setRect(undefined);
      }}><Scan size={14}/>框选区域</button>
      {lessonRect && <button className={button} onClick={() => { clearLesson(); setSelected(''); }}>清除高亮</button>}
      {!!regions.length && <select aria-label="定位区域" className={field + ' flex-1'} value={lessonRect ? '' : item?.key ?? ''}
        onChange={e => { clearLesson(); setSelected(e.target.value); }}>
        <option value="">查看原图 · {regions.length} 个标记</option>
        {regions.map(c => <option key={c.key} value={c.key}>
          {resolveVisualTerm(c.term_id)?.zh} · {c.note || c.label}
        </option>)}
      </select>}
      {!lessonRect && item && <button className={button} onClick={() => onOpenDictionary(item.term_id)}>查看同类案例</button>}
    </div>}
  </section>;
}
