import { useState } from 'react';
import { teamSnapshot } from '../shared/library.js';
import type { LibraryState, Team } from '../shared/state.js';
import { modes, sameTeam, statuses, type SeasonEvent, type SeasonMatch } from './model.js';
import { bpProblem, missingFields } from './projection.js';
import { cardLabels } from './bp.js';

export function fixture(match: SeasonMatch) {
  return (match.teamA.name || '待定') + ' vs ' + (match.teamB.name || '待定');
}

export function identity(match: SeasonMatch) {
  return [match.date || '日期待定', match.time || '--:--', fixture(match), match.bestOf, match.stage].filter(Boolean).join(' · ');
}

type TeamProps = {
  title: string;
  team: Team;
  opposite: Team;
  event: SeasonEvent;
  library: LibraryState;
  locked: boolean;
  change: (team: Team) => void;
};

function TeamField({ title, team, opposite, event, library, locked, change }: TeamProps) {
  const bound = library.teams.find(t => t.id === team.libraryId);
  const [temporary, setTemporary] = useState(!bound && !!team.name);
  const options = library.teams.filter(t => event.teamIds.includes(t.id));
  const others = library.teams.filter(t => !event.teamIds.includes(t.id));
  const entries = (teams: LibraryState['teams']) => teams.map(t =>
    <option key={t.id} value={'id:' + t.id} disabled={sameTeam(teamSnapshot(t), opposite)}>{t.name}</option>);
  return <div className="ss-stack ss-tight">
    <label>{title}
      <select disabled={locked} value={bound ? 'id:' + bound.id : temporary ? 'temp' : ''} onChange={e => {
        const selected = library.teams.find(item => 'id:' + item.id === e.target.value);
        setTemporary(e.target.value === 'temp');
        change(selected ? teamSnapshot(selected) : { id: 'temp-' + crypto.randomUUID(), name: '' });
      }}>
        <option value="">待定</option>
        <option value="temp">临时队…</option>
        {entries(options)}
        {!!others.length && <optgroup label="从素材库加入参赛队">{entries(others)}</optgroup>}
      </select>
    </label>
    {temporary && !bound && <input disabled={locked} aria-label={title + '临时名称'} value={team.name} placeholder="输入临时队名"
      onChange={e => change({ ...team, name: e.target.value })} />}
  </div>;
}

type Props = {
  match: SeasonMatch;
  event: SeasonEvent;
  library: LibraryState;
  save: (next: SeasonMatch) => void;
  choose: () => void;
  openBp: () => void;
  remove: () => void;
};

export function MatchEditor({ match, event, library, save, choose, openBp, remove }: Props) {
  const [confirm, setConfirm] = useState<'remove' | 'clear'>();
  const patch = (changes: Partial<SeasonMatch>) => save({ ...match, ...changes });
  const current = match.id === event.currentId;
  const missing = missingFields(match);
  const problem = bpProblem(match, event, library);
  const locked = !!match.bp;
  const teamProps = { event, library, locked };
  function clearBp() {
    const { bp: _bp, bpFirst: _first, ...rest } = match;
    save(rest);
    setConfirm(undefined);
  }
  return <section className="ss-surface ss-stack" aria-label="编辑场次">
    <div className="ss-bar">
      <h3>正在编辑</h3>
      <small>{match.temporary ? '临时场' : '赛程内'}{current ? ' · 本场' : ''}</small>
      {!current && <button className="ss-end ss-primary" onClick={choose}>设为本场</button>}
    </div>
    <div className="ss-fields">
      <label>比赛日期<input type="date" value={match.date} onChange={e => patch({ date: e.target.value })} /></label>
      <label>开赛时间<input type="time" value={match.time} onChange={e => patch({ time: e.target.value })} /></label>
      <label>比赛阶段<input maxLength={24} value={match.stage ?? ''} placeholder="例如 半决赛" onChange={e => patch({ stage: e.target.value })} /></label>
      <label>赛制<select value={match.bestOf} onChange={e => patch({ bestOf: e.target.value })}>
        {modes.map(mode => <option key={mode}>{mode}</option>)}
      </select></label>
    </div>
    <div className="ss-fields">
      <TeamField {...teamProps} title="左队" team={match.teamA} opposite={match.teamB} change={teamA => patch({ teamA })} />
      <TeamField {...teamProps} title="右队" team={match.teamB} opposite={match.teamA} change={teamB => patch({ teamB })} />
    </div>
    {missing.length > 0 && <small className="ss-warning">待补 · {missing.join('、')}</small>}
    <details><summary>赛况和内部备注</summary><div className="ss-fields">
      <label>安排<select value={match.disposition??''} onChange={e=>patch({disposition:e.target.value as SeasonMatch['disposition']||undefined})}><option value="">正常</option><option value="deferred">延期</option><option value="cancelled">取消</option></select></label>
      <label>手动赛况<select value={match.status} onChange={e => patch({ status: e.target.value as SeasonMatch['status'] })}>
        {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>比分 · 不播出<input value={match.score ?? ''} placeholder="选填" onChange={e => patch({ score: e.target.value })} /></label>
    </div>
    <label>内部备注<input value={match.note ?? ''} placeholder="仅赛事管理可见" onChange={e => patch({ note: e.target.value })} /></label></details>
    <div className="ss-bar ss-rule">
      <strong>{problem || match.bp?.mode + ' · BP 已录入'}</strong>
      <button className="ss-end" onClick={openBp}>{match.bp ? '重新导入 BP' : '导入 BP'}</button>
    </div>
    {match.bp && <>
      <details>
        <summary>查看七图 · {match.bpFirst === 'teamB' ? '右队' : '左队'}先手</summary>
        <ol>{cardLabels(match, match.bp, match.bpFirst === 'teamB').map((label, i) => <li key={i}>{label}</li>)}</ol>
      </details>
      <small>更换队伍前请清除 BP。修改赛制会保留原 BP 并检查冲突。</small>
    </>}
    {confirm ? <div className="ss-bar" role="alert">
      <span>{confirm === 'remove' ? '移除这场比赛及其 BP？' : '清除这一场的 BP？'}</span>
      <button onClick={() => setConfirm(undefined)}>取消</button>
      <button onClick={confirm === 'remove' ? remove : clearBp}>确认{confirm === 'remove' ? '移除' : '清除'}</button>
    </div> : <div className="ss-bar">
      <label className="ss-check"><input type="checkbox" checked={!!match.temporary} onChange={e => patch({ temporary: e.target.checked })} />临时场</label>
      {match.bp && <button className="ss-subtle" onClick={() => setConfirm('clear')}>清除 BP</button>}
      <button className="ss-end ss-subtle" onClick={() => setConfirm('remove')}>移除场次</button>
    </div>}
  </section>;
}
