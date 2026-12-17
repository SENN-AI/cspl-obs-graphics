import type {MediaConfig} from '../media/model'
import { teamSnapshot } from '../shared/library.js';
import type { BpConfig, BpMode, GraphicDraft, LibraryState, Match, Team } from '../shared/state.js';

export type SeasonMatch = Match & {
  bp?: BpConfig;
  bpFirst?: 'teamA' | 'teamB';
  stage?: string;
  note?: string;
  score?: string;
  temporary?: boolean;
  customMedia?:MediaConfig;
  customSponsors?:GraphicDraft['holding']['sponsors'];
  disposition?: 'deferred' | 'cancelled';
};

export type SeasonEvent = {
  id: string;
  name: string;
  season: string;
  currentId: string;
  matches: SeasonMatch[];
  teamIds: string[];
  mapIds: string[];
  schedule?: { date: string; page: number };
  initialPage?: string[];
  defaultMode: BpMode;
  defaultStage: string;
  [extra: string]: unknown;
};

export type SeasonBook = {
  activeId: string;
  events: SeasonEvent[];
  [extra: string]: unknown;
};

export const modes: BpMode[] = ['BO1', 'BO3', 'BO5'];
export const statuses = { upcoming: '未开始', live: '进行中', finished: '已结束' };
export const keyOf = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

export function byName<T extends { name: string; aliases?: string[] }>(name: string, items: T[]) {
  const key = keyOf(name);
  if (!key) return undefined;
  const matches = items.filter(item => [item.name, ...item.aliases ?? []].some(alias => keyOf(alias) === key));
  if (matches.length > 1) throw new Error(`「${name}」对应多个名称，请在「素材」核对别名`);
  return matches[0];
}

export function resolveTeam(name: string, library: LibraryState, id: string): Team {
  const found = byName(name, library.teams);
  return found ? teamSnapshot(found) : { id, name: name.trim() };
}

export function refreshTeam(team: Team, library: LibraryState): Team {
  const found = team.libraryId && library.teams.find(t => t.id === team.libraryId);
  return found ? { ...team, ...teamSnapshot(found) } : team;
}

export function sameTeam(a: Team, b: Team) {
  if (a.libraryId && b.libraryId) return a.libraryId === b.libraryId;
  return !!keyOf(a.name) && keyOf(a.name) === keyOf(b.name);
}

export function direction(a: Match, b: Match) {
  if (sameTeam(a.teamA, b.teamA) && sameTeam(a.teamB, b.teamB)) return 'direct';
  if (sameTeam(a.teamB, b.teamA) && sameTeam(a.teamA, b.teamB)) return 'reverse';
  return undefined;
}

export function eventMaps(event: SeasonEvent, library: LibraryState) {
  return event.mapIds.flatMap(id => library.maps.find(m => m.id === id) ?? []);
}

export function activeEvent(book: SeasonBook) {
  return book.events.find(event => event.id === book.activeId) ?? book.events[0];
}

export function updateEvent(book: SeasonBook, event: SeasonEvent): SeasonBook {
  return { ...book, events: book.events.map(item => item.id === event.id ? event : item) };
}

export function includeTeams(event: SeasonEvent, matches: SeasonMatch[]) {
  const ids = new Set(event.teamIds);
  for (const match of matches) {
    if (match.teamA.libraryId) ids.add(match.teamA.libraryId);
    if (match.teamB.libraryId) ids.add(match.teamB.libraryId);
  }
  return [...ids];
}

export function setMatch(event: SeasonEvent, match: SeasonMatch): SeasonEvent {
  const exists = event.matches.some(item => item.id === match.id);
  return {
    ...event,
    teamIds: includeTeams(event, [match]),
    matches: exists ? event.matches.map(item => item.id === match.id ? match : item) : [...event.matches, match],
  };
}

export function ordered(matches: SeasonMatch[]) {
  const compare = (a: string, b: string) => a === b ? 0 : !a ? 1 : !b || a < b ? -1 : 1;
  return [...matches].sort((a, b) => compare(a.date, b.date) || compare(a.time, b.time));
}

export function chooseCurrent(book: SeasonBook, matchId: string): SeasonBook {
  const event = activeEvent(book);
  if (!event?.matches.some(m => m.id === matchId)) return book;
  const { schedule: _schedule, initialPage: _initialPage, ...rest } = event;
  return updateEvent(book, { ...rest, currentId: matchId });
}

export function prepareOnlyMatch(book: SeasonBook): SeasonBook {
  const event = activeEvent(book);
  if (event.currentId || event.schedule || event.initialPage?.length) return book;
  const eligible = event.matches.filter(m => m.status !== 'finished' && !m.disposition);
  return eligible.length === 1 ? chooseCurrent(book, eligible[0].id) : book;
}

export function nextMatchId(book: SeasonBook): string | undefined {
  const event = activeEvent(book);
  if (!event) return undefined;
  const matches = ordered(event.matches);
  const start = matches.findIndex(m => m.id === event.currentId) + 1;
  return matches.slice(start).find(m => m.status !== 'finished' && !m.disposition)?.id;
}

export function schedulePage(event: SeasonEvent) {
  const sorted = ordered(event.matches.filter(m=>!m.disposition));
  if (event.initialPage?.length && !event.schedule) {
    const items=event.initialPage.map(id=>sorted.find(m=>m.id===id)).filter((m):m is SeasonMatch=>!!m);
    if(items.length)return {date:items[0].date,page:0,pages:Math.ceil(sorted.length/4),matches:items}
  }
  const current = sorted.find(m => m.id === event.currentId);
  const pin = sorted.some(m => m.date === event.schedule?.date) ? event.schedule : undefined;
  const date = pin?.date ?? current?.date ?? sorted[0]?.date ?? '';
  const day = sorted.filter(m => m.date === date);
  const pages = Math.max(1, Math.ceil(day.length / 4));
  const target = pin?.page ?? Math.floor(day.findIndex(m => m.id === event.currentId) / 4);
  const page = Math.max(0, Math.min(pages - 1, target));
  return { date, page, pages, matches: day.slice(4 * page, 4 * page + 4) };
}

export function emptyMatch(id: string, date: string, bestOf: string, stage: string): SeasonMatch {
  return {
    id, date, bestOf, stage, time: '', status: 'upcoming',
    teamA: { id: id + '-a', name: '' }, teamB: { id: id + '-b', name: '' },
  };
}

export function newEvent(id: string, name: string, season: string, library: LibraryState): SeasonEvent {
  return {
    id, name, season, currentId: '', matches: [], defaultMode: 'BO3', defaultStage: '',
    teamIds: [], mapIds: library.maps.slice(0, 7).map(item => item.id),
  };
}

export function copyEvent(event: SeasonEvent, id: string, name: string, season: string): SeasonEvent {
  const { matches: _matches, schedule: _schedule, initialPage:_initialPage, ...settings } = event;
  return { ...structuredClone(settings), id, name, season, currentId: '', matches: [] };
}

export function createBook(draft: GraphicDraft, library: LibraryState): SeasonBook {
  const label = draft.season.trim();
  const parts = label.match(/^(.+?)\s+(S\d+)$/i);
  const event = newEvent('event-1', parts?.[1] ?? label, parts?.[2] ?? '', library);
  event.defaultStage = draft.holding.stageLabel;
  event.defaultMode = draft.bp.mode;
  const ids = draft.bp.maps.filter(m => m.name.trim()).map(m => m.libraryId || m.id);
  event.mapIds = [...new Set([...ids, ...event.mapIds])].slice(0, 7);
  const populated = (m: Match) => !!(m.teamA.name || m.teamB.name || m.time || m.date || m.teamA.logo || m.teamB.logo);
  const legacy = (m: Match): SeasonMatch => ({
    ...structuredClone(m), date: m.date || (/^\d{4}-\d\d-\d\d$/.test(draft.dateLabel) ? draft.dateLabel : ''),
    stage: event.defaultStage,
  });
  event.matches = draft.todayMatches.filter(populated).map(legacy);
  if(draft.todayMatches.slice(draft.todayMatchCount).some(populated))event.initialPage=draft.todayMatches.slice(0,draft.todayMatchCount).filter(populated).map(m=>m.id);
  if (populated(draft.match)) {
    const current = legacy(draft.match);
    const candidates = event.matches.filter(m => direction(current, m) && m.date === current.date && m.time === current.time);
    const target = candidates.find(m => m.id === current.id) ?? (candidates.length === 1 ? candidates[0] : undefined);
    let id = target?.id ?? current.id;
    while (!target && event.matches.some(m => m.id === id)) id += '-current';
    const item: SeasonMatch = { ...target, ...current, id };
    if (ids.length === 7) item.bp = structuredClone(draft.bp);
    if (target && direction(current, target) === 'reverse') {
      item.teamA = current.teamB;
      item.teamB = current.teamA;
      if (item.bp) item.bpFirst = 'teamB';
    }
    event.currentId = id;
    event.matches = target ? event.matches.map(m => m === target ? item : m) : [...event.matches, item];
  }
  event.teamIds = includeTeams(event, event.matches);
  return { activeId: event.id, events: [event] };
}

// Imported choices refer to these fixtures and aliases, even before the next desktop poll.
export function importContext(event: SeasonEvent, library: LibraryState) {
  const fixtures = event.matches.map(({ customMedia: _media, customSponsors: _sponsors, ...match }) => match);
  return JSON.stringify([event.id, event.currentId, fixtures, event.defaultStage, event.defaultMode, event.teamIds, event.mapIds, library]);
}
