import { describe, expect, it } from 'vitest';
import { inspectBrowserExecutable } from '../server/export-runtime.mjs';

describe('PNG 导出运行环境预检', () => {
  it('浏览器文件不存在时返回可执行修复提示', () => {
    const status = inspectBrowserExecutable('Z:\\missing-cspl-chromium.exe');

    expect(status.ready).toBe(false);
    expect(status.message).toContain('npm run export:install');
  });
});
