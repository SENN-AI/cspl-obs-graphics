import { createReadyState } from './fixtures.js';
import { describe, expect, it } from 'vitest';
import {
  createDefaultBpPlayback,
  createDefaultHoldingCountdown,
  createDefaultState,
  getVisibleHoldingVideos,
  getHoldingRemainingSeconds,
  pauseHoldingCountdown,
  publishDraft,
  resetHoldingCountdown,
  resumeHoldingCountdown,
  startHoldingCountdown,
  toggleHoldingVideoVisibility,
  validateDraft,
} from '../src/shared/state.js';
import { buildControlPreviewData } from '../src/shared/preview.js';

describe('中场挂机模板状态', () => {
  it('提供独立的 1–4 场比赛配置和 10 分钟倒计时', () => {
    const state = createReadyState();

    expect(state.draft.holding.matchCount).toBe(4);
    expect(state.draft.holding.matches).toHaveLength(4);
    expect(state.draft.holding.matches[0].timeLabel).toBe('明日 14:00');
    expect(state.draft.holding.countdownDurationSeconds).toBe(600);
    expect(state.draft.holding.stageLabel).toBe('SWISS STAGE');
    expect(state.draft.holding.announcements.length).toBeLessThanOrEqual(5);
    expect(state.draft.holding.sponsors).toHaveLength(3);
    expect(state.draft.holding.videos).toEqual([]);
    expect(state.draft.holding.videoAudioEnabled).toBe(true);
  });

  it('限制可编辑赛事阶段文案的长度', () => {
    const state = createReadyState();
    state.draft.template = 'holding';
    state.draft.holding.stageLabel = 'A'.repeat(25);

    expect(validateDraft(state.draft).errors).toContain('挂机图赛事阶段文案不能超过 24 个字符');
  });

  it('发布挂机内容时保留独立运行中的倒计时', () => {
    const state = createReadyState();
    state.holdingCountdown = startHoldingCountdown(state.holdingCountdown, 600, 1_000);
    state.draft.holding.headline = '比赛即将继续';

    const published = publishDraft(state);

    expect(published.live.holding.headline).toBe('比赛即将继续');
    expect(published.holdingCountdown.status).toBe('running');
    expect(published.holdingCountdown.endsAt).toBe(601_000);
  });

  it('只验证启用的比赛，并限制场数、比分、公告和倒计时', () => {
    const state = createReadyState();
    state.draft.template = 'holding';
    state.draft.holding.matchCount = 1;
    state.draft.holding.matches[0].scoreA = 100;
    state.draft.holding.matches[1].teamA.name = '';
    state.draft.holding.announcements = ['1', '2', '3', '4', '5', '6'];
    state.draft.holding.countdownDurationSeconds = 6_000;

    const errors = validateDraft(state.draft).errors;

    expect(errors.some((error) => error.includes('比分必须是 0–99 的整数'))).toBe(true);
    expect(errors.some((error) => error.includes('公告最多 5 条'))).toBe(true);
    expect(errors).toContain('挂机图倒计时必须在 00:01–99:59 之间');
    expect(errors).not.toContain('挂机图对阵双方不能为空');
  });

  it('限制视频数量、来源、格式、大小和声音开关', () => {
    const state = createReadyState();
    state.draft.template = 'holding';
    state.draft.holding.videos = Array.from({ length: 21 }, (_, index) => ({
      id: `video-${index}`,
      name: `video-${index}.mp4`,
      url: `/assets/videos/video-${index}.mp4`,
      mimeType: 'video/mp4',
      sizeBytes: 1024,
    }));
    state.draft.holding.videoAudioEnabled = true;

    expect(validateDraft(state.draft).errors.some((error) => error.includes('最多 20 个'))).toBe(true);

    state.draft.holding.videos = [{ id: 'bad', name: 'bad.mov', url: '/outside/bad.mov', mimeType: 'video/mp4', sizeBytes: 0 }];
    expect(validateDraft(state.draft).errors.some((error) => error.includes('挂机图视频配置无效'))).toBe(true);
  });

  it('单条视频隐藏时静音，并且只把可见视频交给轮播', () => {
    const videos = [
      { id: 'video-a', name: 'A.mp4', url: '/assets/videos/A.mp4', mimeType: 'video/mp4' as const, sizeBytes: 1024, visible: true, muted: false },
      { id: 'video-b', name: 'B.mp4', url: '/assets/videos/B.mp4', mimeType: 'video/mp4' as const, sizeBytes: 1024, visible: false, muted: true },
    ];

    const hidden = toggleHoldingVideoVisibility(videos, 'video-a');
    const shown = toggleHoldingVideoVisibility(hidden, 'video-a');

    expect(hidden[0]).toMatchObject({ visible: false, muted: true });
    expect(getVisibleHoldingVideos(hidden)).toEqual([]);
    expect(shown[0]).toMatchObject({ visible: true, muted: false });
    expect(getVisibleHoldingVideos(shown).map((video) => video.id)).toEqual(['video-a']);
  });
});

describe('中场挂机倒计时', () => {
  it('开始后按真实结束时间递减并在归零后停在 00:00', () => {
    const initial = createDefaultHoldingCountdown();
    const running = startHoldingCountdown(initial, 10, 1_000);

    expect(running).toMatchObject({ status: 'running', configuredSeconds: 10, remainingSeconds: 10, endsAt: 11_000 });
    expect(getHoldingRemainingSeconds(running, 5_001)).toBe(6);
    expect(getHoldingRemainingSeconds(running, 11_001)).toBe(0);
  });

  it('暂停、继续和重置不会依赖上屏状态', () => {
    const running = startHoldingCountdown(createDefaultHoldingCountdown(), 30, 1_000);
    const paused = pauseHoldingCountdown(running, 11_100);
    const resumed = resumeHoldingCountdown(paused, 20_000);
    const reset = resetHoldingCountdown(resumed, 45);

    expect(paused).toMatchObject({ status: 'paused', remainingSeconds: 20, endsAt: 0 });
    expect(resumed).toMatchObject({ status: 'running', remainingSeconds: 20, endsAt: 40_000 });
    expect(reset).toMatchObject({ status: 'idle', configuredSeconds: 45, remainingSeconds: 45, endsAt: 0 });
  });

  it('控制台草稿预览组合草稿挂机内容与根级实时倒计时', () => {
    const state = createReadyState();
    state.draft.template = 'holding';
    state.draft.holding.headline = '草稿公告';
    state.holdingCountdown = startHoldingCountdown(state.holdingCountdown, 300, 1_000);

    const preview = buildControlPreviewData(state, state.draft, 'draft', createDefaultBpPlayback());

    expect(preview.holding.headline).toBe('草稿公告');
    expect(preview.holdingCountdown).toEqual(state.holdingCountdown);
  });

  it('非挂机草稿预览保留静态设定倒计时', () => {
    const state = createReadyState();
    state.draft.template = 'today';
    state.holdingCountdown = startHoldingCountdown(state.holdingCountdown, 300, 1_000);

    const preview = buildControlPreviewData(state, state.draft, 'draft', createDefaultBpPlayback());

    expect(preview.holdingCountdown).toMatchObject({ status: 'idle', remainingSeconds: 600, endsAt: 0 });
  });
});
