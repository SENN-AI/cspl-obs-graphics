import { useState } from 'react';
import type { LibraryState } from '../shared/state.js';
import {
  activeEvent, chooseCurrent, emptyMatch, keyOf, newEvent, nextMatchId, ordered, refreshTeam, schedulePage, setMatch, statuses,
  updateEvent, type SeasonBook, type SeasonEvent, type SeasonMatch,
} from './model.js';
import { bpProblem, missingFields } from './projection.js';
import { EventSettings, type SettingsAction } from './event-settings.js';
import { fixture, identity, MatchEditor } from './match-editor.js';
import { BpImport, ScheduleImport } from './imports.js';
import './season.css';

export type SeasonPanelProps = {
  book: SeasonBook;
  library: LibraryState;
  onChange: (next: SeasonBook) => void;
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

function Workspace({ book, library, onChange, notify, event }: SeasonPanelProps & { event: SeasonEvent }) {
  const [view, setView] = useState<View>('list');
  const matches = ordered(event.matches).map(m => ({
    ...m, teamA: refreshTeam(m.teamA, library), teamB: refreshTeam(m.teamB, library),
  }));
  const current = matches.find(m => m.id === event.currentId);
  const nextId = nextMatchId(book);
  const next = matches.find(m => m.id === nextId);
  const schedule = schedulePage(event);
  const dates = [...new Set(matches.map(m => m.date))];
  const [filter, setFilter] = useState<Filter>(() => {
    if (dates.includes(today())) return { ...emptyFilter, date: today() };
    return current ? locate(matches, current) : { ...emptyFilter, date: dates[0] ?? allDates };
  });
  const [editing, setEditing] = useState<string | undefined>(() => current?.id || matches.find(m => m.date === filter.date)?.id || matches[0]?.id);
  const selected = matches.find(m => m.id === editing);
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
  const cancel = () => setView('list');

  function focus(value: SeasonEvent, matchId: string | undefined) {
    const match = value.matches.find(item => item.id === matchId);
    if (!match) return;
    setEditing(match.id);
    setFilter(locate(ordered(value.matches), match));
  }
  function apply(value: SeasonEvent, matchId: string | undefined, message: string) {
    save(value);
    focus(value, matchId);
    cancel();
    notify(message);
  }
  function add(temporary: boolean) {
    const match = { ...emptyMatch(crypto.randomUUID(), date, event.defaultMode, event.defaultStage), temporary };
    const value = setMatch(event, match);
    save(value);
    focus(value, match.id);
    cancel();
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
    if (remaining.length) focus(value, value.currentId || remaining[0].id);
    else { setFilter(emptyFilter); setEditing(undefined); }
    notify('已移除场次，已播版本不变');
  }
  function acceptSettings(value: SeasonEvent) {
    if (view === 'settings') save(value);
    else onChange({ ...book, activeId: value.id, events: [...book.events, value] });
    cancel();
    notify(view === 'settings' ? '已应用赛事设置' : '已切换到新赛事');
  }
  const importProps = { event, library, date, apply, cancel };
  if (view === 'settings' || view === 'new' || view === 'copy') {
    return <EventSettings action={view} event={event} library={library} accept={acceptSettings} cancel={cancel} />;
  }
  if (view === 'schedule') return <ScheduleImport {...importProps} />;
  if (view === 'quick' || (view === 'bp' && selected)) {
    return <BpImport {...importProps} match={view === 'bp' ? selected : undefined} />;
  }

  return <div className="ss-stack">
    <div className="ss-bar">
      <select className="ss-grow" aria-label="赛事与赛季" value={event.id} onChange={e => onChange({ ...book, activeId: e.target.value })}>
        {book.events.map(item => <option key={item.id} value={item.id}>{item.name} {item.season}</option>)}
      </select>
      <button onClick={() => setView('settings')}>赛事设置</button>
      <button onClick={() => setView('copy')}>复制配置</button>
      <button onClick={() => setView('new')}>新建赛事</button>
      <button className="ss-end" onClick={() => setView('quick')}>快速导入 BP</button>
      <button className="ss-primary" onClick={() => setView('schedule')}>导入赛程</button>
    </div>
    <div className="ss-context">
      <div><span className="ss-current">本场</span>
        {current ? <button onClick={() => focus(event, current.id)}>{identity(current)}</button> : <small>尚未指定</small>}
      </div>
      <div><small>下一场</small>
        {next ? <button onClick={() => focus(event, next.id)}>{identity(next)}</button> : <small>暂无</small>}
      </div>
      <small>仅修改草稿 · 已播版本不变</small>
    </div>
    <div className="ss-columns">
      <section className="ss-surface ss-stack">
        <div className="ss-bar">
          <h3>赛程 · {matches.length}</h3>
          <button className="ss-end" onClick={() => add(true)}>临时场</button>
          <button onClick={() => add(false)}>＋ 添加场次</button>
        </div>
        <div className="ss-filters">
          <select aria-label="按日期筛选" value={filter.date} onChange={e => changeFilter({ date: e.target.value })}>
            <option value={allDates}>全部日期</option>
            {filter.date !== allDates && !dates.includes(filter.date) && <option value={filter.date}>{filter.date || '日期待定'}</option>}
            {dates.map(d => <option key={d} value={d}>{d === today() ? '今天 · ' : ''}{d || '日期待定'}</option>)}
          </select>
          <select aria-label="按赛况筛选" value={filter.status} onChange={e => changeFilter({ status: e.target.value })}>
            <option value="">全部赛况</option><option value="missing">待补资料</option>
            {Object.entries(statuses).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
          <input type="search" aria-label="搜索赛程" value={filter.query} placeholder="队名 / 阶段 / 备注" onChange={e => changeFilter({ query: e.target.value })} />
        </div>
        <div className="ss-list">
          {visible.map(item => {
            const problem = bpProblem(item, event, library);
            return <button key={item.id} aria-pressed={editing === item.id} onClick={() => setEditing(item.id)}>
              <span><b>{item.time || '--:--'}</b><small>{item.date || '日期待定'}</small></span>
              <span><strong>{fixture(item)}</strong>
                <small>{[item.bestOf, item.stage, item.temporary && '临时', missingFields(item).length > 0 && '待补', problem || 'BP 已齐'].filter(Boolean).join(' · ')}</small>
              </span>
              <span>{item.id === event.currentId && <b className="ss-current">本场</b>}<small>{item.disposition==='deferred'?'已延期':item.disposition==='cancelled'?'已取消':statuses[item.status]}</small></span>
            </button>;
          })}
          {!visible.length && <div className="ss-empty">
            {matches.length ? <><span>没有匹配场次</span><button onClick={() => setFilter(emptyFilter)}>清除筛选</button></>
              : <><span>尚无场次，可批量粘贴赛程或直接添加。</span><button onClick={() => setView('schedule')}>粘贴赛程</button></>}
          </div>}
        </div>
        <div className="ss-bar">
          <small>{filtered.length} 场 · 第 {page + 1} / {pages} 页</small>
          <button className="ss-end" disabled={!page} onClick={() => changeFilter({ page: page - 1 })}>上一页</button>
          <button disabled={page + 1 >= pages} onClick={() => changeFilter({ page: page + 1 })}>下一页</button>
        </div>
        {!!matches.length && <div className="ss-bar ss-rule">
          <small>赛程预告 · {schedule.date || '日期待定'} · 第 {schedule.page + 1} 页</small>
          {isSchedule ? <span className="ss-end">当前草稿页</span> :
            <button className="ss-end" onClick={() => setFilter({ ...emptyFilter, date: schedule.date, page: schedule.page })}>定位草稿页</button>}
          {!isSchedule && !!visible.length && !query && !filter.status && filter.date !== allDates &&
            <button onClick={() => { save({ ...event, schedule: { date, page } }); notify('赛程预告已使用此页'); }}>使用此页</button>}
        </div>}
      </section>
      {selected ? <MatchEditor key={selected.id} event={event} match={selected} library={library} save={edit}
        openBp={() => setView('bp')} remove={() => remove(selected.id)}
        choose={() => { onChange(chooseCurrent(book, selected.id)); focus(event, selected.id); notify('已设为本场，预告与挂机跟随本场所在页'); }} />
        : <div className="ss-empty ss-surface"><span>{matches.length ? '选择一场开始编辑' : '可先在赛事设置中选择参赛队和七图池'}</span>
          <button onClick={() => setView('settings')}>设置参赛队与图池</button></div>}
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
