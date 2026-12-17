import fs from 'node:fs';

const installHint = '请在项目目录运行 npm run export:install，再运行 npm run export:check。';

/**
 * @typedef {{ ready: boolean, executablePath: string, message: string, error?: unknown }} ExportRuntimeStatus
 */

/**
 * @param {string | null | undefined} [executablePath]
 * @returns {ExportRuntimeStatus}
 */
export function inspectBrowserExecutable(executablePath) {
  const ready = Boolean(executablePath && fs.existsSync(executablePath));
  return {
    ready,
    executablePath: executablePath || '',
    message: ready ? 'PNG 导出环境可用' : `PNG 导出环境缺少 Chromium，${installHint}`,
  };
}

/**
 * @returns {Promise<ExportRuntimeStatus>}
 */
export async function getExportRuntimeStatus() {
  try {
    const { chromium } = await import('playwright');
    return inspectBrowserExecutable(chromium.executablePath());
  } catch (error) {
    return {
      ready: false,
      executablePath: '',
      message: `PNG 导出环境无法加载 Playwright，${installHint}`,
      error,
    };
  }
}

/**
 * @returns {Promise<import('playwright').BrowserType>}
 */
export async function requireExportChromium() {
  const { chromium } = await import('playwright');
  const status = inspectBrowserExecutable(chromium.executablePath());
  if (!status.ready) throw new Error(status.message);
  return chromium;
}
