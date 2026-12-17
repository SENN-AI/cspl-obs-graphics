import { createBpImportExample } from '../src/shared/bp-import.ts'
import { eventMaps } from '../src/season/model.ts'
import { isolation } from './verify-isolation.mjs'
import { windows, shortcuts, tray } from './verify-windows.mjs'
import { interlocks, damagedSecret, cueDuringSave } from './verify-interlocks.mjs'
import { runAcceptance } from './desktop-lifecycle.mjs'
import { fixture, freePort, seed, launch, until } from './desktop-harness.mjs'
import { setTimeout as sleep } from 'node:timers/promises'
import { readFile, writeFile, appendFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import electron from 'electron'

let soak = false
let exe = ''
let root = ''
let obsPort = 0
let port = 0
const evidenceRoots = []

/**
 * 两级性能阈值：
 * - warn：docs/v1-execution.md 的发布目标，超过仅打印醒目 WARN，不因本机调试波动误红 CI。
 * - fail：明显异常/卡死级劣化硬上限，超过直接抛错拦截。
 */
export const PERF_THRESHOLDS = Object.freeze({
  startupMs: Object.freeze({
    label: '启动至可操作（冷启动）',
    unit: 'ms',
    warn: 3000,
    fail: 15000,
    source: 'docs/v1-execution.md：启动至可操作 3 秒',
  }),
  feedbackMs: Object.freeze({
    label: '操作反馈',
    unit: 'ms',
    warn: 100,
    fail: 3000,
    source: 'docs/v1-execution.md：操作反馈 100 ms',
  }),
  receiptMs: Object.freeze({
    label: '输出确认（动作回执延迟）',
    unit: 'ms',
    warn: 200,
    fail: 3000,
    source: 'docs/v1-execution.md：输出确认 200 ms',
  }),
  residentMB: Object.freeze({
    label: '常驻内存（进程组）',
    unit: 'MB',
    warn: 250,
    fail: 1024,
    source: 'docs/v1-execution.md：进程组常驻 250 MB',
  }),
  trayMB: Object.freeze({
    label: '托盘常驻内存',
    unit: 'MB',
    warn: 150,
    fail: 1024,
    source: 'docs/v1-execution.md：托盘 150 MB',
  }),
  idleCpu: Object.freeze({
    label: '空闲 CPU',
    unit: '%',
    warn: 1,
    fail: 80,
    source: 'docs/v1-execution.md：空闲 CPU 1%',
  }),
})

function isPerfSampleValue(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function validPerfNumbers(value) {
  const list = Array.isArray(value) ? value : [value]
  return list.filter(isPerfSampleValue)
}

function formatPerfNumber(value) {
  if (!Number.isFinite(value)) return '-'
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100)
}

function thresholdNumber(...values) {
  for (const value of values) if (isPerfSampleValue(value)) return value
  return undefined
}

function formatPerfMetricLine(metric) {
  const target = formatPerfNumber(metric.target)
  const hardLimit = formatPerfNumber(metric.hardLimit)
  if (metric.status === 'skipped') {
    return (
      '[SKIP] ' +
      metric.label +
      '：未采集到有效样本｜目标 ≤ ' +
      target +
      ' ' +
      metric.unit +
      '｜硬上限 ≤ ' +
      hardLimit +
      ' ' +
      metric.unit
    )
  }
  return (
    '[' +
    metric.status.toUpperCase() +
    '] ' +
    metric.label +
    '：实测最大 ' +
    formatPerfNumber(metric.measured) +
    ' ' +
    metric.unit +
    '（' +
    metric.samples +
    ' 个样本，平均 ' +
    formatPerfNumber(metric.average) +
    ' ' +
    metric.unit +
    '）｜目标 ≤ ' +
    target +
    ' ' +
    metric.unit +
    '｜硬上限 ≤ ' +
    hardLimit +
    ' ' +
    metric.unit
  )
}

function buildPerfReport(samples, thresholds) {
  const source = samples && typeof samples === 'object' && !Array.isArray(samples) ? samples : {}
  const overrides = thresholds && typeof thresholds === 'object' && !Array.isArray(thresholds) ? thresholds : {}
  const keys = [...new Set([...Object.keys(PERF_THRESHOLDS), ...Object.keys(overrides)])]
  const metrics = keys.map((key) => {
    const base = PERF_THRESHOLDS[key] ?? {}
    const override = overrides[key] && typeof overrides[key] === 'object' ? overrides[key] : {}
    const label = typeof override.label === 'string' ? override.label : base.label ?? key
    const unit = typeof override.unit === 'string' ? override.unit : base.unit ?? ''
    const target = thresholdNumber(override.warn, override.target, base.warn, base.target)
    const hardLimit = thresholdNumber(override.fail, override.hardLimit, override.max, base.fail, base.hardLimit)
    const metricSource = typeof override.source === 'string' ? override.source : base.source ?? '自定义阈值'
    const values = validPerfNumbers(source[key])
    if (!values.length) {
      return {
        key,
        label,
        unit,
        status: 'skipped',
        measured: null,
        average: null,
        min: null,
        samples: 0,
        target: target ?? null,
        hardLimit: hardLimit ?? null,
        source: metricSource,
      }
    }
    const measured = Math.max(...values)
    const average = Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 100) / 100
    const min = Math.min(...values)
    const status =
      typeof hardLimit === 'number' && measured > hardLimit
        ? 'fail'
        : typeof target === 'number' && measured > target
          ? 'warn'
          : 'pass'
    return {
      key,
      label,
      unit,
      status,
      measured,
      average,
      min,
      samples: values.length,
      target: target ?? null,
      hardLimit: hardLimit ?? null,
      source: metricSource,
    }
  })
  const warnings = metrics.filter((metric) => metric.status === 'warn')
  const failures = metrics.filter((metric) => metric.status === 'fail')
  const skipped = metrics.filter((metric) => metric.status === 'skipped')
  const evaluated = metrics.filter((metric) => metric.status !== 'skipped')
  const status = failures.length ? 'fail' : warnings.length ? 'warn' : 'pass'
  const conclusion = failures.length
    ? '结论：FAIL（' +
      failures.length +
      ' 项超过硬上限，' +
      warnings.length +
      ' 项超过发布目标，' +
      skipped.length +
      ' 项未采集）'
    : warnings.length
      ? '结论：WARN（' +
        warnings.length +
        ' 项超过发布目标但未超过硬上限，仅告警不拦截）'
      : evaluated.length
        ? '结论：PASS（' + evaluated.length + ' 项全部达标，' + skipped.length + ' 项未采集）'
        : '结论：PASS（无可用性能样本，跳过基线评估；' + skipped.length + ' 项未采集）'
  const summary = [
    '性能基线评估（目标来源：docs/v1-execution.md 发布目标；每项取最大实测样本）',
    ...metrics.map(formatPerfMetricLine),
    conclusion,
  ].join('\n')
  return { status, metrics, warnings, failures, skipped, summary }
}

/**
 * 评估性能样本并生成中文结构化基线摘要。
 * 样本可按指标传入单值或数组；空值/缺失字段标记为 skipped，不计入失败。
 * 任一指标超过硬上限时，抛出带 report 的可读错误；否则返回 { status: 'pass' | 'warn', ... }。
 */
export function evaluatePerfMetrics(samples = {}, thresholds = PERF_THRESHOLDS) {
  const report = buildPerfReport(samples, thresholds)
  if (report.status === 'fail') {
    const error = new Error('性能基线严重劣化，超过硬上限（已拦截）：\n' + report.summary)
    error.name = 'PerfBaselineError'
    error.status = 'fail'
    error.report = report
    throw error
  }
  return report
}

function pushPerfSample(samples, key, value) {
  if (isPerfSampleValue(value)) samples[key].push(value)
}

/**
 * 从现有 E2E evidence.jsonl 行中提取性能样本：
 * startup→启动耗时，interaction→操作反馈，output.delay→回执延迟，
 * desktop/soak→常驻内存，tray→托盘内存与空闲 CPU。
 */
export function extractPerfSamples(rows) {
  const samples = { startupMs: [], feedbackMs: [], receiptMs: [], residentMB: [], trayMB: [], idleCpu: [] }
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object') continue
    const data = row.data && typeof row.data === 'object' ? row.data : {}
    if (row.type === 'startup') pushPerfSample(samples, 'startupMs', data.ms)
    else if (row.type === 'interaction') pushPerfSample(samples, 'feedbackMs', data.ms)
    else if (row.type === 'output') pushPerfSample(samples, 'receiptMs', data.delay)
    else if (row.type === 'desktop' || row.type === 'soak') pushPerfSample(samples, 'residentMB', data.residentMB)
    else if (row.type === 'tray') {
      pushPerfSample(samples, 'trayMB', data.residentMB)
      pushPerfSample(samples, 'idleCpu', data.cpu)
    }
  }
  return samples
}

async function readEvidenceRows(folders) {
  const rows = []
  for (const folder of folders) {
    let content
    try {
      content = await readFile(path.join(folder, 'evidence.jsonl'), 'utf8')
    } catch (error) {
      if (error && error.code === 'ENOENT') continue
      throw error
    }
    for (const line of content.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        const row = JSON.parse(trimmed)
        if (row && typeof row === 'object') rows.push(row)
      } catch {
        // 忽略损坏的单行日志，避免一条坏记录阻断基线汇总。
      }
    }
  }
  return rows
}

function perfEvidenceRow(report) {
  return {
    at: new Date(),
    type: 'perf-baseline',
    data: { status: report.status, metrics: report.metrics, summary: report.summary },
  }
}

async function reportPerfBaseline(folders) {
  const samples = extractPerfSamples(await readEvidenceRows(folders))
  let report
  try {
    report = evaluatePerfMetrics(samples, PERF_THRESHOLDS)
  } catch (error) {
    if (error && error.report) {
      console.error(error.report.summary)
      await appendFile(path.join(root, 'evidence.jsonl'), JSON.stringify(perfEvidenceRow(error.report)) + '\n').catch(
        () => {},
      )
    }
    throw error
  }
  if (report.warnings.length) {
    const detail = report.warnings
      .map(
        (metric) =>
          metric.label +
          ' 实测最大 ' +
          formatPerfNumber(metric.measured) +
          ' ' +
          metric.unit +
          ' > 目标 ' +
          formatPerfNumber(metric.target) +
          ' ' +
          metric.unit,
      )
      .join('；')
    console.warn('[WARN] 性能基线超过发布目标（软告警，不拦截 CI）：' + detail)
  }
  console.log(report.summary)
  await appendFile(path.join(root, 'evidence.jsonl'), JSON.stringify(perfEvidenceRow(report)) + '\n')
  return report
}

const png = async (file, root) => {
  const data = await readFile(path.join(root, 'exports', file))
  assert.deepEqual([data.readUInt32BE(16), data.readUInt32BE(20)], [1920, 1080])
  assert(data.length > 15000)
}
async function snapshot(app, page, name) {
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  const url = page.url()
  const bytes = await app.evaluate(async ({ BrowserWindow }, url) => {
    const w = BrowserWindow.getAllWindows().find((win) => win.webContents.getURL() === url)
    const image = await w.webContents.capturePage(undefined, { stayHidden: true })
    return image.toPNG().toString('base64')
  }, url)
  const data = Buffer.from(bytes, 'base64')
  assert(data.length > 2500, name + ' 截图为空')
  await writeFile(path.join(root, name + '.png'), data)
}
async function assertWindowsMuted(app, stage) {
  const windows = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((win) => ({
      title: win.getTitle(),
      url: win.webContents.getURL(),
      muted: win.webContents.isAudioMuted(),
    })),
  )
  assert(windows.length > 0, stage + '：未找到 Electron BrowserWindow，无法确认静音状态')
  const unmuted = windows.filter((win) => win.muted !== true)
  if (unmuted.length) {
    const list = unmuted
      .map((win) => (win.title || '未命名窗口') + ' (' + (win.url || '未加载页面') + ')')
      .join('；')
    throw Error(
      stage +
        '：以下 Electron BrowserWindow 未静音：' +
        list +
        '。所有桌面窗口必须保持 webContents.setAudioMuted(true)，确保控制台预览静音、音频仅从 OBS 输出。',
    )
  }
  return windows
}
async function selectAppearance(w, id) {
  await w.getByRole('button', { name: '设置', exact: true }).click()
  const group = w.getByRole('group', { name: '界面外观' })
  const option = group.locator(`[data-option="${id}"]`)
  assert.deepEqual(await group.getByRole('button').allTextContents(), ['暗黑（默认）', '浅白'])
  await option.click()
  await w.locator(`.director[data-appearance="${id}"]`).waitFor()
  assert.equal(await group.locator('[aria-pressed=true]').count(), 1)
  assert.equal(await option.getAttribute('aria-pressed'), 'true')
}
async function layouts({ w, app, log }, appearance) {
  for (const [x, y, scale] of [
    [1366, 768, 1],
    [1366, 768, 1.5],
    [1920, 1080, 1.25],
    [2560, 1440, 1.5],
  ]) {
    const width = Math.floor(x / scale) - 16,
      height = Math.floor(y / scale) - 70
    await app.evaluate(
      ({ BrowserWindow }, [width, height]) =>
        BrowserWindow.getAllWindows()
          .find((win) => win.webContents.getURL().endsWith('/studio'))
          .setContentSize(width, height),
      [width, height],
    )
    await w.waitForFunction((width) => Math.abs(innerWidth - width) <= 2, width)
    await w.waitForFunction(() => {
      const frame = document.querySelector('.preview-frame')?.getBoundingClientRect()
      const media = document.querySelector('.preview-canvas')?.getBoundingClientRect()
      return frame && media && ['left', 'top', 'right', 'bottom'].every((k) => Math.abs(frame[k] - media[k]) < 2)
    })
    await w.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const name = appearance + '-' + x + '-' + scale
    const report = await w.evaluate(() => {
      const canvas = document.querySelector('.canvas')
      const rect = (s) => document.querySelector(s).getBoundingClientRect()
      return {
        width: innerWidth,
        height: innerHeight,
        overflow: canvas.scrollWidth - canvas.clientWidth,
        guide: [...document.querySelectorAll('.onboarding-step')].filter((step) =>
          step.scrollWidth <= step.clientWidth && step.getBoundingClientRect().right <= rect('.canvas').right,
        ).length,
        toolbar: rect('.utilities').right <= innerWidth && rect('.top nav').right <= rect('.utilities').left,
        split: rect('.op-pane').right <= rect('.screen').left && rect('.screen').width > 0,
        exports: rect('.exports').bottom <= rect('.transport').top,
        panic: rect('.panic').bottom <= innerHeight,
        common: rect('.cue-buttons').bottom <= rect('.transport').top,
        cueHint: rect('.op-pane .cue-hint').bottom <= rect('.op-pane').bottom,
        shortcuts: innerHeight < 680 || rect('.pinned').bottom <= rect('.op-pane').bottom,
        publish: rect('.publish .primary').bottom <= rect('.transport').top,
      }
    })
    await log('layout', { name, ...report })
    assert(
      report.toolbar && report.split && report.exports && report.overflow === 0 && report.guide === 3 &&
        report.panic && report.common && report.cueHint && report.shortcuts && report.publish,
      JSON.stringify(report),
    )
    await snapshot(app, w, name)
  }
}
async function editDuringBroadcast(a) {
  const { w, app, call, monitor, log } = a
  const before = await monitor()
  const event = async () => (await call('studio')).studio.book.events[0]
  const current = (await event()).currentId
  const { studio } = await call('studio')
  const bpText = createBpImportExample('BO1', eventMaps(await event(), studio.library), '暮光', '北极')
  const button = (p, name) => p.getByRole('button', { name, exact: true })
  const first = (p) => p.getByRole('tab', { name: /星火/ })
  const second = (p) => p.getByRole('tab', { name: /暮光/ })
  const note = (p) => p.getByLabel('内部备注', { exact: true })
  assert.equal(await w.locator('.cspl-media-strip').count(), 6)
  await button(w, 'PGM 对比').click()
  assert.equal(await w.locator('.screens .screen:visible').count(), 2)
  await button(w, '单屏').click()
  assert.equal(await w.locator('.screens .screen:visible').count(), 1)
  assert.equal(await w.locator('details:not([open])').count(), 0)
  for (const option of ['公告', '中场', 'BP', '对阵']) {
    const scene = w.getByRole('group', { name: '准备画面' }).getByRole('button', { name: '预览' + option, exact: true })
    await scene.click()
    assert.equal(await scene.getAttribute('aria-pressed'), 'true')
    assert.deepEqual((await monitor()).live, before.live)
  }
  await button(w, '赛程').click()
  assert.equal(await w.getByRole('tab').count(), 2)
  assert.equal(await w.locator('.ss-maps li:visible').count(), 7)
  assert(await note(w).isVisible())
  await snapshot(app, w, 'season')
  await button(w, '独立窗口').click()
  const editor = await until(() => app.windows().find((p) => p.url().includes('editor=1')), '独立编辑')
  editor.setDefaultTimeout(6000)
  await assertWindowsMuted(app, '打开独立编辑窗后')
  await second(editor).click()
  assert.equal(await first(w).getAttribute('aria-selected'), 'true')
  const bp = editor.getByLabel('本场 BP 文本')
  await bp.fill('尚未导入')
  await editor.getByText('BP 未导', { exact: true }).waitFor()
  await button(editor, '直播台').click()
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().includes('editor=1')).close(),
  )
  await sleep(2200)
  assert(!editor.isClosed())
  await w.evaluate(() => window.director.command('quit'))
  await w.getByRole('alertdialog').getByText('放弃未导入的 BP 并退出？').waitFor()
  await button(w, '取消').click()
  await button(w, '独立窗口').click()
  await button(editor, '赛程').click()
  assert.equal(await bp.inputValue(), '尚未导入')
  await note(editor).fill('第二场备注')
  await bp.fill('输入错误')
  await selectAppearance(w, 'dark')
  await editor.locator('.director[data-appearance=dark]').waitFor()
  assert.equal(await bp.inputValue(), '输入错误')
  await selectAppearance(w, 'light')
  await editor.locator('.director[data-appearance=light]').waitFor()
  await button(w, '赛程').click()
  assert(await button(editor, '确认导入').isDisabled())
  assert.equal((await event()).matches[1].bp, undefined)
  await bp.fill(bpText)
  await button(editor, '关标签 暮光 vs 北极').click()
  assert.equal(await first(editor).getAttribute('aria-selected'), 'true')
  await editor.locator('.ss-list button').filter({ hasText: '暮光' }).click()
  assert.equal(await note(editor).inputValue(), '第二场备注')
  assert.equal(await bp.inputValue(), bpText)
  await button(editor, '确认导入').click()
  await until(async () => (await event()).matches[1].bp?.mode === 'BO1', '确认后写入第二场 BP')
  await editor.getByRole('list', { name: '七图顺序' }).waitFor()
  assert.equal(await second(editor).getAttribute('aria-selected'), 'true')
  assert.equal(await editor.locator('.ss-maps li:visible').count(), 7)
  await second(editor).press('ArrowLeft')
  assert.equal(await first(editor).getAttribute('aria-selected'), 'true')
  assert.equal(await note(editor).inputValue(), '')
  await until(async () => (await event()).matches[1].note === '第二场备注', '隔窗保存')
  await second(w).click()
  await until(async () => (await note(w).inputValue()) === '第二场备注', '隔窗读回')
  await button(w, '直播台').click()
  await button(w, '赛程').click()
  assert.equal(await second(w).getAttribute('aria-selected'), 'true')
  assert.equal((await event()).matches.length, 2)
  assert.equal((await event()).currentId, current)
  assert.deepEqual((await monitor()).live, before.live)
  await button(w, '直播台').click()
  await log('editing', { inlineBP: true, previewOnly: true, detached: true, reopen: true, keyboard: true, liveUnchanged: true })
}
async function switchTools({ w, monitor }) {
  const frame = w.locator('.preview-frame')
  const bounds = await frame.boundingBox()
  const beforeTools = (await monitor()).live
  for (const [name, content] of [['计时', '开始计时'], ['混音', '混音'], ['现场', '快捷切画']]) {
    await w.getByRole('button', { name, exact: true }).click()
    const tool = w.locator('.desk-content:visible')
    await tool.getByText(content, { exact: true }).waitFor()
    const indicators = tool.locator('.pin-status, .cue-buttons svg, .clock-readout strong span')
    const replayed = await indicators.evaluateAll((items) =>
      items.flatMap((item) => item.getAnimations().filter((a) => a instanceof CSSAnimation).map((a) => a.animationName)),
    )
    assert.deepEqual(replayed, [], '仅切换工具时不重播未改变的状态')
    assert.deepEqual(await frame.boundingBox(), bounds)
    assert.deepEqual((await monitor()).live, beforeTools)
  }
}

async function pasteSchedule(a) {
  const { w, monitor, call, raw, ack, openOutput, log } = a
  await assertWindowsMuted(a.app, '主窗口加载后')
  assert.equal(await w.evaluate(() => window.director.initialAppearance), 'dark')
  assert.equal(await w.locator('.director').getAttribute('data-appearance'), 'dark')
  await assert.rejects(w.evaluate(() => window.director.command('appearance', 'unknown')), /未知的界面外观/)
  const button = (name) => w.getByRole('button', { name, exact: true })
  const onboarding = w.locator('.onboarding-bar')
  await onboarding.waitFor()
  assert.equal(await onboarding.locator('.onboarding-step').count(), 3)
  assert.equal(await onboarding.getByText('0 / 3', { exact: true }).isVisible(), true)
  assert.equal(
    await onboarding.locator('.onboarding-step[data-state=current]').getAttribute('data-step'),
    '1',
  )
  const onboardingFits = await onboarding.evaluate((el) => {
    const bar = el.getBoundingClientRect()
    const canvas = document.querySelector('.canvas').getBoundingClientRect()
    return (
      bar.left >= canvas.left - 1 &&
      bar.right <= canvas.right + 1 &&
      el.scrollWidth <= el.clientWidth + 2 &&
      document.documentElement.scrollWidth <= innerWidth + 2
    )
  })
  assert(onboardingFits, '空态 3 步开播引导横向溢出')
  await snapshot(a.app, w, 'start')
  await button('导赛程').click()
  const schedule = w.getByRole('dialog', { name: '导赛程' })
  const lines = Array.from({ length: 17 }, (_, i) => '18:30 主队' + i + ' vs 客队' + i + ' BO3')
  await schedule.locator('textarea').fill([...lines, lines[16]].join('\n'))
  await schedule.getByText('查看待确认').click()
  assert.equal(await schedule.locator('.ss-diffs li').count(), 2)
  assert(await schedule.getByRole('button', { name: '合并 16 场' }).isDisabled())
  await schedule.locator('select').first().selectOption('new')
  await schedule.locator('select').last().selectOption('skip')
  assert(await schedule.getByRole('button', { name: '合并 17 场' }).isEnabled())
  await schedule.getByRole('button', { name: '上一页' }).click()
  assert.equal(await schedule.locator('.ss-diffs li').count(), 8)
  const closing = await schedule.evaluateHandle((dialog) => {
    const panel = dialog.querySelector('.dialog')
    const initial = panel.getBoundingClientRect().width
    const result = {}
    const observe = new MutationObserver(() => {
      if (dialog.open) return
      observe.disconnect()
      result.inert = dialog.inert
      result.delta = Math.abs(initial - panel.getBoundingClientRect().width)
    })
    observe.observe(dialog, { attributes: true, attributeFilter: ['open'] })
    return result
  })
  await w.keyboard.press('Escape')
  const abandon = w.getByRole('alertdialog')
  await abandon.getByRole('button', { name: '取消' }).click()
  assert.equal(await schedule.locator('textarea').inputValue(), [...lines, lines[16]].join('\n'))
  assert(await schedule.getByRole('button', { name: '合并 17 场' }).isEnabled())
  await schedule.getByRole('button', { name: '返回' }).click()
  await abandon.getByRole('button', { name: '放弃输入' }).click()
  await schedule.waitFor({ state: 'hidden' })
  const exit = await closing.jsonValue()
  await closing.dispose()
  assert(exit.inert && exit.delta < 1, '关闭时应立即归还焦点并保持弹窗宽度')
  assert(await button('导赛程').evaluate((el) => document.activeElement === el))
  assert.equal((await call('studio')).studio.book.events[0].matches.length, 0)
  await log('schedule-review', { crossPage: true, cancelled: true })
  await button('素材').click()
  await button('+ 战队').click()
  const name = w.locator('.editor input').first()
  await name.fill('未保存的战队')
  await button('直播台').click()
  await w.getByRole('alertdialog').getByRole('button', { name: '取消' }).click()
  assert.equal(await name.inputValue(), '未保存的战队')
  await w.locator('dialog.shade').waitFor({ state: 'detached' })
  await snapshot(a.app, w, 'team')
  await button('地图').click()
  await w.getByRole('alertdialog').getByRole('button', { name: '放弃修改' }).click()
  assert.equal((await call('studio')).studio.library.teams.length, 0)
  await button('音视频').click()
  await w.locator('.cspl-media-tabs').getByRole('button', { name: /^中场音乐/ }).click()
  const source = w.getByRole('group', { name: '中场声源' })
  assert.deepEqual(await source.getByRole('button').allTextContents(), ['中场音乐', '视频原声', '静音'])
  assert.equal(await source.locator('[aria-pressed=true]').count(), 1)
  await w.locator('.media-advanced > summary').click()
  await w.locator('.media-advanced[open]').waitFor()
  await snapshot(a.app, w, 'media')
  await button('直播台').click()
  const decision = w.getByRole('alertdialog')
  const importSchedule = async () => {
    await button('导赛程').click()
    const dialog = w.getByRole('dialog', { name: '导赛程' })
    await dialog.locator('textarea').fill('2026年12月12日 小组赛\n18:30 星火 vs 北辰 BO3\n20:00 暮光 vs 北极 BO1')
    await button('合并 2 场').click()
    {
      await w.getByLabel('准备场次').waitFor({ state: 'visible' })
      const s = await call('studio')
      assert.equal(s.studio.book.events[0].currentId, '')
      assert.equal(s.studio.book.events[0].matches.length, 2)
      assert.equal(await button('预览赛程').getAttribute('aria-pressed'), 'true')
    }
  }
  await importSchedule()
  await until(() => button('现场').evaluate((el) => el === document.activeElement), '合并后焦点回到现场')
  assert(await button('播暂停曲').isDisabled())
  assert(await button('播胜局曲').isDisabled())
  await w.locator('.choose').getByText('BP').click()
  await w.locator('.no-bp').waitFor()
  await button('撤销').click()
  await w.locator('.screen .event-card').waitFor()
  await until(() => button('导赛程').evaluate((el) => el === document.activeElement), '撤销后焦点回到导入')
  await importSchedule()
  {
    const st = await call('studio')
    await w.getByLabel('准备场次').selectOption(st.studio.book.events[0].matches[0].id)
    await w.locator('.match-strip', { hasText: '星火' }).waitFor({ state: 'visible' })
    await w.locator('.save-label', { hasText: '已保存' }).waitFor({ state: 'visible' })
    await button('预览对阵').click()
  }
  await w.getByRole('button', { name: '贴 BP' }).click()
  const field = w.locator('.dialog textarea')
  const example = await field.getAttribute('placeholder')
  await field.fill('错误内容')
  const apply = w.getByRole('button', { name: '确认导入' })
  assert(await apply.isDisabled())
  await field.fill(example)
  await w.keyboard.press('Escape')
  await decision.getByRole('button', { name: '取消' }).click()
  assert.equal(await field.inputValue(), example)
  await apply.click()
  await w.locator('.save-label').getByText('已保存').waitFor()
  const s = await call('studio')
  assert.equal(s.studio.book.events[0].matches.length, 2)
  assert.equal(s.studio.book.events[0].matches[0].bp.maps.length, 7)
  const notice = w.locator('.inline-message[role=status]')
  await notice.getByRole('button', { name: '关闭提示' }).press('Enter')
  await notice.waitFor({ state: 'detached' })
  assert(await button('切画 · 地图 BP').isVisible())
  assert(await button('预览BP').isVisible())
  assert(!s.live.visible)
  assert.equal(await button('预览BP').getAttribute('aria-pressed'), 'true')
  await button('预览对阵').click()
  const page = await openOutput()
  for (const id of ['dark', 'light']) {
    await selectAppearance(w, id)
    await button('直播台').click()
    await layouts(a, id)
  }
  await switchTools(a)
  const start = performance.now()
  await w.locator('.publish .primary').click()
  await w.getByRole('button', { name: '确认继续' }).click()
  await until(async () => (await monitor()).live.visible, '对阵上屏')
  await ack('UI matchup')
  await page.getByText('星火', { exact: true }).first().waitFor({ timeout: 5000 })
  await log('interaction', {
    ms: Math.round(performance.now() - start),
    clicks: 2,
    withMaterialConfirmation: true,
  })
  const onAir = await monitor()
  await button('计时').click()
  for (const id of ['dark', 'light']) {
    await selectAppearance(w, id)
    await button('直播台').click()
    await button('计时').click()
    assert(await button('开始计时').isVisible())
    const dial = w.locator('.timer-tools .clock-readout i')
    const face = dial.locator('svg')
    assert(await dial.isVisible())
    assert(await face.isVisible())
    const box = await dial.boundingBox()
    assert(box.width >= 60 && box.width === box.height)
    assert.deepEqual(await face.boundingBox(), box)
    assert(await face.locator('circle[pathLength="72"][stroke-dasharray]').isVisible())
    assert(await face.locator('circle[pathLength="1"][stroke-dasharray]').isVisible())
    await snapshot(a.app, w, id + '-timer')
    const status = await monitor()
    assert.deepEqual(status.live, onAir.live)
    assert.deepEqual(status.clock, onAir.clock)
    assert.equal(status.revision, onAir.revision)
    assert.equal(status.signal, onAir.signal)
    assert.equal(await page.locator('[data-appearance]').count(), 0)
  }
  await button('现场').click()
  await log('appearance', { themes: 2, liveUnchanged: true, clockUnchanged: true, draftUnchanged: true })
  await editDuringBroadcast(a)
  const before = await monitor()
  await switchTools(a)
  await w.getByRole('button', { name: /^备下一场/ }).click()
  assert.equal(await decision.count(), 0)
  await until(
    async () => (await call('studio')).studio.book.events[0].currentId === s.studio.book.events[0].matches[1].id,
    '等待下一场',
  )
  {
    const after = await monitor()
    assert.deepEqual(after.live, before.live)
    assert.deepEqual(after.signal, before.signal)
  }
  await w.locator('.match-strip').getByText(/暮光/).waitFor()
  await w.locator('.save-label').getByText('已保存').waitFor()
  assert.deepEqual((await monitor()).live, before.live)
  await page.screenshot({ path: path.join(root, 'program.png') })
  await w.locator('.air-info b').filter({hasText:/星火/}).waitFor()
  await w.locator('.transport .panic').click()
  await button('显示原场已同步版…').click()
  assert.match(await decision.innerText(), /星火.*北辰/)
  assert.match(await decision.innerText(), /暮光.*北极/)
  {
    const cancel = decision.getByRole('button', { name: '取消', exact: true })
    assert.equal(await cancel.evaluate((el) => el === document.activeElement), true)
    await w.keyboard.press('Escape')
    await decision.waitFor({ state: 'hidden' })
    assert.equal(await button('显示原场已同步版…').evaluate((el) => el === document.activeElement), true)
    assert.equal((await monitor()).live.visible, false)
    await button('显示原场已同步版…').click()
    await decision.waitFor({ state: 'visible' })
    await cancel.click()
  }
  assert(!(await monitor()).live.visible)
  await w.getByRole('button', { name: '撤销' }).click()
  await w.locator('.match-strip').getByText(/星火/).waitFor()
  await w.locator('.save-label', { hasText: '已保存' }).waitFor({ state: 'visible' })
  assert.equal((await call('studio')).studio.book.events[0].currentId, s.studio.book.events[0].currentId)
  await button('上屏 · 对阵').click()
  await until(async () => (await monitor()).live.visible, '同场直接恢复')
  assert.equal((await monitor()).live.match.id,before.live.match.id)
  await w.locator('.pinned').getByText('地图 BP').click()
  await w.getByRole('button', { name: '确认继续' }).click()
  await until(async () => (await monitor()).live.template === 'bp', 'BP')
  await button('回退上版').click()
  await decision.getByRole('button', { name: '取消' }).click()
  assert.equal((await monitor()).live.template, 'bp')
  await button('设置').click()
  await w.locator('dialog.shade').waitFor({ state: 'detached' })
  await snapshot(a.app, w, 'settings')
  await button('退出').click()
  await decision.getByRole('button', { name: '取消' }).click()
  assert((await monitor()).live.visible)
  await button('直播台').click()
  await button('回退上版').click()
  await decision.getByRole('button', { name: '急停：立即隐藏画面、停音并中断 BP 与动作' }).click()
  await until(async () => !(await monitor()).live.visible, '紧急停止')
  assert.equal((await monitor()).live.template, 'bp')
  await log('dialogs', { cancel: true, focus: true, switch: true, exitCancel: true, emergency: true })
  await button('赛程').click()
  await button('导赛程').click()
  const text = w.locator('.ss-split textarea')
  const batch = [...lines.slice(0, 10), '19:00 星火 vs 北辰 BO3'].join('\n')
  await text.fill('原始输入')
  await text.fill(batch)
  await text.press('ControlOrMeta+z')
  assert.equal(await text.inputValue(), '原始输入')
  await text.press('ControlOrMeta+Shift+z')
  assert.equal(await text.inputValue(), batch)
  await button('查看待确认').click()
  const data = await call('studio')
  const match = data.studio.book.events[0].matches[0]
  await w.locator('.ss-diffs li').filter({ hasText: '星火 vs 北辰' }).locator('select').selectOption('match:' + match.id)
  await button('上一页').click()
  await button('返回').click()
  await decision.getByRole('button', { name: '取消' }).click()
  assert.equal(await text.inputValue(), batch)
  assert(await button('合并 11 场').isEnabled())
  const replacement = lines.join('\n')
  await text.fill(replacement)
  await text.fill(replacement.replace('主队0', '新队'))
  await text.press('ControlOrMeta+z')
  assert.equal(await text.inputValue(), replacement)
  await w.getByLabel('默认日期').fill('2026-12-13')
  await text.press('ControlOrMeta+z')
  assert.equal(await text.inputValue(), batch)
  assert(await button('合并 10 场').isDisabled())
  await button('查看待确认').click()
  await w.locator('.ss-diffs li').filter({ hasText: '星火 vs 北辰' }).locator('select').selectOption('match:' + match.id)
  assert(await button('合并 11 场').isEnabled())
  const stale = structuredClone(data)
  stale.studio.book.events[0].matches[0].time = '19:00'
  match.time = '21:00'
  await call('studio', { revision: data.revision, studio: data.studio }, 'PUT')
  const rejected = await raw('studio', {
    revision: stale.revision, studio: stale.studio, importEvent: data.studio.book.activeId,
  }, 'PUT')
  assert.equal(rejected.status, 409)
  assert.match(rejected.data.error, /重新核对/)
  await button('重新核对').waitFor()
  assert(await button('合并 11 场').isDisabled())
  await button('重新核对').click()
  assert(await button('合并 10 场').isDisabled())
  await w.keyboard.press('Escape')
  await decision.getByRole('button', { name: '放弃输入' }).click()
  assert.equal((await call('studio')).studio.book.events[0].matches[0].time, '21:00')
  await log('review-change', { staleBlocked: true, batchUndo: true, explicitDiscard: true })
  assert.equal(await w.locator('video,audio').count(), 0)
}
async function integration(a) {
  const { w, app, call, raw, action, ack, monitor, origin, log, openOutput } = a
  await assertWindowsMuted(app, '集成流程主窗口加载后')
  assert((await w.evaluate(() => window.director.command('info'))).warning.includes('密钥'))
  const issue = w.locator('button.issue', { hasText: '密钥' })
  await issue.locator('.issue-arrow').waitFor()
  await issue.click()
  await w.locator('#setting-0').waitFor()
  await w.getByRole('button', { name: '直播台', exact: true }).click()
  const page = await openOutput()
  for (const route of ['/studio', '/api/studio', '/api/state', '/api/monitor', '/api/trigger', '/control']) {
    assert.equal((await fetch(origin + route)).status, 403, route)
  }
  assert.equal(
    (
      await fetch(origin + '/api/trigger', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"action":"hide"}',
      })
    ).status,
    403,
  )
  const second = spawn(exe || electron, exe ? [] : ['.'], {
    windowsHide: true,
    env: { ...process.env, CSPL_ACCEPTANCE: '1', CSPL_INSTALL_ROOT: root, PORT: String(port) },
    stdio: 'ignore',
  })
  try {
    const [exit] = await once(second, 'exit', { signal: AbortSignal.timeout(9000) })
    assert.equal(exit, 0)
  } finally {
    if (second.exitCode === null) second.kill()
  }
  const library = (await w.evaluate(() => window.director.command('info'))).root
  const migrated = JSON.parse(await readFile(path.join(library, 'data/state.json'), 'utf8'))
  assert.equal(migrated.liveMedia.playlists.bp[0]?.id, 'victory')
  assert.equal(migrated.studio.book.events[0].profile.media.playlists.bp[0]?.id, 'pause')
  await cueDuringSave(a)
  await action('matchup')
  const m = await ack('matchup')
  assert(m.live.visible)
  assert.equal(m.previous, undefined)
  assert.equal((await raw('action', { action: 'restore', payload: { expected: 0 } })).status, 422)
  assert.notEqual(library, root)
  assert.equal(JSON.parse(await readFile(path.join(root, 'data/state.json'), 'utf8')).studio, undefined)
  await png(await w.evaluate(() => window.director.command('export', 'live')), library)
  await png(await w.evaluate(() => window.director.command('export', 'draft-bp')), library)
  const clock = await call('clock', { action: 'start', seconds: 120 })
  const old = await call('studio')
  const first = structuredClone(old)
  first.studio.book.events[0].matches[0].note = 'private note'
  const put = (s) => raw('studio', { studio: s.studio, revision: s.revision }, 'PUT')
  assert.equal((await put(first)).status, 200)
  const next = structuredClone(old)
  next.studio.book.events[0].matches[1].note = 'independent'
  const saved = await put(next)
  assert.equal(saved.status, 200)
  assert.deepEqual(
    saved.data.studio.book.events[0].matches.slice(0, 2).map((m) => m.note),
    ['private note', 'independent'],
  )
  next.studio.book.events[0].matches[0].note = 'different'
  assert.equal((await put(next)).status, 409)
  assert.deepEqual((await monitor()).live, m.live)
  await action('bp')
  const r = (await monitor()).live.revision
  await action('bp')
  assert.equal((await monitor()).live.revision, r)
  await action('game')
  await ack('game')
  assert(!(await monitor()).live.visible)
  for (const cue of ['pause', 'victory']) {
    await action(cue)
    await until(async () => (await monitor()).media?.channels[cue]?.state === 'playing', cue)
    await action(cue === 'pause' ? 'resume' : 'stop')
    await until(async () => !(await monitor()).media?.channels[cue], '停止 ' + cue)
  }
  await action('break')
  assert.equal((await ack('break')).clock.endsAt, clock.endsAt)
  await action('ending')
  const last = await monitor()
  await action('restore', { expected: last.previous })
  const restored = await ack('restore')
  assert.equal(restored.clock.endsAt, clock.endsAt)
  assert.equal(restored.live.template, 'holding')
  await action('emergency')
  assert.equal((await raw('action', { action: 'show', payload: { epoch: last.epoch } })).status, 409)
  await ack('emergency')
  assert(!JSON.stringify((await monitor()).live).includes('private note'))
  await until(async () => (await monitor()).media?.cold, '急停静音')
  await page.reload()
  await until(async () => (await monitor()).media?.cold, '输出重连')
  await interlocks(a, library, page)
  await windows(a)
  await assertWindowsMuted(app, '窗口切换流程后')
  await shortcuts(a)
  const beforeMini = await monitor()
  await w.getByRole('button', { name: '迷你台' }).click()
  const mini = await until(() => app.windows().find((p) => p.url().includes('mini=1')), '迷你台')
  await mini.locator('.compact').waitFor()
  await assertWindowsMuted(app, '打开迷你台后')
  await snapshot(app, mini, 'dark-mini')
  await w.getByRole('button', { name: '赛程', exact: true }).click()
  await w.getByRole('button', { name: '独立窗口', exact: true }).click()
  const editor = await until(() => app.windows().find((p) => p.url().includes('editor=1')), '三窗同步')
  await editor.locator('.director[data-appearance=dark]').waitFor()
  await mini.locator('.mini[data-appearance=dark]').waitFor()
  await selectAppearance(w, 'light')
  await editor.locator('.director[data-appearance=light]').waitFor()
  await mini.locator('.mini[data-appearance=light]').waitFor()
  await assertWindowsMuted(app, '三窗同步浅白外观后')
  await w.getByRole('button', { name: '直播台', exact: true }).click()
  const settings = JSON.parse(await readFile(path.join(root + '.profile', 'machine.json'), 'utf8'))
  assert.equal(settings.appearance, 'light')
  const pin = mini.getByRole('button', { name: '已置顶', exact: true })
  await pin.click()
  await mini.getByRole('button', { name: '置顶', exact: true }).click()
  await pin.waitFor()
  assert.equal(await pin.getAttribute('aria-pressed'), 'true')
  await snapshot(app, mini, 'mini')
  await log('appearance-sync', { windows: 3, muted: true, appearance: settings.appearance })
  await mini.locator('.panic').click()
  await until(async () => (await monitor()).epoch > beforeMini.epoch, '迷你台急停')
  const notice = mini.locator('.notification[role=status]')
  await notice.getByRole('button', { name: '关闭提示' }).press('Enter')
  await notice.waitFor({ state: 'detached' })
  const recovered = app.waitForEvent('window', { timeout: 12000 })
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((win) => win.webContents.getURL().endsWith('/studio'))
      .webContents.forcefullyCrashRenderer(),
  )
  const replacement = await recovered
  await replacement.locator('.live-grid').waitFor({ timeout: 9000 })
  await assertWindowsMuted(app, '主窗口恢复后')
  assert.equal(await replacement.locator('.director').getAttribute('data-appearance'), 'light')
  assert.equal(await replacement.evaluate(() => window.director.initialAppearance), 'light')
  a.useWindow(replacement)
  assert.equal((await call('studio')).studio.book.events[0].matches[1].note, 'independent')
  assert(!(await monitor()).live.visible)
  await log('desktop', await a.metrics())
  await tray(a)
  await assertWindowsMuted(app, '托盘重开后')
}
async function endurance(a) {
  const { w, log, action, ack, monitor, metrics } = a
  if (obsPort) await until(async () => (await monitor()).connected === 1, '等待隔离 OBS', 150000)
  else await a.openOutput()
  await metrics()
  await action('matchup')
  const start = performance.now()
  await log('endurance-start', { obs: !!obsPort })
  let i = 0
  do {
    const name = ['matchup', 'opening', 'bp', 'game', 'break', 'ending', 'emergency'][i % 7]
    await action(name)
    await ack(name)
    if (i === 0) await snapshot(a.app, w, 'soak-' + i)
    await sleep(60000)
    const m = await monitor()
    assert(m.connected === 1 && m.receipt?.signal === m.signal && Date.now() - m.receipt.at < 5000)
    assert.deepEqual(a.errors, [])
    await log('soak', { minutes: ++i, fps: m.receipt.fps, ...(await metrics()) })
  } while (performance.now() - start < 8 * 3600000)
  await action('emergency')
  await log('endurance-complete', { elapsed: performance.now() - start })
}
async function run(test) {
  if (!evidenceRoots.includes(root)) evidenceRoots.push(root)
  const a = await launch(root, port, exe)
  await a.run(async () => {
    try {
      await test(a)
    } catch (e) {
      console.error(e)
      console.error(
        (
          await a.w
            .locator('body')
            .innerText({ timeout: 2000 })
            .catch(() => '')
        ).slice(-600),
      )
      await a.w.screenshot({ path: path.join(root, 'failure.png'), timeout: 2500 }).catch(() => {})
      throw e
    }
  })
}

function isMainModule() {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href
  } catch {
    return import.meta.url === pathToFileURL(path.resolve(entry)).href
  }
}

async function main() {
  soak = process.argv.includes('--soak')
  exe = process.env.CSPL_TEST_EXECUTABLE || ''
  root = await fixture()
  console.log('evidence', root)
  obsPort = soak ? Number(process.env.CSPL_TEST_OBS_PORT) : 0
  port = obsPort || (await freePort())
  await runAcceptance(async () => {
    if (!soak && !process.argv.includes('--integration')) await run(pasteSchedule)
    if (!soak) {
      await isolation(port, exe)
      const fresh = await fixture()
      const previous = root
      root = fresh
      console.log('evidence', root)
      await seed(fresh)
      await damagedSecret(fresh)
      await run(integration)
      if (!process.argv.includes('--integration')) await readFile(path.join(previous, 'data/state.json'))
    } else {
      await seed(root)
      await run(endurance)
    }
    await reportPerfBaseline(evidenceRoots)
    console.log(JSON.stringify({ ok: true, soak, root }))
  })
}

if (isMainModule()) await main()
