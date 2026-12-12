import { createReadyState } from './fixtures.js';
import { describe, expect, it } from 'vitest';
import {
  AVAILABLE_TEMPLATES,
  applyTodayMatchToHolding,
  createDefaultState,
  normalizeTemplateName,
  publishDraft,
  setTodayMatchAsCurrent,
  validateDraft,
} from '../src/shared/state.js';

describe('CSPL graphic state', () => {
  it('exposes the four retained templates and migrates the removed next template', () => {
    expect(AVAILABLE_TEMPLATES).toEqual(['holding', 'bp', 'matchup', 'today']);
    expect(normalizeTemplateName('next')).toBe('matchup');
    expect(normalizeTemplateName('bp')).toBe('bp');
    expect(normalizeTemplateName('holding')).toBe('holding');
  });

  it('新安装保留四个空位置，默认只显示一场', () => {
    const state = createDefaultState();
    expect(state.draft.template).toBe('today');
    expect(state.draft.todayMatches).toHaveLength(4);
    expect(state.draft.todayMatches[0].time).toBe('');
    expect(state.draft.todayMatchCount).toBe(1);
    expect(state.draft.dateLabel).toBe('');
    expect(state.draft.todayMatches[0].teamA.shortName).toBe('');
  });

  it('keeps pause and victory cue playlists outside the editable draft', () => {
    const state = createReadyState();

    expect(state.audioCues).toEqual({
      pause: [],
      victory: [],
      playback: { status: 'idle', requestId: 0 },
    });
    expect('audioCues' in state.draft).toBe(false);
  });

  it('keeps draft edits off air until publish', () => {
    const state = createReadyState();
    state.draft.match.teamA.name = 'NEW TEAM';
    expect(state.live.match.teamA.name).not.toBe('NEW TEAM');

    const published = publishDraft(state);
    expect(published.live.match.teamA.name).toBe('NEW TEAM');
    expect(published.live.revision).toBe(1);
  });

  it('rejects an incomplete single-match draft before publishing', () => {
    const state = createReadyState();
    state.draft.template = 'matchup';
    state.draft.match.teamB.name = '';
    const result = validateDraft(state.draft);
    expect(result.valid).toBe(false);
    expect(result.errors.some((error) => error.includes('右方战队名称不能为空'))).toBe(true);
  });

  it('rejects selecting the same library team on both sides', () => {
    const state = createReadyState();
    state.draft.template = 'matchup';
    state.draft.match.teamA.libraryId = 'same-team';
    state.draft.match.teamB.libraryId = 'same-team';

    expect(validateDraft(state.draft).errors.some((error) => error.includes('同一场比赛不能选择相同战队'))).toBe(true);
  });

  it('只校验当前准备上屏的模板，不被未使用模板中的旧数据阻塞', () => {
    const state = createReadyState();
    state.draft.template = 'today';
    state.draft.match.teamB.name = '';
    state.draft.holding.stageLabel = 'A'.repeat(25);

    expect(validateDraft(state.draft)).toMatchObject({ valid: true, errors: [] });
  });

  it('把今日比赛设为本场时复制双方、时间、状态和赛制，并同步 BP 模式', () => {
    const state = createReadyState();
    state.draft.todayMatches[2] = {
      ...state.draft.todayMatches[2],
      time: '18:45',
      bestOf: 'BO5',
      status: 'live',
      teamA: { id: 'a', libraryId: 'team-a', name: 'Alpha', shortName: 'ALP', logo: '/alpha.png' },
      teamB: { id: 'b', libraryId: 'team-b', name: 'Bravo', shortName: 'BRV', logo: '/bravo.png' },
    };

    const next = setTodayMatchAsCurrent(state.draft, 2);

    expect(next.match).toMatchObject({ time: '18:45', bestOf: 'BO5', status: 'live' });
    expect(next.match.teamA.libraryId).toBe('team-a');
    expect(next.match.teamB.libraryId).toBe('team-b');
    expect(next.bp.mode).toBe('BO5');
  });

  it('带入今日比赛到挂机场次时保留挂机专用时间和比分', () => {
    const state = createReadyState();
    const original = state.draft.holding.matches[1];
    original.timeLabel = '明日 20:00';
    original.scoreA = 2;
    original.scoreB = 1;
    state.draft.todayMatches[0].status = 'finished';

    const next = applyTodayMatchToHolding(state.draft.holding, 1, state.draft.todayMatches[0]);

    expect(next.matches[1]).toMatchObject({ timeLabel: '明日 20:00', scoreA: 2, scoreB: 1, status: 'finished' });
    expect(next.matches[1].teamA.name).toBe(state.draft.todayMatches[0].teamA.name);
    expect(next.matches[1].teamB.name).toBe(state.draft.todayMatches[0].teamB.name);
  });
});
