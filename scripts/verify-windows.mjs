import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { until } from './desktop-harness.mjs'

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
  conflicted.once('dialog', (d) => d.accept())
  await conflicted.getByText('保留本窗口的冲突字段').click()
  await until(async () => (await read()).stage === intended, '人工确认冲突')
  const editorHidden = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().includes('editor=1'))
    win.close()
    return !win.isDestroyed() && !win.isVisible()
  })
  assert(editorHidden)
  await w.getByRole('button', { name: '直播台', exact: true }).click()
  await log('windows', { fieldMerge: true, undo: true, conflict: true, closeToTray: true })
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
    const saved = await command('settings', settings)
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
    await command('settings', { enabled: false, external: false, startAtLogin: false, keys: {} })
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
