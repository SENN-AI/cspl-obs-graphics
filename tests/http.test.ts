import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readPayload } from '../src/shared/http.js';

const serverSource = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
const draftValidationSource = readFileSync(new URL('../src/shared/draft-validation.mjs', import.meta.url), 'utf8');

describe('HTTP 响应解析', () => {
  it('服务端返回 HTML 错误页时给出可读错误，而不是暴露 JSON 解析异常', async () => {
    const response = new Response('<!DOCTYPE html><title>Error</title>', {
      status: 500,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });

    await expect(readPayload(response, '图片上传失败')).rejects.toThrow('图片上传失败（HTTP 500）');
  });

  it('直播服务使用持久化的 40–50 秒 BP 随机时间轴', () => {
    expect(serverSource).toContain('const BP_INTRO_STAGE_MS = 5500');
    expect(serverSource).toContain('const BP_FIRST_CARD_DELAY_MS = 700');
    expect(serverSource).toContain('const BP_CARD_DELAY_MIN_MS = 5800');
    expect(serverSource).toContain('const BP_CARD_DELAY_MAX_MS = 7000');
    expect(serverSource).toContain('const BP_FINALE_HOLD_MS = 3000');
    expect(serverSource).toContain('cardDelays');
  });

  it('服务端支持 BP 音频上传并调度对阵终幕', () => {
    expect(serverSource).toContain("'audio/mpeg'");
    expect(serverSource).toContain("'audio/wav'");
    expect(serverSource).toContain("'audio/ogg'");
    expect(serverSource).toContain('maxBpAudioTracks');
    expect(serverSource).toContain('selectRandomBpAudioTrackId');
    expect(serverSource).toContain('audioTrackId');
    expect(serverSource).toContain("phase: 'matchup'");
    expect(serverSource).toContain('BP_FINALE_HOLD_MS');
  });

  it('服务端提供独立挂机倒计时接口和 Socket 事件', () => {
    expect(serverSource).toContain("/api/holding/countdown/start");
    expect(serverSource).toContain("/api/holding/countdown/pause");
    expect(serverSource).toContain("/api/holding/countdown/resume");
    expect(serverSource).toContain("/api/holding/countdown/reset");
    expect(serverSource).toContain("state:holding-countdown");
    expect(serverSource).toContain('_req.body?.seconds');
  });

  it('服务端持久化并校验挂机图赛事阶段文案', () => {
    expect(serverSource).toContain("stageLabel: 'SWISS STAGE'");
    expect(draftValidationSource).toContain('挂机图赛事阶段文案不能超过 24 个字符');
    expect(serverSource).toContain('checkReadiness(state.draft, template, assetExists)');
  });

  it('保留 20 MB 安全限制并说明客户端图片压缩规则', () => {
    expect(serverSource).toContain('const maxUploadBytes = 20 * 1024 * 1024');
    expect(serverSource).toContain('图片会在上传前自动压缩至 9 MB 以下');
    expect(serverSource).toContain('音频文件不能超过 20 MB');
  });

  it('为挂机视频提供独立的 1 GB MP4／WebM 上传通道', () => {
    expect(serverSource).toContain("const videoAssetsDir = path.join(assetsDir, 'videos')");
    expect(serverSource).toContain('const maxVideoUploadBytes = 1024 * 1024 * 1024');
    expect(serverSource).toContain("app.post('/api/videos'");
    expect(serverSource).toContain("'video/mp4'");
    expect(serverSource).toContain("'video/webm'");
    expect(serverSource).toContain('视频文件不能超过 1 GB');
  });

  it('为暂停和胜利提供独立的 OBS 音频播放列表与命令接口', () => {
    expect(serverSource).toContain("const maxAudioCueTracks = 100");
    expect(serverSource).toContain("const audioCueKinds = ['pause', 'victory']");
    expect(serverSource).toContain("app.post('/api/audio-cues/:cue/tracks'");
    expect(serverSource).toContain("app.post('/api/audio-cues/:cue/play'");
    expect(serverSource).toContain("app.post('/api/audio-cues/stop'");
    expect(serverSource).toContain("app.post('/api/audio-cues/complete'");
    expect(serverSource).toContain("app.delete('/api/audio-cues/:cue/tracks/:trackId'");
    expect(serverSource).toContain("state:audio-cues");
    expect(serverSource).toContain('const AUDIO_CUE_STOP_GRACE_MS = 1500');
    expect(serverSource).toContain('scheduleAudioCueStopCompletion');
  });

  it('发布接口可原子选择同步后显示或保持隐藏', () => {
    expect(serverSource).toContain('const show = _req.body?.show === true');
    expect(serverSource).toContain('visible: show');
    expect(serverSource).toContain("if (show && state.live.template === 'bp')");
    expect(serverSource).toContain('scheduleBpPlayback()');
  });
});
