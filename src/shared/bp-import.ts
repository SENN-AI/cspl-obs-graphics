import { teamSnapshot } from './library.js';
import type { BpConfig, BpMapSlot, BpMode, BpSide, GraphicDraft, LibraryMap, LibraryState, LibraryTeam, Team } from './state.js';

export type BpImportError = { line: number; reason: string };
export type ImportedBpConfig = Omit<BpConfig, 'audio'>;
export type ImportedBpTeamIds = { team1?: string; team2?: string };
export type ImportedBpTeams = { team1?: Team; team2?: Team };
export type BpImportResult =
  | { ok: true; config: ImportedBpConfig; teamIds: ImportedBpTeamIds; teams: ImportedBpTeams }
  | { ok: false; errors: BpImportError[] };

type ParsedLine = {
  line: number;
  team?: 1 | 2;
  actorName?: string;
  libraryTeam?: LibraryTeam;
  action: 'ban' | 'pick' | 'left';
  map?: LibraryMap;
  side?: BpSide;
};

type ExpectedStep = {
  kind: 'map' | 'side' | 'left';
  action: ParsedLine['action'];
  team?: 1 | 2;
  mapIndex: number;
  sideKey?: keyof BpConfig['sideChoices'];
  optional?: boolean;
};

type ResolvedTeam = { name: string; libraryTeam?: LibraryTeam };
type ResolvedTeams = { 1?: ResolvedTeam; 2?: ResolvedTeam };

type ModeMatch =
  | { ok: true; config: ImportedBpConfig; teamIds: ImportedBpTeamIds; teams: ImportedBpTeams }
  | { ok: false; error: BpImportError; matchedRows: number };

const DEFAULT_SIDE_CHOICES: BpConfig['sideChoices'] = {
  map3: 'CT',
  map4: 'T',
  map5: 'CT',
  map6: 'T',
  map7: 'CT',
};

const MODE_STEPS: Record<BpMode, ExpectedStep[]> = {
  BO1: [
    { kind: 'map', action: 'ban', team: 1, mapIndex: 0 },
    { kind: 'map', action: 'ban', team: 2, mapIndex: 1 },
    { kind: 'map', action: 'ban', team: 1, mapIndex: 2 },
    { kind: 'map', action: 'ban', team: 2, mapIndex: 3 },
    { kind: 'map', action: 'ban', team: 1, mapIndex: 4 },
    { kind: 'map', action: 'ban', team: 2, mapIndex: 5 },
    { kind: 'left', action: 'left', mapIndex: 6, optional: true },
    { kind: 'side', action: 'pick', team: 1, mapIndex: 6, sideKey: 'map7' },
  ],
  BO3: [
    { kind: 'map', action: 'ban', team: 1, mapIndex: 0 },
    { kind: 'map', action: 'ban', team: 2, mapIndex: 1 },
    { kind: 'map', action: 'pick', team: 1, mapIndex: 2 },
    { kind: 'side', action: 'pick', team: 2, mapIndex: 2, sideKey: 'map3' },
    { kind: 'map', action: 'pick', team: 2, mapIndex: 3 },
    { kind: 'side', action: 'pick', team: 1, mapIndex: 3, sideKey: 'map4' },
    { kind: 'map', action: 'ban', team: 1, mapIndex: 4 },
    { kind: 'map', action: 'ban', team: 2, mapIndex: 5 },
    { kind: 'left', action: 'left', mapIndex: 6, optional: true },
    { kind: 'side', action: 'pick', team: 1, mapIndex: 6, sideKey: 'map7' },
  ],
  BO5: [
    { kind: 'map', action: 'ban', team: 1, mapIndex: 0 },
    { kind: 'map', action: 'ban', team: 2, mapIndex: 1 },
    { kind: 'map', action: 'pick', team: 1, mapIndex: 2 },
    { kind: 'side', action: 'pick', team: 2, mapIndex: 2, sideKey: 'map3' },
    { kind: 'map', action: 'pick', team: 2, mapIndex: 3 },
    { kind: 'side', action: 'pick', team: 1, mapIndex: 3, sideKey: 'map4' },
    { kind: 'map', action: 'pick', team: 1, mapIndex: 4 },
    { kind: 'side', action: 'pick', team: 2, mapIndex: 4, sideKey: 'map5' },
    { kind: 'map', action: 'pick', team: 2, mapIndex: 5 },
    { kind: 'side', action: 'pick', team: 1, mapIndex: 5, sideKey: 'map6' },
    { kind: 'map', action: 'pick', team: 1, mapIndex: 6 },
    { kind: 'side', action: 'pick', team: 2, mapIndex: 6, sideKey: 'map7' },
  ],
};

export function createBpImportExample(mode: BpMode, maps: LibraryMap[], teamA = 'Team1', teamB = 'Team2'): string {
  return MODE_STEPS[mode].map((step) => {
    const map = maps[step.mapIndex]?.name || `Map${step.mapIndex + 1}`;
    const actor = step.team === 1 ? teamA : teamB;
    if (step.kind === 'left') return `${map} left`;
    if (step.kind === 'side') return `${actor} pick ${map} side CT`;
    return `${actor} ${step.action} ${map}`;
  }).join('\n');
}

function failure(line: number, reason: string): Extract<BpImportResult, { ok: false }> {
  return { ok: false, errors: [{ line, reason }] };
}

function lineError(line: number, reason: string): BpImportError {
  return { line, reason };
}

function normalizeLookupName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function normalizeDisplayName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

function findMap(name: string, maps: LibraryMap[]): LibraryMap | undefined {
  const normalized = normalizeLookupName(name.replace(/[，。；;]+$/, ''));
  return maps.find((item) => normalizeLookupName(item.name) === normalized);
}

function parseLine(raw: string, line: number, maps: LibraryMap[], teams: LibraryTeam[]): ParsedLine | Extract<BpImportResult, { ok: false }> {
  const normalized = raw.trim().replace(/\s+/g, ' ').replace(/^(?:[-*•]\s+|\d+[.)、]\s+)/, '');
  const leftMatch = normalized.match(/^(.+?)\s+left$/i) ?? normalized.match(/^left\s+(.+?)$/i);
  if (leftMatch) {
    const map = findMap(leftMatch[1], maps);
    if (!map) return failure(line, `未知地图：${leftMatch[1].trim()}`);
    return { line, action: 'left', map };
  }

  const actionMatch = normalized.match(/^(.+?)\s+(ban|pick)(?:\s+(.+))?$/i);
  if (!actionMatch) return failure(line, '无法识别该行格式');

  const actorName = normalizeDisplayName(actionMatch[1]);
  const teamAlias = actorName.match(/^team\s*([12])$/i);
  if (!teamAlias && /^team\s*\d+$/i.test(actorName)) return failure(line, '操作方只能写 Team1 或 Team2');

  const action = actionMatch[2].toLowerCase() as 'ban' | 'pick';
  const rest = actionMatch[3]?.trim();
  if (!rest) return failure(line, `${action === 'ban' ? '禁用' : '选择'}行必须包含地图，选边可写为 “Team1 pick side CT”`);

  let mapName: string | undefined;
  let side: BpSide | undefined;
  const sideOnlyMatch = rest.match(/^side\s+(T|CT)$/i);
  const mapAndSideMatch = rest.match(/^(.+?)\s+side(?:\s+(T|CT))?$/i);
  if (sideOnlyMatch) {
    side = sideOnlyMatch[1].toUpperCase() as BpSide;
  } else if (mapAndSideMatch) {
    if (!mapAndSideMatch[2]) return failure(line, '阵营行必须包含 T 或 CT');
    mapName = mapAndSideMatch[1].trim();
    side = mapAndSideMatch[2].toUpperCase() as BpSide;
  } else if (/^side$/i.test(rest)) {
    return failure(line, '阵营行必须包含 T 或 CT');
  } else {
    mapName = rest;
  }

  const map = mapName ? findMap(mapName, maps) : undefined;
  if (mapName && !map) return failure(line, `未知地图：${mapName}`);

  const libraryTeam = teamAlias ? undefined : teams.find((item) => normalizeLookupName(item.name) === normalizeLookupName(actorName));
  return {
    line,
    team: teamAlias ? Number(teamAlias[1]) as 1 | 2 : undefined,
    actorName: teamAlias ? undefined : actorName,
    libraryTeam,
    action,
    map,
    side,
  };
}

function isFailure(value: ParsedLine | Extract<BpImportResult, { ok: false }>): value is Extract<BpImportResult, { ok: false }> {
  return 'ok' in value && value.ok === false;
}

function looksLikeBpLine(raw: string, maps: LibraryMap[]): boolean {
  const normalized = normalizeLookupName(raw);
  return /\b(?:ban|pick|left|side)\b/i.test(raw) || maps.some((map) => normalized.includes(normalizeLookupName(map.name)));
}

function bindTeam(line: ParsedLine, expectedTeam: 1 | 2 | undefined, resolvedTeams: ResolvedTeams): BpImportError | null {
  if (!expectedTeam) return line.team || line.actorName ? lineError(line.line, '该操作不应包含战队') : null;
  if (line.team !== undefined && line.team !== expectedTeam) return lineError(line.line, '操作方或动作顺序不符合 BP 规则');
  if (!line.actorName) return null;

  const incomingName = normalizeLookupName(line.actorName);
  const assignedTeam = resolvedTeams[expectedTeam];
  if (assignedTeam && normalizeLookupName(assignedTeam.name) !== incomingName) {
    return lineError(line.line, `该行应由 ${assignedTeam.name} 操作`);
  }

  const otherTeam = resolvedTeams[expectedTeam === 1 ? 2 : 1];
  if (otherTeam && normalizeLookupName(otherTeam.name) === incomingName) return lineError(line.line, '双方战队不能相同');

  if (!assignedTeam) {
    resolvedTeams[expectedTeam] = {
      name: line.libraryTeam?.name ?? line.actorName,
      libraryTeam: line.libraryTeam,
    };
  }
  return null;
}

function mapSlot(map: LibraryMap): BpMapSlot {
  return { id: map.id, libraryId: map.id, name: map.name, image: map.image };
}

function describeMissingStep(step: ExpectedStep): string {
  if (step.kind === 'side') return '对应地图的 T／CT 选边';
  if (step.kind === 'left') return '剩余地图';
  return step.action === 'ban' ? '禁用地图' : '选图';
}

function matchStep(
  line: ParsedLine,
  step: ExpectedStep,
  primaryMaps: Array<LibraryMap | undefined>,
  sideChoices: BpConfig['sideChoices'],
  resolvedTeams: ResolvedTeams,
): BpImportError | null {
  if (line.action !== step.action) return lineError(line.line, '操作方或动作顺序不符合 BP 规则');

  const teamError = bindTeam(line, step.team, resolvedTeams);
  if (teamError) return teamError;

  if (step.kind === 'side') {
    if (!line.side) return lineError(line.line, '阵营行必须包含 T 或 CT');
    const targetMap = primaryMaps[step.mapIndex];
    if (!targetMap) return lineError(line.line, '选边前缺少对应地图');
    if (line.map && line.map.id !== targetMap.id) return lineError(line.line, '阵营选择必须对应上一张已选择地图');
    sideChoices[step.sideKey!] = line.side;
    return null;
  }

  if (!line.map) return lineError(line.line, `${step.kind === 'left' ? '剩余地图' : step.action === 'ban' ? '禁用' : '选图'}行必须包含地图`);
  if (line.side) return lineError(line.line, '该操作不应包含阵营');
  if (primaryMaps.some((map) => map?.id === line.map!.id)) return lineError(line.line, `地图重复：${line.map.name}`);
  primaryMaps[step.mapIndex] = line.map;
  return null;
}

function importedTeam(team: ResolvedTeam | undefined): Team | undefined {
  if (!team) return undefined;
  if (team.libraryTeam) return teamSnapshot(team.libraryTeam);
  return {
    id: `imported-${encodeURIComponent(normalizeLookupName(team.name))}`,
    name: team.name,
    shortName: team.name,
  };
}

function fillRemainingMap(primaryMaps: Array<LibraryMap | undefined>, mapIndex: number, maps: LibraryMap[], line: number): BpImportError | null {
  const remainingMaps = maps.filter((map) => !primaryMaps.some((selected) => selected?.id === map.id));
  if (remainingMaps.length !== 1) return lineError(line, '无法从已选择地图推断唯一的剩余地图');
  primaryMaps[mapIndex] = remainingMaps[0];
  return null;
}

function matchMode(mode: BpMode, parsed: ParsedLine[], maps: LibraryMap[]): ModeMatch {
  const primaryMaps: Array<LibraryMap | undefined> = Array.from({ length: 7 });
  const sideChoices = { ...DEFAULT_SIDE_CHOICES };
  const resolvedTeams: ResolvedTeams = {};
  let sourceIndex = 0;
  let matchedRows = 0;

  for (const step of MODE_STEPS[mode]) {
    const line = parsed[sourceIndex];
    if (step.optional && step.kind === 'left' && (!line || line.action !== 'left')) {
      const error = fillRemainingMap(primaryMaps, step.mapIndex, maps, parsed.at(-1)?.line ?? 1);
      if (error) return { ok: false, error, matchedRows };
      continue;
    }
    if (!line) {
      return { ok: false, error: lineError(parsed.at(-1)?.line ?? 1, `缺少${describeMissingStep(step)}`), matchedRows };
    }

    const error = matchStep(line, step, primaryMaps, sideChoices, resolvedTeams);
    if (error) return { ok: false, error, matchedRows };
    sourceIndex += 1;
    matchedRows += 1;
  }

  if (sourceIndex < parsed.length) {
    return { ok: false, error: lineError(parsed[sourceIndex].line, '该行不属于自动识别出的 BP 流程'), matchedRows };
  }

  const missingMapIndex = primaryMaps.findIndex((map) => !map);
  if (missingMapIndex >= 0) {
    const error = fillRemainingMap(primaryMaps, missingMapIndex, maps, parsed.at(-1)?.line ?? 1);
    if (error) return { ok: false, error, matchedRows };
  }

  const team1 = importedTeam(resolvedTeams[1]);
  const team2 = importedTeam(resolvedTeams[2]);
  const teamIds: ImportedBpTeamIds = {};
  if (team1?.libraryId) teamIds.team1 = team1.libraryId;
  if (team2?.libraryId) teamIds.team2 = team2.libraryId;

  return {
    ok: true,
    teamIds,
    teams: { ...(team1 ? { team1 } : {}), ...(team2 ? { team2 } : {}) },
    config: {
      mode,
      maps: primaryMaps.map((map) => mapSlot(map!)),
      sideChoices,
    },
  };
}

export function applyImportedBpToDraft(
  draft: GraphicDraft,
  library: LibraryState,
  config: ImportedBpConfig,
  teamIds: ImportedBpTeamIds,
  teams: ImportedBpTeams = {},
): GraphicDraft {
  const team1 = teamIds.team1 ? library.teams.find((team) => team.id === teamIds.team1) : undefined;
  const team2 = teamIds.team2 ? library.teams.find((team) => team.id === teamIds.team2) : undefined;
  return {
    ...draft,
    bp: { ...draft.bp, ...config },
    match: {
      ...draft.match,
      bestOf: config.mode,
      ...(team1 ? { teamA: teamSnapshot(team1) } : teams.team1 ? { teamA: teams.team1 } : {}),
      ...(team2 ? { teamB: teamSnapshot(team2) } : teams.team2 ? { teamB: teams.team2 } : {}),
    },
  };
}

export function parseBpImport(text: string, maps: LibraryMap[], teams: LibraryTeam[] = []): BpImportResult {
  const parsed: ParsedLine[] = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    if (!raw.trim()) continue;
    const result = parseLine(raw, index + 1, maps, teams);
    if (isFailure(result)) {
      if (looksLikeBpLine(raw, maps)) return result;
      continue;
    }
    parsed.push(result);
  }

  if (!parsed.length) return failure(1, '未找到可识别的 BP 操作');

  const attempts = (['BO1', 'BO3', 'BO5'] as BpMode[]).map((mode) => matchMode(mode, parsed, maps));
  const success = attempts.find((attempt): attempt is Extract<ModeMatch, { ok: true }> => attempt.ok);
  if (success) return { ok: true, config: success.config, teamIds: success.teamIds, teams: success.teams };

  const bestFailure = attempts
    .filter((attempt): attempt is Extract<ModeMatch, { ok: false }> => !attempt.ok)
    .sort((left, right) => right.matchedRows - left.matchedRows)[0];
  return { ok: false, errors: [bestFailure.error] };
}
