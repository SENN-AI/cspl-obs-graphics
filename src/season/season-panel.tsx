import { useEffect, useRef, useState } from 'react';
import type { LibraryState } from '../shared/state.js';
import {
  activeEvent, chooseCurrent, emptyMatch, keyOf, newEvent, ordered, prepareOnlyMatch, refreshTeam, schedulePage, setMatch, statuses,
  updateEvent, type SeasonBook, type SeasonEvent, type SeasonMatch,
} from './model.js';
import { bpProblem, missingFields } from './projection.js';
import { EventSettings, type SettingsAction } from './event-settings.js';
import { fixture, identity, MatchEditor } from './match-editor.js';
import { BpImport, ScheduleImport } from './imports.js';
import { MatchTabs, type TabSession } from './match-tabs.js';
import './season.css';

export type SeasonPanelProps = {
  book: SeasonBook;
  initialTabs?: TabSession;
  removedTabs?: TabSession[];
  rememberTabs?: (session: TabSession) => void;
  popOut?: () => void;
  leaveEditor?: () => Promise<boolean>;
  history?: React.ReactNode;
  library: LibraryState;
  onChange: (next: SeasonBook, reviewedImport?: boolean) => Promise<boolean>;
  notify: (msg: string) => void;
};

type View = 'list' | 'schedule' | 'bp' | 'quick' | SettingsAction;
type Filter = { date: string; page: number; query: string; status: string };
const allDates = '*';
const emptyFilter: Filter = { date: allDates, page: 0, query: '', status: '' };
function today() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function locate(matches: SeasonMatch[], match: SeasonMatch): Filter {
  const index = matches.filter(item => item.date === match.date).findIndex(item => item.id === match.id);
  return { ...emptyFilter, date: match.date, page: Math.max(0, Math.floor(index / 4)) };
}

function searchable(m: SeasonMatch, library: LibraryState) {
  const aliases = library.teams.filter(t => t.id === m.teamA.libraryId || t.id === m.teamB.libraryId)
    .flatMap((t: { aliases?: string[]; name: string }) => t.aliases ?? []);
  return keyOf([identity(m), m.note, ...aliases].join(' '));
}

function PendingBp({ label, text, reason, reopen, discard, notify }: {
  label: string; text: string; reason: string; reopen?: () => void; discard: () => void; notify: (msg: string) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      notify('已复制 BP 文本，尚未导入');
    } catch {
      field.current?.select();
      notify('无法访问剪贴板，请手动复制已选中的 BP 文本');
    }
  }
  return <section className="ss-surface ss-stack" data-pending-bp="true" aria-label={'尚未导入的 BP · ' + label}>
    <div className="ss-bar"><h3>尚未导入的 BP</h3><span>{label}</span></div>
    <small>{reason}，文本仅保留在本窗口。</small>
    <textarea readOnly rows={2} ref={field} value={text} aria-label="保留的 BP 文本" />
    <div className="ss-bar">
      {reopen && <button onClick={reopen}>重新打开场次</button>}
      <button onClick={copy}>复制文本</button>
      {confirm ? <>
        <span className="ss-warning" role="alert">放弃后无法找回这段输入。</span>
        <button onClick={() => setConfirm(false)}>取消</button>
        <button onClick={discard}>确认放弃</button>
      </> : <button className="ss-end ss-subtle" onClick={() => setConfirm(true)}>放弃输入</button>}
    </div>
  </section>;
}

function Workspace({ book, library, onChange, notify, event, initialTabs, removedTabs = [], rememberTabs, popOut, history, leaveEditor }: SeasonPanelProps & { event: SeasonEvent }) {
  const [view, setView] = useState<View>('list');
  const [bpTarget, setBpTarget] = useState<SeasonMatch>();
  const matches = ordered(event.matches).map(m => ({
    ...m, teamA: refreshTeam(m.teamA, library), teamB: refreshTeam(m.teamB, library),
  }));
  const current = matches.find(m => m.id === event.currentId);
  const schedule = schedulePage(event);
  const dates = [...new Set(matches.map(m => m.date))];
  const [filter, setFilter] = useState<Filter>(() => {
    if (dates.includes(today())) return { ...emptyFilter, date: today() };
    return current ? locate(matches, current) : { ...emptyFilter, date: dates[0] ?? allDates };
  });
  const initialFilter = useRef(filter);
  const filteredView = !!filter.query || !!filter.status ||
    filter.date !== initialFilter.current.date || filter.page !== initialFilter.current.page;
  const [session, setSession] = useState<TabSession>(() => {
    if (initialTabs?.eventId === event.id) return initialTabs;
    const ids = [...new Set([...(current ? [current.id] : []), ...schedule.matches.map(m => m.id)])];
    if (!ids.length && matches.length) ids.push(matches[0].id);
    return { eventId: event.id, ids, active: ids[0] };
  });
  const byId = new Map(matches.map(item => [item.id, item]));
  const tabs = session.ids.flatMap(id => byId.get(id) ?? []);
  const selected = tabs.find(item => item.id === session.active) ?? tabs[0];
  const paste = session.paste ?? {};
  function remember(next: TabSession) {
    setSession(next);
    rememberTabs?.(next);
  }
  function changeTabs(ids: string[], active?: string) {
    remember({ ...session, ids, active });
  }
  function openTab(id: string, clearPaste = false) {
    const ids = tabs.map(item => item.id);
    remember({
      ...session, ids: ids.includes(id) ? ids : [...ids, id], active: id,
      paste: clearPaste ? { ...paste, [id]: '' } : paste,
    });
  }
  function closeTab(id: string) {
    const ids = tabs.map(item => item.id);
    const index = ids.indexOf(id);
    if (index < 0) return;
    ids.splice(index, 1);
    changeTabs(ids, selected?.id === id ? ids[index] ?? ids[index - 1] : selected?.id);
  }
  const query = keyOf(filter.query);
  const date = filter.date === allDates ? today() : filter.date;
  const filtered = matches.filter(item => {
    if (query && !searchable(item, library).includes(query)) return false;
    if (filter.date !== allDates && item.date !== filter.date) return false;
    if (filter.status === 'missing') return missingFields(item).length || bpProblem(item, event, library);
    return !filter.status || item.status === filter.status;
  });
  const pages = Math.max(1, Math.ceil(filtered.length / 4));
  const page = Math.min(filter.page, pages - 1);
  const visible = filtered.slice(page * 4, page * 4 + 4);
  const isSchedule = !query && !filter.status && schedule.date === filter.date && schedule.page === page;
  const changeFilter = (patch: Partial<Filter>) => setFilter({ ...filter, page: 0, ...patch });
  const save = (value: SeasonEvent) => onChange(updateEvent(book, value));
  const close = () => {
    setView('list');
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        document.querySelector<HTMLElement>('.ss-tabs [aria-selected=true],.ss-schedule button')?.focus({ preventScroll: true });
      }
    });
  };
  const cancel = async () => {
    if (!leaveEditor || await leaveEditor()) close();
  };
  useEffect(() => {
    if (view === 'list') return;
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      void cancel();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [view, leaveEditor]);

  function focus(value: SeasonEvent, matchId: string | undefined, clearPaste = false) {
    const match = value.matches.find(item => item.id === matchId);
    if (!match) return;
    openTab(match.id, clearPaste);
    setFilter(locate(ordered(value.matches), match));
  }
  async function apply(value: SeasonEvent, matchId: string | undefined, message: string) {
    if (!await onChange(prepareOnlyMatch(updateEvent(book, value)), true)) return;
    focus(value, matchId, view === 'list');
    if (!tabs.length && matchId) {
      const targetDate = value.matches.find(m => m.id === matchId)?.date;
      const ids = ordered(value.matches).filter(item => item.date === targetDate).slice(0, 4).map(item => item.id);
      changeTabs([...new Set([...ids, matchId])], matchId);
    }
    close();
    notify(message);
  }
  function add(temporary: boolean) {
    const match = { ...emptyMatch(crypto.randomUUID(), date, event.defaultMode, event.defaultStage), temporary };
    const value = setMatch(event, match);
    onChange(prepareOnlyMatch(updateEvent(book, value)));
    focus(value, match.id);
    close();
  }
  function edit(item: SeasonMatch) {
    const value = setMatch(event, item);
    save(value);
    if (item.date !== selected?.date || item.time !== selected?.time) focus(value, item.id);
  }
  function remove(id: string) {
    const remaining = matches.filter(m => m.id !== id);
    const value = { ...event, matches: event.matches.filter(m => m.id !== id), currentId: event.currentId === id ? '' : event.currentId };
    save(value);
    closeTab(id);
    if (!remaining.length) setFilter(emptyFilter);
    notify('已移除场次，已播版本不变');
  }
  async function acceptSettings(value: SeasonEvent) {
    const applied = view === 'settings' ? await save(value)
      : await onChange({ ...book, activeId: value.id, events: [...book.events, value] });
    if (!applied) return;
    close();
    notify(view === 'settings' ? '已应用赛事设置' : '已切换到新赛事');
  }
  const importProps = { event, library, date, apply, cancel };
  if (view === 'settings' || view === 'new' || view === 'copy') {
    return <EventSettings action={view} event={event} library={library} accept={acceptSettings} cancel={cancel} />;
  }
  if (view === 'schedule') return <ScheduleImport {...importProps} />;
  if (view === 'quick' || view === 'bp') {
    const target = view === 'bp' && bpTarget ? byId.get(bpTarget.id) ?? bpTarget : undefined;
    return <BpImport {...importProps} match={target} />;
  }

  return <div className="ss-stack ss-workspace">
    <MatchTabs tabs={tabs} active={selected?.id} current={current?.id} select={openTab}
      close={closeTab} add={() => add(false)} popOut={popOut} />
    {[session, ...removedTabs].flatMap(saved => Object.entries(saved.paste ?? {}).map(([id, text]) => {
      if (!text.trim()) return null;
      const sameEvent = saved.eventId === event.id;
      const match = sameEvent ? byId.get(id) : undefined;
      if (match && !match.bp && session.ids.includes(id)) return null;
      const reason = !sameEvent ? '原赛事已移除' : !match ? '原场次已移除' : match.bp ? '本场已有 BP' : '场次标签已关闭';
      return <PendingBp key={JSON.stringify([saved.eventId, id])} label={saved.labels?.[id] ?? ''} text={text}
        reason={reason} notify={notify} reopen={match && !match.bp ? () => focus(event, id) : undefined}
        discard={() => {
          const next = { ...saved, paste: { ...saved.paste, [id]: '' } };
          if (sameEvent) remember(next);
          else rememberTabs?.(next);
          notify('已放弃这段输入，草稿和播出不变');
        }} />;
    }))}
    <div className="ss-columns">
      <section className="ss-surface ss-stack ss-schedule">
        <div className="ss-bar">
          <h3>赛程</h3>
          <button className="ss-end ss-subtle" onClick={() => add(true)}>＋ 临时场</button>
          <button onClick={() => setView('schedule')}>导入赛程</button>
        </div>
        <div className="ss-filters" data-keep-awake={filteredView}>
          <select aria-label="按日期筛选" value={filter.date} onChange={e => changeFilter({ date: e.target.value })}>
            <option value={allDates}>全部日期</option>
            {filter.date !== allDates && !dates.includes(filter.date) && <option value={filter.date}>{filter.date || '日期待定'}</option>}
            {dates.map(d => <option key={d} value={d}>{d === today() ? '今天 · ' + d.slice(5) : d || '日期待定'}</option>)}
          </select>
          <select aria-label="按赛况筛选" value={filter.status} onChange={e => changeFilter({ status: e.target.value })}>
            <option value="">全部赛况</option><option value="missing">待补资料</option>
            {Object.entries(statuses).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
          <input type="search" aria-label="搜索赛程" value={filter.query} placeholder="队名 / 阶段 / 备注" onChange={e => changeFilter({ query: e.target.value })} />
        </div>
        <div className="ss-list">
          {visible.map(item => {
            const status = item.disposition === 'deferred' ? '延期' : item.disposition === 'cancelled' ? '取消' :
              item.status !== 'upcoming' ? statuses[item.status] : item.temporary ? '临时' : '';
            return <button key={item.id} aria-pressed={selected?.id === item.id} onClick={() => openTab(item.id)}
              title={identity(item) + ' · ' + (bpProblem(item, event, library) || 'BP 已齐')}>
              <span><b>{item.time || '--:--'}</b>{filter.date === allDates && <small>{item.date?.slice(5) || '待定'}</small>}</span>
              <strong>{fixture(item)}</strong>
              <span>{item.id === event.currentId && <b className="ss-current">本场</b>}{status && <small>{status}</small>}</span>
            </button>;
          })}
          {!visible.length && <div className="ss-empty">
            {matches.length ? <><span>没有匹配场次</span><button onClick={() => setFilter(emptyFilter)}>清除筛选</button></>
              : <><span>尚无场次，可批量粘贴赛程或直接添加。</span><button onClick={() => setView('schedule')}>粘贴赛程</button></>}
          </div>}
        </div>
        {pages > 1 && <div className="ss-bar">
          <span>{page + 1} / {pages} 页</span>
          <button className="ss-end" disabled={!page} onClick={() => changeFilter({ page: page - 1 })}>上一页</button>
          <button disabled={page + 1 >= pages} onClick={() => changeFilter({ page: page + 1 })}>下一页</button>
        </div>}
        {current && !visible.some(m => m.id === current.id) &&
          <button onClick={() => focus(event, current.id)}>定位本场 · {fixture(current)}</button>}
        {!!matches.length && !isSchedule && <div className="ss-bar ss-rule">
          <button onClick={() => setFilter({ ...emptyFilter, date: schedule.date, page: schedule.page })}>定位预告页</button>
          {!isSchedule && !!visible.length && !query && !filter.status && filter.date !== allDates &&
            <button onClick={() => { save({ ...event, schedule: { date, page } }); notify('赛程预告已使用此页'); }}>用此页做预告</button>}
        </div>}
        <div className="ss-event ss-stack">
          <select aria-label="赛事与赛季" value={event.id} onChange={e => onChange({ ...book, activeId: e.target.value })}>
            {book.events.map(item => <option key={item.id} value={item.id}>{item.name} {item.season}</option>)}
          </select>
          <div className="ss-bar">
            <button onClick={() => setView('settings')}>赛事设置</button>
            <button onClick={() => setView('copy')}>复制配置</button>
            <button onClick={() => setView('new')}>新建赛事</button>
          </div>
          <button onClick={() => setView('quick')}>快速导入 BP</button>
        </div>
      </section>
      <div id="match-editor" role="tabpanel" aria-labelledby={selected && 'tab-' + selected.id}>
      {selected ? <MatchEditor key={selected.id} event={event} match={selected} library={library} save={edit}
        bpEntry={<BpImport {...importProps} match={selected} entry={{
          text: paste[selected.id] || '',
          change: text => remember({
            ...session, paste: { ...paste, [selected.id]: text },
            labels: paste[selected.id]?.trim() ? session.labels : {
              ...session.labels, [selected.id]: event.name + ' · ' + identity(selected),
            },
          }),
        }} />}
        openBp={() => { setBpTarget(selected); setView('bp'); }} remove={() => remove(selected.id)}
        choose={() => { onChange(chooseCurrent(book, selected.id)); focus(event, selected.id); notify('已设为本场，预告与挂机跟随本场所在页'); }} />
        : <div className="ss-empty ss-surface"><span>{matches.length ? '从赛程重新打开场次' : '导入赛程，或添加第一场比赛'}</span>
          <button className="ss-primary" onClick={() => add(false)}>添加新场次</button></div>}
      {selected && selected.id === current?.id && history}
      </div>
    </div>
  </div>;
}

export function SeasonPanel(props: SeasonPanelProps) {
  const event = activeEvent(props.book);
  return <section className="ss-panel" aria-label="赛事管理">
    {event ? <Workspace key={event.id} {...props} event={event} /> :
      <button onClick={() => {
        const value = newEvent(crypto.randomUUID(), '新赛事', '', props.library);
        props.onChange({ ...props.book, activeId: value.id, events: [value] });
      }}>创建首个赛事</button>}
  </section>;
}
