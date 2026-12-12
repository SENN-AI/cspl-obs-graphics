import { describe, expect, it } from 'vitest';
import { createDefaultState } from '../src/shared/state.js';
import { ensureStateLibrary } from '../src/shared/library.js';
import { isDraftSynced } from '../src/shared/control-workflow.js';
import { activeTodayMatches } from '../src/shared/draft-content.mjs';
import { checkReadiness, validateDraftForTemplate } from '../src/shared/draft-validation.mjs';
import { createBpImportExample, parseBpImport } from '../src/shared/bp-import.js';
import { createReadyState } from './fixtures.js';

describe('产品工作流数据契约', () => {
  it('新安装为空白一场，旧状态缺少场数时仍为四场', () => {
    const fresh = createDefaultState();
    expect(activeTodayMatches(fresh.draft)).toHaveLength(1);
    expect(fresh.draft.todayMatches.every((m) => !m.time && !m.teamA.name && !m.teamB.name)).toBe(true);
    delete (fresh.draft as Partial<typeof fresh.draft>).todayMatchCount;
    expect(ensureStateLibrary(fresh).draft.todayMatchCount).toBe(4);
  });
  it('隐藏场次保留但不参与当前赛程校验和同步', () => {
    const state = createReadyState();
    state.draft.todayMatchCount = state.live.todayMatchCount = 1;
    state.draft.todayMatches[3].teamA.name = '';
    expect(validateDraftForTemplate(state.draft).valid).toBe(true);
    expect(isDraftSynced(state.draft, state.live)).toBe(true);
    state.draft.todayMatchCount = 4;
    expect(validateDraftForTemplate(state.draft).issues).toContainEqual(expect.objectContaining({ path: 'todayMatches.3.teamA' }));
    expect(activeTodayMatches(state.draft)[3].teamA.name).toBe('');
  });
  it('嵌套键顺序和运行时变化不产生待同步，活动模板变化会产生', () => {
    const state = createReadyState();
    state.draft.template = state.live.template = 'bp';
    const track = { id: 'a', name: 'a.wav', url: '/assets/a.wav' };
    state.live.bp.audio.tracks = [track];
    state.draft.bp.audio.tracks = [{ url: track.url, id: track.id, name: track.name }];
    state.live.visible = true; state.live.revision = 7; state.live.bpPlayback.runId = 9;
    state.draft.holding.headline = '另一个模板的草稿';
    expect(isDraftSynced(state.draft, state.live)).toBe(true);
    state.draft.bp.sideChoices.map3 = 'T';
    expect(isDraftSynced(state.draft, state.live)).toBe(false);
  });
  it.each(['24:00', '12:60', '99:99', '', '9:30'])('拒绝无效比赛时间 %s，给出准确位置', (time) => {
    const draft = createReadyState().draft; draft.todayMatchCount = 1; draft.todayMatches[0].time = time;
    expect(validateDraftForTemplate(draft).issues).toContainEqual(expect.objectContaining({ path: 'todayMatches.0.time', section: 'today-match-0' }));
  });
  it('同名临时战队也不能对阵，挂机时间标签允许自由文案', () => {
    const draft = createReadyState().draft; draft.template = 'matchup';
    draft.match.teamB.name = ` ${draft.match.teamA.name.toUpperCase()} `;
    expect(validateDraftForTemplate(draft).valid).toBe(false);
    draft.template = 'holding'; draft.holding.matches[0].timeLabel = '稍后开始';
    expect(validateDraftForTemplate(draft).valid).toBe(true);
  });
  it('素材为空或文件缺失是提醒，硬错误继续保留', () => {
    const draft = createReadyState().draft; draft.template = 'bp';
    draft.match.teamA.logo = '/assets/missing.png';
    const checked = checkReadiness(draft, 'bp', () => false);
    expect(checked.valid).toBe(true); expect(checked.warnings).toHaveLength(9);
    expect(checked.warnings[0].message).toContain('引用文件缺失');
    draft.match.time = '';
    expect(checkReadiness(draft, 'bp', () => false).valid).toBe(false);
  });
  it.each(['BO1', 'BO3', 'BO5'] as const)('%s 的完整示例可导入并保留真实队名', (mode) => {
    const state = createReadyState();
    const result = parseBpImport(createBpImportExample(mode, state.library.maps, 'Alpha', 'Bravo'), state.library.maps, []);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.mode).toBe(mode); expect(result.config.maps).toHaveLength(7);
    expect(result.teams.team1?.name).toBe('Alpha'); expect(result.teams.team2?.name).toBe('Bravo');
  });
});
