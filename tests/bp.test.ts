import { createReadyState } from './fixtures.js';
import { describe, expect, it } from 'vitest';
import {
  BP_CARD_DELAY_MAX_MS,
  BP_CARD_DELAY_MIN_MS,
  BP_FIRST_CARD_DELAY_MS,
  BP_FINALE_HOLD_MS,
  BP_INTRO_STAGE_MS,
  advanceBpPlayback,
  beginBpPlayback,
  createBpCardDelays,
  createBpModePatch,
  createDefaultBpPlayback,
  createDefaultState,
  deriveBpCards,
  enterBpCardsStage,
  enterBpMatchupStage,
  getBpRevealSchedule,
  getBpAudioResumeTime,
  publishDraft,
  replaceOrSwapBpMap,
  selectRandomBpAudioTrack,
  stopBpPlayback,
  validateDraft,
} from '../src/shared/state.js';

describe('地图 BP 规则', () => {
  it('为 BO3 生成 7 张固定规则卡', () => {
    const state = createReadyState();
    state.draft.bp.mode = 'BO3';
    state.draft.bp.sideChoices = { map3: 'CT', map4: 'T', map5: 'CT', map6: 'T', map7: 'CT' };

    const cards = deriveBpCards(state.draft.bp);

    expect(cards).toHaveLength(7);
    expect(cards.map((card) => card.kind)).toEqual(['ban', 'ban', 'pick', 'pick', 'ban', 'ban', 'left']);
    expect(cards[0]).toMatchObject({ actor: 'teamA' });
    expect(cards[1]).toMatchObject({ actor: 'teamB' });
    expect(cards[2]).toMatchObject({ actor: 'teamA', sideChooser: 'teamB', side: 'CT' });
    expect(cards[3]).toMatchObject({ actor: 'teamB', sideChooser: 'teamA', side: 'T' });
    expect(cards[6]).toMatchObject({ sideChooser: 'teamA', side: 'CT' });
  });

  it('为 BO5 生成两次禁用和五次交替选图', () => {
    const state = createReadyState();
    state.draft.bp.mode = 'BO5';
    state.draft.bp.sideChoices = { map3: 'CT', map4: 'T', map5: 'T', map6: 'CT', map7: 'T' };

    const cards = deriveBpCards(state.draft.bp);

    expect(cards.map((card) => card.kind)).toEqual(['ban', 'ban', 'pick', 'pick', 'pick', 'pick', 'pick']);
    expect(cards.map((card) => card.actor)).toEqual(['teamA', 'teamB', 'teamA', 'teamB', 'teamA', 'teamB', 'teamA']);
    expect(cards.slice(2).map((card) => card.sideChooser)).toEqual(['teamB', 'teamA', 'teamB', 'teamA', 'teamB']);
    expect(cards.slice(2).map((card) => card.side)).toEqual(['CT', 'T', 'T', 'CT', 'T']);
  });

  it('切换 BO5 时保留地图顺序和已有阵营，并同步比赛赛制', () => {
    const draft = createReadyState().draft;
    draft.bp.sideChoices = { map3: 'T', map4: 'CT', map5: 'T', map6: 'CT', map7: 'T' };
    const originalMaps = structuredClone(draft.bp.maps);
    const originalSides = structuredClone(draft.bp.sideChoices);

    const patch = createBpModePatch(draft, 'BO5');

    expect(patch.bp.mode).toBe('BO5');
    expect(patch.match.bestOf).toBe('BO5');
    expect(patch.bp.maps).toEqual(originalMaps);
    expect(patch.bp.sideChoices).toEqual(originalSides);
  });

  it('为 BO1 生成六次禁用和一张最终剩余地图', () => {
    const state = createReadyState();
    state.draft.bp.mode = 'BO1';
    state.draft.bp.sideChoices.map7 = 'T';

    const cards = deriveBpCards(state.draft.bp);

    expect(cards.map((card) => card.kind)).toEqual(['ban', 'ban', 'ban', 'ban', 'ban', 'ban', 'left']);
    expect(cards.map((card) => card.actor)).toEqual(['teamA', 'teamB', 'teamA', 'teamB', 'teamA', 'teamB', undefined]);
    expect(cards[6]).toMatchObject({ sideChooser: 'teamA', side: 'T' });
  });

  it('要求 BP 始终保留 7 个地图槽', () => {
    const state = createReadyState();
    state.draft.template = 'bp';
    state.draft.bp.maps.pop();

    expect(validateDraft(state.draft).errors).toContain('地图 BP 必须保留 7 个地图位置');
  });

  it('拒绝 7 个 BP 位置重复选择同一张地图', () => {
    const state = createReadyState();
    state.draft.template = 'bp';
    state.draft.bp.maps[1] = { ...state.draft.bp.maps[0] };

    expect(validateDraft(state.draft).errors.some((error) => error.includes('地图不能为空或重复'))).toBe(true);
  });

  it('选择已使用的地图时互换两个位置并保持 7 张地图唯一', () => {
    const state = createReadyState();
    const originalMaps = state.draft.bp.maps;
    const swappedMaps = replaceOrSwapBpMap(originalMaps, 2, { ...originalMaps[0] });

    expect(swappedMaps[2]).toEqual(originalMaps[0]);
    expect(swappedMaps[0]).toEqual(originalMaps[2]);
    expect(new Set(swappedMaps.map((map) => map.libraryId || map.id)).size).toBe(7);
    expect(originalMaps.map((map) => map.name)).toEqual(['Province', 'Rust', 'Hanami', 'Sandstone', 'Breeze', 'Dune', 'Prison']);
  });

  it('发布 BP 草稿时保持下屏并重置播放进度', () => {
    const state = createReadyState();
    state.draft.template = 'bp';
    state.live.bpPlayback = { phase: 'cards', revealedCount: 6, playing: true, runId: 8, cardDelays: [], startedAt: 0 };

    const published = publishDraft(state);

    expect(published.live.visible).toBe(false);
    expect(published.live.bpPlayback).toEqual({ phase: 'hidden', revealedCount: 0, playing: false, runId: 8, cardDelays: [], startedAt: 0 });
  });

  it('默认提供空的非循环 BP 音频配置', () => {
    const state = createReadyState();

    expect(state.draft.bp.audio).toEqual({ tracks: [] });
  });

  it('从 BP 音频库中随机选择一首作为本轮播放来源', () => {
    const tracks = [
      { id: 'a', name: 'A.mp3', url: '/assets/a.mp3' },
      { id: 'b', name: 'B.mp3', url: '/assets/b.mp3' },
      { id: 'c', name: 'C.mp3', url: '/assets/c.mp3' },
    ];

    expect(selectRandomBpAudioTrack(tracks, () => 0)?.id).toBe('a');
    expect(selectRandomBpAudioTrack(tracks, () => 0.5)?.id).toBe('b');
    expect(selectRandomBpAudioTrack(tracks, () => 0.99)?.id).toBe('c');
  });
});

describe('地图 BP 播放状态', () => {
  it('使用 5500 ms 开场和 700 ms 的首卡缓冲', () => {
    expect(BP_INTRO_STAGE_MS).toBe(5500);
    expect(BP_FIRST_CARD_DELAY_MS).toBe(700);
    expect(BP_CARD_DELAY_MIN_MS).toBe(5800);
    expect(BP_CARD_DELAY_MAX_MS).toBe(7000);
    expect(BP_FINALE_HOLD_MS).toBe(3000);
  });

  it('生成稳定的 6 个随机间隔，并使播放在 40–50 秒内完成', () => {
    const delays = createBpCardDelays(() => 0.5);

    expect(delays).toEqual(Array(6).fill(6400));
    expect(getBpRevealSchedule(delays)).toEqual([6200, 12600, 19000, 25400, 31800, 38200, 44600]);

    const earliest = getBpRevealSchedule(Array(6).fill(BP_CARD_DELAY_MIN_MS)).at(-1)! + 600;
    const latest = getBpRevealSchedule(Array(6).fill(BP_CARD_DELAY_MAX_MS)).at(-1)! + 600;
    expect(earliest).toBeGreaterThanOrEqual(40000);
    expect(latest).toBeLessThanOrEqual(50000);
  });

  it('开始新一轮播放时保存随机时间轴、清空卡片并增加批次号', () => {
    const playback = beginBpPlayback(
      { phase: 'matchup', revealedCount: 7, playing: false, runId: 3, cardDelays: [], startedAt: 0 },
      Array(6).fill(6000),
      123456,
    );
    expect(playback).toEqual({ phase: 'intro', revealedCount: 0, playing: true, runId: 4, cardDelays: Array(6).fill(6000), startedAt: 123456 });
    expect(enterBpCardsStage(playback)).toEqual({ ...playback, phase: 'cards' });
  });

  it('第 7 张卡后保持完整 BP，再进入定格对阵终幕', () => {
    let playback = beginBpPlayback(createDefaultBpPlayback(), Array(6).fill(6000));
    playback = enterBpCardsStage(playback);
    for (let index = 0; index < 7; index += 1) playback = advanceBpPlayback(playback);

    expect(playback).toEqual({
      phase: 'complete',
      revealedCount: 7,
      playing: true,
      runId: 1,
      animateIndex: 6,
      cardDelays: Array(6).fill(6000),
      startedAt: expect.any(Number),
    });
    expect(advanceBpPlayback(playback)).toEqual(playback);
    expect(enterBpMatchupStage(playback)).toEqual({
      phase: 'matchup',
      revealedCount: 7,
      playing: false,
      runId: 1,
      cardDelays: Array(6).fill(6000),
      startedAt: playback.startedAt,
    });
  });

  it('下屏时停止尚未结束的播放并清除瞬时动画标记', () => {
    const stopped = stopBpPlayback({
      phase: 'cards',
      revealedCount: 3,
      playing: true,
      runId: 2,
      animateIndex: 2,
      cardDelays: Array(6).fill(6000),
      startedAt: 123456,
    });
    expect(stopped).toEqual({ phase: 'cards', revealedCount: 3, playing: false, runId: 2, cardDelays: Array(6).fill(6000), startedAt: 123456 });
  });

  it('重连时按开始时间恢复一次性音频，播完后不循环', () => {
    expect(getBpAudioResumeTime(1000, 30, 11000)).toBe(10);
    expect(getBpAudioResumeTime(1000, 30, 31000)).toBeNull();
    expect(getBpAudioResumeTime(0, 30, 11000)).toBeNull();
  });
});
