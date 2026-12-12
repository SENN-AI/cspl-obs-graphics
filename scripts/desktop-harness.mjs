import { _electron as electron, chromium } from 'playwright'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { mkdir, mkdtemp, writeFile, appendFile } from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createReadyState } from '../tests/fixtures.ts'

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  probe.close()
  await once(probe, 'close')
  return port
}
function tone(hz) {
  const size = 48000 * 2 * 4
  const out = Buffer.alloc(size + 44)
  out.write('RIFF')
  out.writeUInt32LE(size + 36, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(48000, 24)
  out.writeUInt32LE(96000, 28)
  out.writeUInt16LE(2, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(size, 40)
  for (let i = 0; i < size / 2; ++i)
    out.writeInt16LE(Math.round(4500 * Math.sin((2 * Math.PI * hz * i) / 48000)), 44 + 2 * i)
  return out
}
export async function fixture() {
  const folder = path.resolve(process.env.CSPL_E2E_ROOT || 'work/v1')
  await mkdir(folder, { recursive: true })
  const root = await mkdtemp(path.join(folder, 'acceptance-'))
  return root
}
export async function seed(root) {
  const state = createReadyState()
  await mkdir(path.join(root, 'data/assets'), { recursive: true })
  for (const [id, hz] of [
    ['pause', 440],
    ['victory', 880],
  ]) {
    const sound = tone(hz)
    await writeFile(path.join(root, 'data/assets', id + '.wav'), sound)
    state.audioCues[id] = [
      { id, url: '/assets/' + id + '.wav', name: id, mimeType: 'audio/wav', sizeBytes: sound.length },
    ]
  }
  for (const item of [state.draft.match, ...state.draft.todayMatches]) item.date = '2026-12-12'
  state.draft.bp.audio.tracks = structuredClone(state.audioCues.pause)
  state.live.bp.audio.tracks = structuredClone(state.audioCues.victory)
  state.live.visible = true
  await writeFile(path.join(root, 'data/state.json'), JSON.stringify(state))
}
export async function until(check, label, ms = 9000) {
  const start = performance.now()
  while (performance.now() - start < ms) {
    const result = await check()
    if (result) return result
    await sleep(45)
  }
  throw Error('超时 ' + label)
}
export async function launch(root, port, exe) {
  const origin = 'http://127.0.0.1:' + port
  const started = performance.now()
  const app = await electron.launch({
    ...(exe ? { executablePath: path.resolve(exe), args: [] } : { args: ['.'] }),
    env: { ...process.env, CSPL_INSTALL_ROOT: root, CSPL_ACCEPTANCE: '1', PORT: String(port) },
    timeout: 20000,
  })
  const errors = []
  app.process().stderr.on('data', (x) => {
    if (!x.toString().includes('DevTools listening')) console.error(x.toString().slice(0, 500))
  })
  let w = await app.firstWindow({ timeout: 15000 }).catch(async (error) => {
    await app.close().catch(() => {})
    throw error
  })
  w.setDefaultTimeout(8000)
  w.on('pageerror', (error) => errors.push(error.message))
  const log = async (type, data) => {
    const row = JSON.stringify({ at: new Date(), type, data })
    console.log(row)
    await appendFile(path.join(root, 'evidence.jsonl'), row + '\n')
  }
  const raw = (route, data, method = data ? 'POST' : 'GET', page = w) =>
    page.evaluate(
      async ({ route, data, method }) => {
        const res = await fetch('/api/' + route, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        })
        return { status: res.status, data: await res.json().catch(() => null) }
      },
      { route, data, method },
    )
  const call = async (...args) => {
    const result = await raw(...args)
    if (result.status >= 400)
      throw Error(args[0] + ' ' + result.status + ' ' + JSON.stringify(result.data).slice(0, 500))
    return result.data
  }
  const monitor = () => call('monitor')
  const action = async (action, payload = {}) => {
    const r = await raw('action', { action, payload })
    if (r.status === 409 && r.data.approved)
      return call('action', { action, payload: { ...payload, approved: r.data.approved } })
    if (r.status !== 200) throw Error(action + ' ' + JSON.stringify(r.data))
    return r.data
  }
  const ack = async (label) => {
    const info = await until(async () => {
      const m = await monitor()
      if (m.connected && m.signal === m.receipt?.signal && m.receipt.at > Date.now() - 5000) return m
    }, '输出回执 ' + label)
    assert.equal(info.receipt.error, '')
    await log('output', { label, ...info.receipt, visible: info.live.visible })
    return info
  }
  let browser
  const openOutput = async () => {
    browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(origin + '/render/live')
    await ack('connected')
    return page
  }
  const metrics = () =>
    app.evaluate(({ app }) => {
      const entries = app.getAppMetrics()
      return {
        cpu: +entries.reduce((a, v) => a + v.cpu.percentCPUUsage, 0).toFixed(2),
        residentMB: Math.round(entries.reduce((a, v) => a + v.memory.workingSetSize, 0) / 1024),
        privateMB: Math.round(entries.reduce((a, v) => a + (v.memory.privateBytes || 0), 0) / 1024),
        processes: entries.length,
      }
    })
  const close = async () => {
    try {
      await browser?.close()
      const done = app.waitForEvent('close', { timeout: 25000 })
      await app.evaluate(({ app }) => app.quit()).catch(() => {})
      await done
    } catch (error) {
      await app.evaluate(({ app }) => app.exit(1)).catch(() => {})
      throw error
    }
    assert.deepEqual(errors, [])
  }
  try {
    await w.locator('.live-grid, .first-show').waitFor()
    await log('startup', { ms: Math.round(performance.now() - started), package: !!exe, port })
    assert.equal((await monitor()).live.visible, false)
    const active = (await w.evaluate(() => window.director.command('info'))).root
    assert(active === root || active.startsWith(root + '.profile' + path.sep), '工作库必须位于隔离环境')
  } catch (error) {
    await app.evaluate(({ app }) => app.exit(1)).catch(() => {})
    throw error
  }
  return {
    app,
    w,
    useWindow: (page) => {
      w = page
    },
    raw,
    call,
    origin,
    log,
    action,
    monitor,
    metrics,
    close,
    openOutput,
    ack,
    errors,
  }
}
export { freePort }
