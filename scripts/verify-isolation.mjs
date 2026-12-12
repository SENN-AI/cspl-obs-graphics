import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { fixture, seed, launch, until } from './desktop-harness.mjs'
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import path from 'node:path'

async function switchKeys({ w, log }) {
  const result = await w.evaluate(async () => {
    const options = { enabled: false, external: false, startAtLogin: false, keys: {} }
    for (let i = 0; i < 12; i++) {
      await Promise.all([
        window.director.command('settings', { ...options, external: true }),
        window.director.command('settings', options),
      ])
      if ((await window.director.command('info')).external) return true
    }
    await Promise.all([
      window.director.command('password', 'qa'.repeat(20000)),
      window.director.command('password', ''),
    ])
    return (await window.director.command('info')).passwordSet
  })
  assert.equal(result, false, '较早的密钥操作覆盖了关闭指令')
  await log('serialKeys', { external: result })
}

async function migrateImages({ w, log }) {
  const folder = (await w.evaluate(() => window.director.command('info'))).root
  const migrated = JSON.parse(await readFile(path.join(folder, 'data/state.json'), 'utf8'))
  assert.equal(migrated.live.bp.maps[0].image, '', '在播版本混入草稿图片')
  assert.equal(migrated.previousLive.bp.maps[0].image, '', '上一版混入草稿图片')
  assert.equal(migrated.previousLive.bp.maps[1].image, '/assets/old.png')
  assert.equal(migrated.studio.library.maps[0].image, '/assets/draft.png')
  await log('mapIsolation', { live: true, previous: true })
}

async function uploadDuringClose({ app, w, log }, root) {
  const select = (name) => w.getByRole('button', { name, exact: true }).first().click()
  await select('素材库')
  await select('音乐与视频')
  const session = await w.context().newCDPSession(w)
  await session.send('Network.enable')
  await session.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 2,
    downloadThroughput: -1,
    uploadThroughput: 128000,
  })
  try {
    await w
      .getByLabel('上传暂停', { exact: true })
      .setInputFiles([path.join(root, 'data/assets/pause.wav'), path.join(root, 'data/assets/victory.wav')])
    await w.getByText('上传暂停 1/2').waitFor()
    await select('直播台')
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/studio'))
        .close(),
    )
    await sleep(1900)
    assert(!w.isClosed(), '上传期间休眠销毁了窗口')
    const folder = (await w.evaluate(() => window.director.command('info'))).root
    await until(
      async () => {
        const next = JSON.parse(await readFile(path.join(folder, 'data/state.json'), 'utf8'))
        return next.studio.book.events[0].profile.media.playlists.pause.length === 3
      },
      '隐藏窗口后完整上传并保存两首曲目',
      18000,
    )
    await log('uploadDuringClose', { uploaded: 2, saved: true })
  } finally {
    await session.detach().catch(() => {})
  }
}

async function serviceFailure({ app, w, call, log, errors }) {
  await call('service/stop', {})
  await w.getByRole('heading', { name: '本地服务已停止' }).waitFor()
  assert.equal(app.windows().length, 1)
  await Promise.all([
    app.waitForEvent('close', { timeout: 9000 }),
    w.getByRole('button', { name: '关闭导播台' }).click(),
  ])
  assert.deepEqual(errors, [])
  await log('serviceFailure', { inWindow: true, closed: true })
}

async function rejectBrokenMigration(port) {
  const root = await fixture()
  await seed(root)
  const file = path.join(root, 'data/state.json')
  const old = JSON.parse(await readFile(file, 'utf8'))
  old.live.holding.sponsors[0].logo = null
  const text = JSON.stringify(old)
  await writeFile(file, text)
  const service = spawn(process.execPath, ['server/index.mjs'], {
    env: {
      ...process.env,
      CSPL_INSTALL_ROOT: root,
      CSPL_DESKTOP_TOKEN: randomUUID(),
      PORT: String(port),
      CSPL_TEST_LEGACY: '0',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  })
  let errors = ''
  service.stderr.on('data', (chunk) => {
    errors += chunk.toString()
  })
  try {
    await until(
      async () => service.exitCode !== null || JSON.parse(await readFile(file, 'utf8')).schema === 1,
      '损坏旧快照检查',
      10000,
    )
    assert((await readFile(file, 'utf8')) === text, '迁移提交了下一次启动时不可读的状态')
    assert.notEqual(service.exitCode, 0)
    assert.match(errors, /中场配置损坏/)
    console.log('PASS 损坏的旧播出快照在持久化和启用前被拒绝')
  } finally {
    if (service.exitCode === null) {
      const closed = once(service, 'close')
      service.kill()
      await closed
    }
  }
}

export async function isolation(port, exe) {
  await rejectBrokenMigration(port)
  const root = await fixture()
  await seed(root)
  const file = path.join(root, 'data/state.json')
  const old = JSON.parse(await readFile(file, 'utf8'))
  old.draft.bp.maps[0].image = '/assets/draft.png'
  old.live.template = 'bp'
  old.live.revision = 2
  old.live.bp.maps[0].image = ''
  old.previousLive = structuredClone(old.live)
  old.previousLive.revision = 1
  old.previousLive.bp.maps[1].image = '/assets/old.png'
  await writeFile(file, JSON.stringify(old))
  const a = await launch(root, port, exe)
  const errors = []
  try {
    for (const check of [migrateImages, switchKeys, uploadDuringClose, serviceFailure]) {
      try {
        await check(a, root)
      } catch (e) {
        errors.push(e)
      }
    }
  } finally {
    if (!a.w.isClosed()) await a.close()
    else await a.app.evaluate(({ app }) => app.exit(1)).catch(() => {})
  }
  if (errors.length) throw new AggregateError(errors, '隔离验收失败')
}
