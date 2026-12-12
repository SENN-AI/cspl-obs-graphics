import { describe, expect, it } from 'vitest';
import {
  IMAGE_UPLOAD_MAX_EDGE,
  IMAGE_UPLOAD_TARGET_BYTES,
  buildWebpName,
  fitWithinMaxEdge,
  formatMegabytes,
  shouldCompressImage,
} from '../src/shared/image-upload.js';

describe('图片上传预处理', () => {
  it('只压缩超过 9 MB 的受支持图片', () => {
    expect(IMAGE_UPLOAD_TARGET_BYTES).toBe(9 * 1024 * 1024);
    expect(shouldCompressImage({ type: 'image/png', size: IMAGE_UPLOAD_TARGET_BYTES + 1 })).toBe(true);
    expect(shouldCompressImage({ type: 'image/jpeg', size: IMAGE_UPLOAD_TARGET_BYTES })).toBe(false);
    expect(shouldCompressImage({ type: 'audio/mpeg', size: IMAGE_UPLOAD_TARGET_BYTES + 1 })).toBe(false);
  });

  it('保持宽高比并将最长边限制为 3840 px', () => {
    expect(IMAGE_UPLOAD_MAX_EDGE).toBe(3840);
    expect(fitWithinMaxEdge(7680, 4320)).toEqual({ width: 3840, height: 2160 });
    expect(fitWithinMaxEdge(1200, 1600)).toEqual({ width: 1200, height: 1600 });
  });

  it('为压缩文件生成 WebP 名称并格式化体积', () => {
    expect(buildWebpName('Province Final.PNG')).toBe('Province Final.webp');
    expect(formatMegabytes(10.25 * 1024 * 1024)).toBe('10.3 MB');
  });
});
