import { describe, expect, it } from 'vitest';
import { mergeBpSideChoices, normalizeHoldingVideoSettings, normalizeUploadFilename } from '../server/state-normalize.mjs';

describe('旧状态迁移', () => {
  it('只补齐 BO5 新增阵营字段，不覆盖旧值', () => {
    const result = mergeBpSideChoices(
      { map3: 'T', map4: 'CT', map7: 'T' },
      { map3: 'CT', map4: 'T', map5: 'CT', map6: 'T', map7: 'CT' },
    );

    expect(result).toEqual({ map3: 'T', map4: 'CT', map5: 'CT', map6: 'T', map7: 'T' });
  });

  it('旧挂机状态补齐空播放列表和默认开启的声音开关', () => {
    expect(normalizeHoldingVideoSettings({ headline: '中场休息' })).toEqual({
      videos: [],
      videoAudioEnabled: true,
    });
  });

  it('旧视频默认显示且不静音，保留已设置的可见性和静音状态', () => {
    const result = normalizeHoldingVideoSettings({
      videos: [
        { id: 'legacy', name: 'legacy.mp4', url: '/assets/videos/legacy.mp4', mimeType: 'video/mp4', sizeBytes: 1 },
        { id: 'hidden', name: 'hidden.webm', url: '/assets/videos/hidden.webm', mimeType: 'video/webm', sizeBytes: 1, visible: false, muted: true },
      ],
    });

    expect(result.videos).toEqual([
      expect.objectContaining({ id: 'legacy', visible: true, muted: false }),
      expect.objectContaining({ id: 'hidden', visible: false, muted: true }),
    ]);
  });

  it('恢复 Windows 上传链路中被按 latin1 解释的中文视频名', () => {
    expect(normalizeUploadFilename('å½æ.mp4')).toBe('国服.mp4');
    expect(normalizeUploadFilename('café.mp4')).toBe('café.mp4');
    expect(normalizeUploadFilename('final.mp4')).toBe('final.mp4');
  });
});
