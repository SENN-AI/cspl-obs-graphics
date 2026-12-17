import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => {
  class BrowserWindow {}
  class Tray {}
  const app = {
    getPath: () => '/tmp/cspl-isolation-test-profile',
    isPackaged: false,
    commandLine: { removeSwitch() {} },
    setPath() {},
    setAppUserModelId() {},
    requestSingleInstanceLock: () => false,
    quit() {},
    on() {},
    getVersion: () => '0.0.0-test',
  }
  return {
    app,
    BrowserWindow,
    Tray,
    utilityProcess: { fork: () => { throw Error('use of unexpected utilityProcess') } },
    globalShortcut: { unregisterAll() {}, register: () => true },
    ipcMain: { handle() {}, on() {} },
    Menu: { setApplicationMenu() {}, buildFromTemplate: () => ({}) },
    session: { defaultSession: {} },
    dialog: {},
    safeStorage: {},
    shell: {},
  }
})

type IsolationEnv = { PORT?: string; CSPL_INSTALL_ROOT?: string; CSPL_ACCEPTANCE?: string }
let resolveIsolation: (
  env: IsolationEnv,
  options: { packaged: boolean },
) => { port: number; isolated?: string }

beforeAll(async () => {
  vi.stubGlobal('__dirname', path.dirname(fileURLToPath(new URL('../desktop/main.ts', import.meta.url))))
  ;({ resolveIsolation } = await import('../desktop/main'))
})

afterAll(() => {
  vi.unstubAllGlobals()
})

describe('desktop 隔离启动校验', () => {
  it('未设 CSPL_INSTALL_ROOT 仅设非默认或非法 PORT 时拒绝启动', () => {
    for (const env of [{ PORT: '4099' }, { PORT: 'abc' }, { PORT: '70000' }, { PORT: '0' }]) {
      let result: { port: number; isolated?: string } | undefined
      expect(() => {
        result = resolveIsolation(env, { packaged: false })
      }).toThrow(/CSPL_INSTALL_ROOT/)
      expect(() => resolveIsolation(env, { packaged: false })).toThrow(/node senn dev/)
      expect(result).toBeUndefined()
    }
    expect(() => resolveIsolation({ PORT: '4099' }, { packaged: false })).toThrow(/资料库/)
  })

  it('未设置 PORT 或 PORT=3190 时保留正式资料库启动', () => {
    expect(resolveIsolation({}, { packaged: false })).toEqual({ port: 3190, isolated: undefined })
    expect(resolveIsolation({ PORT: '3190' }, { packaged: false })).toEqual({ port: 3190, isolated: undefined })
    expect(resolveIsolation({}, { packaged: true })).toEqual({ port: 3190, isolated: undefined })
  })

  it('同时设置绝对路径 CSPL_INSTALL_ROOT 和非默认 PORT 时才进入隔离模式', () => {
    const root = path.join(os.tmpdir(), 'senn-isolation-config-test')
    expect(resolveIsolation({ CSPL_INSTALL_ROOT: root, PORT: '4099' }, { packaged: false }))
      .toEqual({ port: 4099, isolated: path.resolve(root) })
    expect(resolveIsolation(
      { CSPL_INSTALL_ROOT: root, CSPL_ACCEPTANCE: '1', PORT: '4099' },
      { packaged: true },
    )).toEqual({ port: 4099, isolated: path.resolve(root) })
    expect(() => resolveIsolation({ CSPL_INSTALL_ROOT: 'relative/library', PORT: '4099' }, { packaged: false }))
      .toThrow(/CSPL_INSTALL_ROOT/)
    expect(() => resolveIsolation({ CSPL_INSTALL_ROOT: root, PORT: '3190' }, { packaged: false })).toThrow()
    expect(() => resolveIsolation({ CSPL_INSTALL_ROOT: root, PORT: '4099' }, { packaged: true })).toThrow()
  })
})

const children = new Set<ChildProcess>()
const tempRoots: string[] = []

afterEach(async () => {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await waitForExit(child, 3000).catch(() => {})
    }
  }
  children.clear()
  for (const root of tempRoots.splice(0)) await rm(root, { recursive: true, force: true, maxRetries: 4 })
})

function waitForExit(child: ChildProcess, timeout = 8000) {
  if (child.exitCode !== null || child.signalCode !== null)
    return Promise.resolve({ code: child.exitCode, signal: child.signalCode })
  return new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('等待服务退出超时')), timeout)
    child.once('exit', (code, signal) => {
      clearTimeout(timer)
      resolve({ code, signal })
    })
  })
}

async function freePort() {
  const probe = net.createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as net.AddressInfo
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return port
}

type ServerProcess = { child: ChildProcess; origin: string; logs: () => string }

function spawnService(root: string, port: number) {
  const child = spawn(process.execPath, ['server/index.mjs'], {
    env: { ...process.env, CSPL_TEST_LEGACY: '1', CSPL_INSTALL_ROOT: root, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  children.add(child)
  let output = ''
  child.stdout.setEncoding('utf8').on('data', (chunk) => { output += chunk })
  child.stderr.setEncoding('utf8').on('data', (chunk) => { output += chunk })
  return { child, origin: 'http://127.0.0.1:' + port, logs: () => output }
}

async function startServer(root: string, port: number): Promise<ServerProcess> {
  const service = spawnService(root, port)
  const readyText = service.origin + '/control'
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => finish(new Error('服务启动超时：' + service.logs())), 10000)
      function finish(error?: Error) {
        if (settled) return
        settled = true
        clearTimeout(timer)
        service.child.off('error', onError)
        service.child.off('exit', onExit)
        service.child.stdout?.off('data', onData)
        if (error) reject(error)
        else resolve()
      }
      function onData() {
        if (service.logs().includes(readyText)) finish()
      }
      function onError(error: Error) {
        finish(error)
      }
      function onExit(code: number | null, signal: NodeJS.Signals | null) {
        finish(new Error(`服务提前退出（${code ?? signal}）：${service.logs()}`))
      }
      service.child.once('error', onError)
      service.child.once('exit', onExit)
      service.child.stdout?.on('data', onData)
      if (service.logs().includes(readyText)) finish()
    })
  } catch (error) {
    service.child.kill('SIGKILL')
    children.delete(service.child)
    throw error
  }
  return service
}

async function expectStartupRejected(root: string, port: number) {
  const service = spawnService(root, port)
  try {
    const [code, signal] = await once(service.child, 'close', { signal: AbortSignal.timeout(10000) })
    expect(code ?? signal).not.toBe(0)
    expect(service.logs()).toContain('同一资料库目录')
    expect(service.logs()).toMatch(/占用/)
    return service.logs()
  } finally {
    if (service.child.exitCode !== null || service.child.signalCode !== null) children.delete(service.child)
  }
}

async function stopServer(service: ServerProcess) {
  const response = await fetch(service.origin + '/api/service/stop', { method: 'POST' })
  expect(response.status).toBe(200)
  const { code } = await waitForExit(service.child)
  expect(code).toBe(0)
  children.delete(service.child)
}

describe('服务端资料库独占锁', () => {
  it('同一资料库目录不能同时启动两个服务，关闭第一个后可重新启动', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'senn-lock-'))
    tempRoots.push(root)
    const first = await startServer(root, await freePort())
    const secondPort = await freePort()
    try {
      await expectStartupRejected(root, secondPort)
      expect((await fetch(first.origin + '/api/runtime')).status).toBe(200)
    } finally {
      if (first.child.exitCode === null && first.child.signalCode === null) await stopServer(first)
    }
    const third = await startServer(root, await freePort())
    await stopServer(third)
  })

  it('崩溃进程留下的陈旧库锁会在下次启动时被清理', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'senn-lock-stale-'))
    tempRoots.push(root)
    const crashed = await startServer(root, await freePort())
    crashed.child.kill('SIGKILL')
    await waitForExit(crashed.child)
    children.delete(crashed.child)
    const next = await startServer(root, await freePort())
    await stopServer(next)
  })
})
