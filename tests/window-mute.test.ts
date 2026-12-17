import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { exportPng } from '../desktop/capture'

type WindowRecord = {
  options: Record<string, unknown>
  events: string[]
  mutedCalls: boolean[]
  loadedUrl: string | undefined
  executed: string[]
  destroyed: boolean
}

const harness = vi.hoisted(() => ({
  windows: [] as WindowRecord[],
}))

vi.mock('electron', () => {
  class FakeImage {
    isEmpty() {
      return false
    }
    getSize() {
      return { width: 1920, height: 1080 }
    }
    toPNG() {
      return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
    }
    resize() {
      return this
    }
  }
  class BrowserWindow {
    record: WindowRecord
    webContents: {
      setAudioMuted: (muted: boolean) => void
      executeJavaScript: (code: string) => Promise<boolean>
      capturePage: () => Promise<FakeImage>
    }
    constructor(options: Record<string, unknown>) {
      this.record = {
        options,
        events: [],
        mutedCalls: [],
        loadedUrl: undefined,
        executed: [],
        destroyed: false,
      }
      this.webContents = {
        setAudioMuted: (muted) => {
          this.record.mutedCalls.push(muted)
          this.record.events.push('setAudioMuted:' + String(muted))
        },
        executeJavaScript: async (code) => {
          this.record.executed.push(code)
          this.record.events.push('executeJavaScript')
          return true
        },
        capturePage: async () => {
          this.record.events.push('capturePage')
          return new FakeImage()
        },
      }
      harness.windows.push(this.record)
    }
    async loadURL(url: string) {
      this.record.loadedUrl = url
      this.record.events.push('loadURL')
    }
    destroy() {
      this.record.destroyed = true
      this.record.events.push('destroy')
    }
  }
  return { BrowserWindow }
})

const mainSourcePath = fileURLToPath(new URL('../desktop/main.ts', import.meta.url))
const failureSourcePath = fileURLToPath(new URL('../desktop/failure.ts', import.meta.url))

async function readSource(filename: string) {
  return (await fs.readFile(filename, 'utf8')).replace(/\r\n/g, '\n')
}

function stripComments(source: string) {
  let result = ''
  let quote: string | undefined
  let lineComment = false
  let blockComment = false
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    const next = source[i + 1]
    if (lineComment) {
      if (char === '\n') {
        lineComment = false
        result += char
      }
      continue
    }
    if (blockComment) {
      if (char === '*' && next === '/') {
        blockComment = false
        i++
      } else if (char === '\n') result += char
      continue
    }
    if (quote) {
      result += char
      if (char === '\\' && i + 1 < source.length) result += source[++i]
      else if (char === quote) quote = undefined
      continue
    }
    if (char === '/' && next === '/') {
      lineComment = true
      i++
      continue
    }
    if (char === '/' && next === '*') {
      blockComment = true
      i++
      continue
    }
    if (char === "'" || char === '"' || char === '`') quote = char
    result += char
  }
  return result
}

function functionBlock(source: string, name: string) {
  const start = source.indexOf('function ' + name + '(')
  if (start < 0) throw Error('desktop/main.ts 缺少函数 ' + name)
  let depth = 0
  let started = false
  let quote: string | undefined
  let lineComment = false
  let blockComment = false
  for (let i = start; i < source.length; i++) {
    const char = source[i]
    const next = source[i + 1]
    if (lineComment) {
      if (char === '\n') lineComment = false
      continue
    }
    if (blockComment) {
      if (char === '*' && next === '/') {
        blockComment = false
        i++
      }
      continue
    }
    if (quote) {
      if (char === '\\') i++
      else if (char === quote) quote = undefined
      continue
    }
    if (char === '/' && next === '/') {
      lineComment = true
      i++
      continue
    }
    if (char === '/' && next === '*') {
      blockComment = true
      i++
      continue
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char
      continue
    }
    if (char === '{') {
      depth++
      started = true
    } else if (char === '}') {
      depth--
      if (started && depth === 0) return source.slice(start, i + 1)
    }
  }
  throw Error('desktop/main.ts 的 ' + name + ' 函数体未闭合')
}

function validateMainWindowMute(source: string) {
  const code = stripComments(source)
  const helper = functionBlock(source, 'openWindow')
  const helperCode = stripComments(helper)
  const helperCreations = helperCode.match(/new\s+BrowserWindow\s*\(/g) ?? []
  if (helperCreations.length !== 1)
    throw Error('openWindow 必须且只能创建一个 BrowserWindow，实际为 ' + helperCreations.length + ' 个')
  const allCreations = code.match(/new\s+BrowserWindow\s*\(/g) ?? []
  if (allCreations.length !== 1)
    throw Error('desktop/main.ts 的 BrowserWindow 创建应集中在 openWindow 中，实际出现 ' + allCreations.length + ' 处')
  const mute = /\bwin\.webContents\.setAudioMuted\(true\)/.exec(helperCode)
  if (!mute)
    throw Error('openWindow 必须调用 win.webContents.setAudioMuted(true)，确保控制台窗口静音')
  const load = helperCode.indexOf('win.loadURL(')
  if (load < 0) throw Error('openWindow 缺少 win.loadURL(...) 加载流程')
  if (mute.index > load)
    throw Error('win.webContents.setAudioMuted(true) 必须在 win.loadURL(...) 之前调用')
  return helperCode
}

describe('桌面捕获与主窗口静音契约', () => {
  let root = ''

  beforeEach(async () => {
    harness.windows.length = 0
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'senn-window-mute-'))
    await fs.mkdir(path.join(root, 'exports'), { recursive: true })
  })

  afterEach(async () => {
    if (root) await fs.rm(root, { recursive: true, force: true })
  })

  it('创建捕获窗后、加载页面前调用 webContents.setAudioMuted(true)', async () => {
    const filename = await exportPng('http://127.0.0.1:3456', root, 'live')
    expect(filename).toMatch(/^CSPL-live-\d+\.png$/)
    expect(harness.windows).toHaveLength(1)
    const window = harness.windows[0]!
    expect(window.options).toMatchObject({ show: false, frame: false })
    expect(window.options.webPreferences).toMatchObject({ offscreen: true, sandbox: true })
    expect(window.mutedCalls).toEqual([true])
    expect(window.loadedUrl).toBe('http://127.0.0.1:3456/studio?capture=live')
    expect(window.executed).toContain('window.imageReady')
    expect(window.events.indexOf('setAudioMuted:true')).toBeLessThan(window.events.indexOf('loadURL'))
    expect(window.events.indexOf('setAudioMuted:true')).toBeLessThan(window.events.indexOf('capturePage'))
    expect(window.destroyed).toBe(true)
    const png = await fs.readFile(path.join(root, 'exports', filename))
    expect(png.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  })

  it('主窗口创建 helper 必调用 win.webContents.setAudioMuted(true)，删除调用时校验失败', async () => {
    const source = await readSource(mainSourcePath)
    const helper = validateMainWindowMute(source)
    expect(helper).toContain('win.webContents.setAudioMuted(true)')

    const mutated = source.replace(/^[ \t]*win\.webContents\.setAudioMuted\(true\)[ \t]*$/m, '')
    expect(mutated).not.toBe(source)
    expect(() => validateMainWindowMute(mutated)).toThrow(/win\.webContents\.setAudioMuted\(true\)/)
  })

  it('把静音调用移到 loadURL 之后时校验失败', async () => {
    const source = await readSource(mainSourcePath)
    const line = '  win.webContents.setAudioMuted(true)\n'
    const anchor = '  return win\n}'
    expect(source).toContain(line)
    expect(source).toContain(anchor)
    const mutated = source
      .replace(line, '')
      .replace(anchor, '  ' + line.trim() + '\n' + anchor)
    expect(() => validateMainWindowMute(mutated)).toThrow(/必须在 win\.loadURL/)
  })

  it('失败提示窗口在加载页面前调用 webContents.setAudioMuted(true)', async () => {
    const source = stripComments(await readSource(failureSourcePath))
    const mute = source.indexOf('setAudioMuted(true)')
    const load = source.indexOf(".loadURL('data:text/html")
    expect(mute).toBeGreaterThanOrEqual(0)
    expect(load).toBeGreaterThan(mute)
  })
})
