import { createDefaultBpConfig, type BpConfig, type GraphicDraft, type LibraryState, type Match } from '../shared/state.js';
import { syncDraftWithLibrary } from '../shared/library.js';
import { activeEvent, emptyMatch, modes, newEvent, sameTeam, schedulePage } from './model.js';
import type { SeasonBook, SeasonEvent, SeasonMatch } from './model.js';

export function validPool(event: SeasonEvent, library: LibraryState) {
  return event.mapIds.length === 7 && new Set(event.mapIds).size === 7
    && event.mapIds.every(id => library.maps.some(m => m.id === id && m.name.trim()));
}

export function bpProblem(match: SeasonMatch, event: SeasonEvent, library: LibraryState) {
  const bp = match.bp;
  if (!bp) return '未录入 BP';
  if (bp.mode !== match.bestOf) return `已有 ${bp.mode}，与 ${match.bestOf} 冲突`;
  if (!validPool(event, library)) return '请选齐赛事七图';
  const ids = bp.maps.map(m => m.libraryId || m.id);
  if (ids.length !== 7 || !event.mapIds.every(id => ids.includes(id))) return 'BP 与七图池不符';
  return '';
}

export function missingFields(match: SeasonMatch) {
  const missing: string[] = [];
  if (!match.date) missing.push('日期');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(match.time)) missing.push('时间');
  if (!match.teamA.name.trim()) missing.push('左队');
  if (!match.teamB.name.trim()) missing.push('右队');
  if (sameTeam(match.teamA, match.teamB)) missing.push('对阵重复');
  if (!modes.some(mode => mode === match.bestOf)) missing.push('赛制');
  return missing;
}

function publicMatch(match: SeasonMatch): Match {
  const { id, date, time, bestOf, status, teamA, teamB } = match;
  return { id, date, time, bestOf, status, teamA, teamB };
}

function projectBp(current: SeasonMatch, event: SeasonEvent, base: GraphicDraft, library: LibraryState): BpConfig {
  const audio = base.bp.audio;
  if (current.bp && !bpProblem(current, event, library)) return { ...current.bp, audio };
  const empty = createDefaultBpConfig();
  return {
    ...empty, audio, mode: modes.find(mode => mode === current.bestOf) ?? 'BO3',
    maps: empty.maps.map((_, i) => ({ id: 'pending-' + i, name: '' })),
  };
}

export function projectDraft(book: SeasonBook, base: GraphicDraft, library: LibraryState): GraphicDraft {
  const event = activeEvent(book) ?? newEvent('pending', '', '', library);
  const current = event.matches.find(m => m.id === event.currentId) ?? emptyMatch('pending', '', event.defaultMode, '');
  const { date, matches } = schedulePage(event);
  const count = Math.max(matches.length, 1) as GraphicDraft['todayMatchCount'];
  const todayMatches = Array.from({ length: 4 }, (_, index) =>
    publicMatch(matches[index] ?? emptyMatch('empty-' + index, '', event.defaultMode, '')));
  const bp = projectBp(current, event, base, library);
  const match = publicMatch(current);
  // The old BP renderer always assigns the first action to teamA.
  if (current.bpFirst === 'teamB' && bp.maps[0]?.name) {
    [match.teamA, match.teamB] = [match.teamB, match.teamA];
  }
  const stage = current.stage || event.defaultStage;
  const weekday = /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date))
    ? '星期' + '日一二三四五六'[new Date(date).getUTCDay()] : '';
  const onPage = matches.some(m => m.id === current.id);
  return syncDraftWithLibrary({
    ...base, match, bp, season: [event.name.trim(), event.season.trim()].filter(Boolean).join(' '),
    dayLabel: stage, dateLabel: date, weekday,
    todayMatches, todayMatchCount: count,
    holding: {
      ...base.holding, matchCount: count, stageLabel: onPage ? stage : matches[0]?.stage || event.defaultStage,
      // Holding shows a numeric score for every status except upcoming.
      matches: todayMatches.map(({ id, teamA, teamB, time }, index) => ({
        ...base.holding.matches[index], id, teamA, teamB, enabled: index < count, timeLabel: time,
        status: 'upcoming', scoreA: 0, scoreB: 0,
      })),
    },
  }, library);
}
