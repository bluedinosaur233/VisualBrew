import React from 'react';
import type { BreakdownReview, RegionBreakdown, RegionEntry, RegionRect, VisualCase, WebTokens } from '@visualbrew/core';
import { resolveVisualTerm } from '@visualbrew/core/visual-terms';
import type { CardDetailRecord } from '../types/electron';

const button = 'rounded-md px-2 py-1.5 cursor-pointer text-violet-700 dark:text-violet-300 hover:bg-violet-500/10 disabled:opacity-50';
const field = 'w-full min-w-0 p-2 bg-[var(--vb-surface)] border border-[var(--vb-border)] rounded-md';
interface Props {
  record: CardDetailRecord;
  visible: boolean;
  initialRegion?: string;
  initialCase?: VisualCase;
  cases: VisualCase[];
  locate: (rect?: RegionRect) => void;
  onOpenDictionary: (id: string) => void;
  onToast: (message: string) => void;
  requestLesson: (rect?: RegionRect) => void;
}

export function StyleSamples({ tokens, rect }: { tokens: WebTokens; rect?: RegionRect }) {
  const { capture, style_samples: samples } = tokens;
  if (!capture || !samples) return <p>没有可定位的样式取样，局部数值未知。</p>;
  // A parent element spanning the whole page is not evidence for a small selection.
  const local = samples.filter(({ rect: r }) => {
    if (!rect) return true;
    const x = (r.x + r.width / 2) * 10000 / capture.width;
    const y = (r.y + r.height / 2) * 10000 / capture.height;
    return x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;
  });
  return <details className="space-y-2 text-xs break-words">
    <summary className="cursor-pointer font-medium">{rect ? '中心在选区内' : '长图范围内'}的元素样式 · {local.length} 项</summary>
    <p>抓样 {capture.width} × {capture.height} CSS px{capture.truncated && '，已截断'} · {tokens.captured_at}</p>
    {!local.length && <p>该范围无样本，不能用全局统计补齐。</p>}
    {local.map(s => <div key={s.selector} className="border-t border-[var(--vb-border)] pt-2">
      <code>{s.selector}</code>
      <p>左上 ({s.rect.x}, {s.rect.y}) · {s.rect.width} × {s.rect.height} CSS px</p>
      <p>字号 {s.font_size} · 字重 {s.font_weight} · CSS 候选 {s.font_family}</p>
      <p>文字 {s.color} · 背景 {s.background}</p>
      <p>圆角 {s.radius} · 阴影 {s.shadow}</p>
      <p>边框（上右下左）{s.border.join(' / ')}</p>
      <p>内边距 {s.padding} · 间距 {s.gap} · 网格列 {s.columns}</p>
    </div>)}
  </details>;
}

export function RegionPanel(props: Props) {
  const { visible, record, initialCase, initialRegion, locate, requestLesson } = props;
  const { id } = record.card.frontmatter;
  const [data, setData] = React.useState<RegionBreakdown>();
  const [error, setError] = React.useState('');
  const [selected, setSelected] = React.useState(initialRegion);
  const initialized = React.useRef(false);
  const previousHash = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!visible) return;
    let seq = 0;
    const reload = async () => {
      const request = ++seq;
      try {
        const next = await window.visualbrew.getRegions(id);
        if (request !== seq) return;
        if (previousHash.current && previousHash.current !== next.original_hash) locate();
        previousHash.current = next.original_hash;
        setData(next);
        setError('');
        if (!initialized.current) {
          initialized.current = true;
          const pos = initialCase?.position;
          const match = next.entries.find(e => initialRegion ? e.id === initialRegion :
            pos?.kind === 'region' && e.term_id === (initialCase?.correctedFrom ?? initialCase?.term_id) &&
              e.rect.x === pos.rect.x && e.rect.y === pos.rect.y &&
              e.rect.width === pos.rect.width && e.rect.height === pos.rect.height);
          if (match) {
            setSelected(match.id);
            if (match.original_hash === next.original_hash && initialRegion) locate(match.rect);
          }
        }
      } catch (e) {
        if (request === seq) { setError(String(e)); setData(undefined); locate(); }
      }
    };
    void reload();
    const off = window.visualbrew.onLibraryChanged(reload);
    return () => { seq++; off(); };
  }, [visible, id, initialRegion, initialCase, locate]);

  return <section hidden={!visible} className="flex-1 overflow-y-auto p-4 text-xs leading-relaxed space-y-3">
    <div className="flex items-center justify-between">
      <strong>区域讲解 · {data?.entries.length ?? 0}</strong>
      <button className={button} onClick={() => requestLesson()}>复制整图拆解指令</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {data && !data.original_hash && <p>原件缺失，补做媒体后再定位。</p>}
    {data && !data.entries.length && <p>在左侧原图上框选要学习的部分，把拆解指令发给 Agent。写回后可在这里查看、纠错和引用。</p>}
    {data && selected && !data.entries.some(e => e.id === selected) && <p>这条讲解已不存在。</p>}
    {data?.entries.map(entry => <RegionLesson key={entry.id} {...props} entry={entry}
      selected={selected === entry.id} stale={entry.original_hash !== data.original_hash}
      select={() => setSelected(entry.id)} onSaved={setData}/>)}
  </section>;
}

function RegionLesson({ record, entry: e, cases, selected, select, stale, locate, onOpenDictionary, onToast, onSaved }:
  Props & { entry: RegionEntry; selected: boolean; select: () => void; stale: boolean; onSaved: (d: RegionBreakdown) => void }) {
  const { frontmatter: fm, source_prompt } = record.card;
  const label = e.term_id ? resolveVisualTerm(e.term_id) : e.technique;
  const association = cases.find(c => c.term_id === e.term_id && c.position.kind === 'region' &&
    c.position.rect.x === e.rect.x && c.position.rect.y === e.rect.y &&
    c.position.rect.width === e.rect.width && c.position.rect.height === e.rect.height);
  const [draft, setDraft] = React.useState<{ expected: BreakdownReview | null; value: BreakdownReview }>();
  const value = draft?.value ?? e.review ?? { description: e.description, correction: '', borrow: '', avoid: '' };
  const [busy, setBusy] = React.useState(false);
  const header = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (selected) header.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  const save = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      onSaved(await window.visualbrew.reviewRegion(fm.id, e.id, draft.expected, value));
      setDraft(undefined);
      onToast('已保存个人修改');
    } catch (err) { onToast(String(err)); } finally { setBusy(false); }
  };
  const copy = async (text: string, agentPrompt = false) => {
    try { await window.visualbrew.copyText(text, agentPrompt); onToast('已复制'); }
    catch (err) { onToast(String(err)); }
  };
  const reference = [
    '请先用 vbrew get ' + fm.id + ' --json 和 vbrew regions ' + fm.id + ' --json 核对原件哈希和讲解 ' + e.id + '，原件已变或缺失请提醒我。',
    '只参考 paths.original 的「' + e.name + '」（左上起算，万分比）' + JSON.stringify(e.rect),
    fm.user_note && '卡片备注 ' + fm.user_note, value.correction && '我的纠错 ' + value.correction,
    value.borrow && '借鉴 ' + value.borrow, value.avoid && '避免 ' + value.avoid,
    '用于当前项目 ' + value.description,
  ].filter(Boolean).join('\n');
  return <article className="rounded-xl border border-[var(--vb-border)] overflow-hidden break-words">
    <button ref={header} className={'w-full text-left p-3 cursor-pointer ' + (selected ? 'bg-violet-500/10' : '')}
      onClick={() => { select(); locate(stale ? undefined : e.rect); }}>
      <strong>{e.name} · {label?.zh ?? '画面观察'} {label?.en}</strong>
      <p className="mt-1">{e.effect}</p>
      {stale && <p className="text-amber-600">原件缺失或已更换，无法定位</p>}
    </button>
    <div hidden={!selected} className="p-3 space-y-2">
      <p><strong>画面事实</strong>　{e.observation}</p>
      <p><strong>取样范围</strong>　{e.evidence}</p>
      {!stale && record.web_tokens_data && <StyleSamples tokens={record.web_tokens_data} rect={e.rect}/>}
      <p><strong>模型判断</strong>　{e.basis}</p>
      <p><strong>无法确认</strong>　{e.uncertainty}</p>
      {e.term_id && <button className={button} onClick={() => onOpenDictionary(association?.replacement ?? e.term_id!)}>
        {association?.replacement ? '已更正为' + resolveVisualTerm(association.replacement)?.zh :
          association?.status === 'rejected' ? '关联已驳回' : '查看同类案例'}
      </button>}
      <p>适用 · {e.suitable}</p><p>不适用 · {e.unsuitable}</p>
      {e.suggestion && <p>实现建议 · {e.suggestion}</p>}
      {fm.type === 'image' && <details><summary className="cursor-pointer">原作者提示词 · {source_prompt ? '已记录' : '未知'}</summary>
        {source_prompt && <><p className="whitespace-pre-wrap">{source_prompt}</p>
          <button className={button} onClick={() => copy(source_prompt)}>复制原提示词</button></>}
      </details>}
      <p>建议表达 · {e.description}</p>
      <fieldset disabled={busy} className="space-y-1">
        {(['description','borrow','avoid','correction'] as const).map((key, i) => <label key={key} className="block">
          {['我的创作描述','想借鉴','避免','我的纠错'][i]}
          <textarea rows={i ? 1 : 3} className={field} value={value[key]} onChange={event =>
            setDraft({ expected: draft ? draft.expected : e.review, value: { ...value, [key]: event.target.value } })}/>
        </label>)}
        <button className={button} disabled={!draft || !value.description.trim()} onClick={save}>保存个人修改</button>
        {draft && <button className={button} onClick={() => setDraft(undefined)}>撤销</button>}
      </fieldset>
      <button className={button} disabled={!value.description.trim()} onClick={() => copy(value.description)}>复制描述</button>
      <button className={button + ' bg-violet-500/10'} disabled={stale || !value.description.trim()}
        onClick={() => copy(reference, true)}>引用区域与取舍</button>
      {fm.type === 'web' && <button disabled={stale} className={button} onClick={() => copy(reference +
        '\n按需整理一份新项目 DESIGN.md，标清局部取样、全局统计、字体证据和待核实项。', true)}>复制 DESIGN.md 指令</button>}
    </div>
  </article>;
}
