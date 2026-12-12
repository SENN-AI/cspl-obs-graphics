import { createDefaultAudioCueState, normalizeBpAudio, type GraphicDraft, type GraphicState, type LibraryState, type LibraryTeam, type Team } from './state.js';

export const FIXED_MAPS = [
  { id: 'province', name: 'Province' },
  { id: 'rust', name: 'Rust' },
  { id: 'hanami', name: 'Hanami' },
  { id: 'sandstone', name: 'Sandstone' },
  { id: 'breeze', name: 'Breeze' },
  { id: 'dune', name: 'Dune' },
  { id: 'prison', name: 'Prison' },
] as const;

export function createDefaultLibrary(): LibraryState {
  return {
    teams: [],
    maps: FIXED_MAPS.map((map) => ({ ...map, image: '' })),
  };
}

function normalizeDraftBpAudio<T extends GraphicDraft>(draft: T): T {
  return {
    ...draft,
    todayMatchCount: draft.todayMatchCount ?? 4,
    bp: { ...draft.bp, audio: normalizeBpAudio(draft.bp?.audio) },
  };
}

export function ensureStateLibrary(state: GraphicState): GraphicState {
  return {
    ...state,
    onboarding: state.onboarding ?? { skipped: false, completed: false, pictureConfirmedAt: null, audioConfirmedAt: null },
    draft: normalizeDraftBpAudio(state.draft),
    live: normalizeDraftBpAudio(state.live),
    previousLive: state.previousLive ? normalizeDraftBpAudio(state.previousLive) : state.previousLive,
    library: state.library ?? createDefaultLibrary(),
    audioCues: state.audioCues ?? createDefaultAudioCueState(),
  };
}

function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

function validateTeam(library: LibraryState, team: LibraryTeam, excludeId?: string): LibraryTeam {
  const normalized = { ...team, name: normalizeName(team.name), logo: team.logo.trim() };
  if (!normalized.name) throw new Error('战队名称不能为空');
  if (library.teams.some((item) => item.id !== excludeId && item.name.toLocaleLowerCase() === normalized.name.toLocaleLowerCase())) {
    throw new Error('战队名称不能重复');
  }
  return normalized;
}

export function addTeamToLibrary(library: LibraryState, team: LibraryTeam): LibraryState {
  if (library.teams.length >= 16) throw new Error('战队库最多保存 16 支战队');
  const normalized = validateTeam(library, team);
  return { ...library, teams: [...library.teams, normalized] };
}

export function updateTeamInLibrary(
  library: LibraryState,
  id: string,
  changes: Pick<LibraryTeam, 'name' | 'logo'>,
): LibraryState {
  const current = library.teams.find((team) => team.id === id);
  if (!current) throw new Error('未找到战队');
  const updated = validateTeam(library, { ...current, ...changes, id }, id);
  return { ...library, teams: library.teams.map((team) => (team.id === id ? updated : team)) };
}

function visitDraftTeams(draft: GraphicDraft, transform: (team: Team) => Team): GraphicDraft {
  const clone = structuredClone(draft);
  clone.match.teamA = transform(clone.match.teamA);
  clone.match.teamB = transform(clone.match.teamB);
  clone.todayMatches = clone.todayMatches.map((match) => ({
    ...match,
    teamA: transform(match.teamA),
    teamB: transform(match.teamB),
  }));
  clone.holding.matches = clone.holding.matches.map((match) => ({
    ...match,
    teamA: transform(match.teamA),
    teamB: transform(match.teamB),
  }));
  return clone;
}

export function syncDraftWithLibrary(draft: GraphicDraft, library: LibraryState): GraphicDraft {
  const synced = visitDraftTeams(draft, (team) => {
    if (!team.libraryId) return team;
    const source = library.teams.find((item) => item.id === team.libraryId);
    return source
      ? { ...team, id: source.id, libraryId: source.id, name: source.displayName?.trim()||source.name, shortName: source.shortName?.trim()||source.displayName?.trim()||source.name, logo: source.logo||source.alternate||'' }
      : team;
  });

  synced.bp.maps = synced.bp.maps.map((map) => {
    if (!map.libraryId) return map;
    const source = library.maps.find((item) => item.id === map.libraryId);
    return source ? { ...map, id: source.id, libraryId: source.id, name: source.name, image: source.image } : map;
  });
  return synced;
}

export function detachTeamFromDraft(draft: GraphicDraft, teamId: string): GraphicDraft {
  return visitDraftTeams(draft, (team) => {
    if (team.libraryId !== teamId) return team;
    const { libraryId: _libraryId, ...snapshot } = team;
    return snapshot;
  });
}

export function teamSnapshot(team: LibraryTeam): Team {
  return { id: team.id, libraryId: team.id, name: team.name, shortName: team.name, logo: team.logo };
}
