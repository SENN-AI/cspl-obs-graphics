import { describe, expect, it } from 'vitest';
import { applyImportedBpToDraft, parseBpImport } from '../src/shared/bp-import.js';
import { createDefaultLibrary } from '../src/shared/library.js';
import { createDefaultState } from '../src/shared/state.js';

const bo3Text = `Team1 ban Province
Team2 ban Rust
Team1 pick Hanami
Team2 pick Hanami side CT
Team2 pick Sandstone
Team1 pick Sandstone side T
Team1 ban Breeze
Team2 ban Dune
Prison Left
Team1 pick Prison side CT`;

const bo1Text = `Team1 ban Province
Team2 ban Rust
Team1 ban Hanami
Team2 ban Sandstone
Team1 ban Breeze
Team2 ban Dune
Prison Left
Team 1 pick Prison side T`;

const bo5Text = `Team1 ban Province
Team2 ban Rust
Team1 pick Hanami
Team2 pick Hanami side CT
Team2 pick Sandstone
Team1 pick Sandstone side T
Team1 pick Breeze
Team2 pick Breeze side CT
Team2 pick Dune
Team1 pick Dune side T
Team1 pick Prison
Team2 pick Prison side CT`;

const libraryTeams = [
  { id: 'kag', name: 'KAG', logo: '/kag.png' },
  { id: 'team-cga', name: 'TEAM CGA', logo: '/team-cga.png' },
];

const namedBo3Text = `KAG ban Province
TEAM CGA ban Rust
KAG pick Hanami
TEAM CGA pick Hanami side CT
TEAM CGA pick Sandstone
KAG pick Sandstone side T
KAG ban Breeze
TEAM CGA ban Dune
Prison Left
KAG pick Prison side CT`;

const namedBo1Text = `KAG ban Province
TEAM CGA ban Rust
KAG ban Hanami
TEAM CGA ban Sandstone
KAG ban Breeze
TEAM CGA ban Dune
Prison Left
KAG pick Prison side T`;

const namedBo5Text = `KAG ban Province
TEAM CGA ban Rust
KAG pick Hanami
TEAM CGA pick Hanami side CT
TEAM CGA pick Sandstone
KAG pick Sandstone side T
KAG pick Breeze
TEAM CGA pick Breeze side CT
TEAM CGA pick Dune
KAG pick Dune side T
KAG pick Prison
TEAM CGA pick Prison side CT`;

const compactBo1Text = `1Max ban Prison
XvN ban Hanami
1Max ban Breeze
XvN ban Rust
1Max ban Sandstone
XvN ban Province
1Max pick side CT`;

describe('BP 文本导入', () => {
  it('从真实地图名自动识别并生成 BO3', () => {
    const result = parseBpImport(bo3Text, createDefaultLibrary().maps);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.mode).toBe('BO3');
    expect(result.config.maps.map((map) => map.name)).toEqual([
      'Province', 'Rust', 'Hanami', 'Sandstone', 'Breeze', 'Dune', 'Prison',
    ]);
    expect(result.config.sideChoices).toEqual({ map3: 'CT', map4: 'T', map5: 'CT', map6: 'T', map7: 'CT' });
  });

  it('从六次禁用自动识别并生成 BO1', () => {
    const result = parseBpImport(bo1Text, createDefaultLibrary().maps);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.mode).toBe('BO1');
    expect(result.config.sideChoices.map7).toBe('T');
  });

  it('从两次禁用和五组选择自动识别并生成 BO5', () => {
    const result = parseBpImport(bo5Text, createDefaultLibrary().maps);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.mode).toBe('BO5');
    expect(result.config.maps.map((map) => map.name)).toEqual([
      'Province', 'Rust', 'Hanami', 'Sandstone', 'Breeze', 'Dune', 'Prison',
    ]);
    expect(result.config.sideChoices).toEqual({ map3: 'CT', map4: 'T', map5: 'CT', map6: 'T', map7: 'CT' });
  });

  it('使用资料库真实队名时返回双方队伍并生成完整 BO3', () => {
    const result = parseBpImport(namedBo3Text, createDefaultLibrary().maps, libraryTeams);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.teamIds).toEqual({ team1: 'kag', team2: 'team-cga' });
    expect(result.config.mode).toBe('BO3');
    expect(result.config.maps.map((map) => map.name)).toEqual([
      'Province', 'Rust', 'Hanami', 'Sandstone', 'Breeze', 'Dune', 'Prison',
    ]);
    expect(result.config.sideChoices).toEqual({ map3: 'CT', map4: 'T', map5: 'CT', map6: 'T', map7: 'CT' });
  });

  it('应用导入结果时只选择资料库已有队伍且保留 BP 音频', () => {
    const library = { ...createDefaultLibrary(), teams: structuredClone(libraryTeams) };
    const state = createDefaultState();
    const originalLibrary = structuredClone(library);
    const result = parseBpImport(namedBo3Text, library.maps, library.teams);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const nextDraft = applyImportedBpToDraft(state.draft, library, result.config, result.teamIds);

    expect(nextDraft.match.teamA).toEqual({ id: 'kag', libraryId: 'kag', name: 'KAG', shortName: 'KAG', logo: '/kag.png' });
    expect(nextDraft.match.teamB).toEqual({ id: 'team-cga', libraryId: 'team-cga', name: 'TEAM CGA', shortName: 'TEAM CGA', logo: '/team-cga.png' });
    expect(nextDraft.match.bestOf).toBe('BO3');
    expect(nextDraft.bp.audio).toEqual(state.draft.bp.audio);
    expect(library).toEqual(originalLibrary);
  });

  it('BO1 同样支持资料库真实队名', () => {
    const result = parseBpImport(namedBo1Text, createDefaultLibrary().maps, libraryTeams);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.teamIds).toEqual({ team1: 'kag', team2: 'team-cga' });
    expect(result.config.mode).toBe('BO1');
    expect(result.config.sideChoices.map7).toBe('T');
  });

  it('BO5 使用资料库真实队名并自动设置赛制', () => {
    const library = { ...createDefaultLibrary(), teams: structuredClone(libraryTeams) };
    const state = createDefaultState();
    const result = parseBpImport(namedBo5Text.toLowerCase(), library.maps, library.teams);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const nextDraft = applyImportedBpToDraft(state.draft, library, result.config, result.teamIds);
    expect(result.teamIds).toEqual({ team1: 'kag', team2: 'team-cga' });
    expect(nextDraft.match.bestOf).toBe('BO5');
    expect(nextDraft.match.teamA.libraryId).toBe('kag');
    expect(nextDraft.match.teamB.libraryId).toBe('team-cga');
  });

  it('真实队名接受大小写和多余空格差异', () => {
    const result = parseBpImport(namedBo3Text.toLowerCase().replaceAll(' ', '   '), createDefaultLibrary().maps, libraryTeams);
    expect(result.ok).toBe(true);
  });

  it('未入库战队也会按文本自然识别并写入本场对阵', () => {
    const library = { ...createDefaultLibrary(), teams: structuredClone(libraryTeams) };
    const state = createDefaultState();
    const result = parseBpImport(namedBo3Text.replaceAll('KAG', '1Max').replaceAll('TEAM CGA', 'XvN'), library.maps, library.teams);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.teamIds).toEqual({});
    expect(result.teams.team1).toMatchObject({ name: '1Max', shortName: '1Max' });
    expect(result.teams.team2).toMatchObject({ name: 'XvN', shortName: 'XvN' });

    const nextDraft = applyImportedBpToDraft(state.draft, library, result.config, result.teamIds, result.teams);
    expect(nextDraft.match.teamA).toMatchObject({ name: '1Max', shortName: '1Max' });
    expect(nextDraft.match.teamB).toMatchObject({ name: 'XvN', shortName: 'XvN' });
    expect(library.teams).toEqual(libraryTeams);
  });

  it('不按固定行数限制：省略 Left 行时从未出现的地图自动补齐', () => {
    const result = parseBpImport(compactBo1Text, createDefaultLibrary().maps);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.mode).toBe('BO1');
    expect(result.config.maps.map((map) => map.name)).toEqual([
      'Prison', 'Hanami', 'Breeze', 'Rust', 'Sandstone', 'Province', 'Dune',
    ]);
    expect(result.config.sideChoices.map7).toBe('CT');
    expect(result.teams.team1?.name).toBe('1Max');
    expect(result.teams.team2?.name).toBe('XvN');
  });

  it('忽略非 BP 标题与说明行，保留原始 BP 行号', () => {
    const result = parseBpImport(`地图 BP 结果\n比赛：1Max vs XvN\n${compactBo1Text}`, createDefaultLibrary().maps);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.mode).toBe('BO1');
    expect(result.config.maps.at(-1)?.name).toBe('Dune');
  });

  it('同一 BP 位置出现不同真实队名时拒绝导入', () => {
    const rows = namedBo3Text.split('\n');
    rows[2] = 'TEAM CGA pick Hanami';
    const result = parseBpImport(rows.join('\n'), createDefaultLibrary().maps, libraryTeams);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0].line).toBe(3);
  });

  it('接受大小写和多余空格差异', () => {
    const result = parseBpImport(bo1Text.toLowerCase().replaceAll(' ', '   '), createDefaultLibrary().maps);
    expect(result.ok).toBe(true);
  });

  it.each([
    ['未知地图', bo3Text.replace('Province', 'Unknown'), 1],
    ['重复地图', bo3Text.replace('Rust', 'Province'), 2],
    ['缺少阵营', bo3Text.replace('side CT', 'side'), 4],
    ['错误操作方', bo3Text.replace('Team2 pick Hanami side CT', 'Team1 pick Hanami side CT'), 4],
    ['BO5 错误选边地图', bo5Text.replace('Team2 pick Breeze side CT', 'Team2 pick Dune side CT'), 8],
  ])('%s 时返回行号且不生成部分配置', (_label, text, line) => {
    const result = parseBpImport(text, createDefaultLibrary().maps);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((error) => error.line === line)).toBe(true);
    expect('config' in result).toBe(false);
  });
});
