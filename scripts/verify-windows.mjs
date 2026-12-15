import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { until } from './desktop-harness.mjs'

async function editDuringReload(app, page) {
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  await click('导入赛程')
  await click('载入最新草稿')
  const release = Promise.withResolvers()
  let held
  const delay = (route) => {
    if (held || route.request().method() !== 'GET') return route.continue()
    held = release.promise.then(() => route.continue())
    return held
  }
  const field = page.locator('.ss-split textarea')
  const text = Array.from({ length: 12 }, (_, i) => '19:45 霓虹' + i + ' vs 阳光 BO3').join('\n')
  await page.route('**/api/studio', delay)
  try {
    await click('放弃修改并载入')
    await until(() => !!held, '正在读取最新草稿')
    await field.focus()
    await page.keyboard.insertText(text)
  } finally {
    release.resolve()
    await held
    await page.unroute('**/api/studio', delay)
  }
  await page.locator('.inline-message').filter({ hasText: '已取消载入' }).waitFor()
  assert.equal(await field.inputValue(), text)
  assert(await page.locator('.conflict').isVisible())
  const banner = await page.locator('.conflict').boundingBox()
  const canvas = await page.locator('.canvas').boundingBox()
  assert(banner.y + banner.height <= canvas.y, '冲突提示不能遮挡文件选择和赛程预检')
  assert(await page.locator('.transport .panic').evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight))
  const appearance = await page.locator('.director').getAttribute('data-appearance')
  const window = await app.browserWindow(page)
  const size = await window.evaluate((win) => win.getContentSize())
  try {
    await window.evaluate((win) => win.setContentSize(1306, 784))
    await page.waitForFunction(() => innerWidth >= 1180 && innerHeight >= 630)
    await page.locator('[data-option=jade]').click()
    await page.locator('.director[data-appearance=jade]').waitFor()
    const nav = await page.locator('.top nav').boundingBox()
    const message = await page.locator('.conflict > span').boundingBox()
    assert(nav.x + nav.width <= message.x, '宽窗侧栏不能压住冲突提示文字')
  } finally {
    await page.locator(`[data-option="${appearance}"]`).click()
    await page.locator(`.director[data-appearance="${appearance}"]`).waitFor()
    await window.evaluate((win, previous) => win.setContentSize(...previous), size)
    await window.dispose()
  }
  await click('返回')
  await page.getByRole('alertdialog').getByRole('button', { name: '放弃输入' }).click()
  await field.waitFor({ state: 'detached' })
}

export async function windows(a) {
  const { app, w, call, log } = a
  await w.getByRole('button', { name: '赛事管理', exact: true }).click()
  await w.getByRole('button', { name: '独立编辑窗口' }).click()
  const editor = await until(() => app.windows().find((p) => p.url().includes('editor=1')), '独立编辑')
  editor.setDefaultTimeout(8000)
  const stage = (page) => page.getByLabel('比赛阶段', { exact: true })
  await stage(editor).waitFor()
  await stage(w).waitFor()
  await editor.getByLabel('开赛时间', { exact: true }).fill('16:02')
  await stage(w).fill('第一阶段')
  const read = async () => {
    const {
      studio: {
        book: {
          events: [event],
        },
      },
    } = await call('studio')
    return event.matches.find((item) => item.id === event.currentId)
  }
  await until(async () => {
    const current = await read()
    return current.stage === '第一阶段' && current.time === '16:02'
  }, '合并编辑')
  await w.getByRole('button', { name: '撤销编辑' }).click()
  await until(async () => {
    const current = await read()
    return current.stage !== '第一阶段' && current.time === '16:02'
  }, '撤销只改本人字段')
  await until(async () => (await stage(editor).inputValue()) === (await stage(w).inputValue()), '双窗口读回')
  await Promise.all([stage(editor).fill('编辑窗口的值'), stage(w).fill('主窗口的值')])
  const conflicted = await until(async () => {
    for (const candidate of [w, editor]) if (await candidate.locator('.conflict').isVisible()) return candidate
  }, '同字段冲突')
  const intended = await stage(conflicted).inputValue()
  const decision = conflicted.getByRole('alertdialog')
  await conflicted.getByText('载入最新草稿').click()
  await decision.getByRole('button', { name: '取消' }).click()
  assert.equal(await stage(conflicted).inputValue(), intended)
  await editDuringReload(app, conflicted)
  assert.equal(await stage(conflicted).inputValue(), intended)
  const beforeExit = (await a.monitor()).live
  await w.evaluate(() => window.director.command('quit'))
  await w.getByRole('alertdialog').getByRole('button', { name: '退出导播台' }).click()
  await decision.getByText('暂未退出').waitFor()
  await decision.getByRole('button', { name: '知道了' }).click()
  assert.equal(await stage(conflicted).inputValue(), intended)
  assert.deepEqual((await a.monitor()).live, beforeExit)
  await conflicted.getByText('保留本窗口的冲突字段').click()
  await decision.getByRole('button', { name: '保留并合并' }).click()
  await until(async () => (await read()).stage === intended, '人工确认冲突')
  const editorHidden = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().includes('editor=1'))
    win.close()
    return !win.isDestroyed() && !win.isVisible()
  })
  assert(editorHidden)
  await w.getByRole('button', { name: '直播台', exact: true }).click()
  await log('windows', { fieldMerge: true, undo: true, conflict: true, editDuringReload: true, exitBlocked: true, closeToTray: true })
}

export async function shortcuts(a) {
  const { w, origin, log } = a
  const command = (key, value) =>
    w.evaluate(({ key, value }) => window.director.command(key, value), { key, value })
  const settings = {
    enabled: true,
    external: true,
    startAtLogin: false,
    keys: { mute: 'Ctrl+Alt+Shift+F23', stop: 'Ctrl+Alt+Shift+F23' },
  }
  try {
    const saved = await command('settings', { base: await command('info'), edit: settings })
    assert(saved.conflicts.length >= 1)
    await command('rotateKey')
    const key = await command('showKey')
    assert(key.length >= 32)
    const trigger = async (secret) =>
      (
        await fetch(origin + '/api/trigger', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + secret },
          body: JSON.stringify({ action: 'hide' }),
        })
      ).status
    await until(async () => (await trigger(key)) === 200, '本机触发密钥')
    await command('rotateKey')
    await until(async () => (await trigger(key)) === 403, '旧密钥失效')
    await log('keys', { conflict: true, rotation: true })
  } finally {
    await command('settings', {
      base: await command('info'), edit: { enabled: false, external: false, startAtLogin: false, keys: {} },
    })
  }
}

export async function tray(a) {
  const { app, log, metrics } = a
  await app.evaluate(({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) win.close()
  })
  await metrics()
  await sleep(3000)
  assert(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().every((w) => !w.isVisible())))
  await log('tray', {
    ...(await metrics()),
    windows: await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
  })
}
