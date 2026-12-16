import { app, BrowserWindow, globalShortcut, ipcMain, Menu, session, Tray, utilityProcess } from 'electron'
import fs from 'node:fs'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { logEvent } from './storage'
import { preferences } from './settings'
import { exportPng } from './capture'
import { acceptsShortcuts, controlsLoaded, interruptShortcuts, request, watchRequests } from './requests'
import { showFailure } from './failure'
import { remoteIdentity } from './remote-identity'
import type { Question } from '../src/shared/desktop'

const isolated = process.env.CSPL_INSTALL_ROOT
const profile = isolated
  ? path.resolve(isolated) + '.profile'
  : path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'CSPL-Director')
app.setPath('userData', profile)
app.setAppUserModelId('org.cspl.director')
const port = Number(process.env.PORT || 3190)
const origin = 'http://127.0.0.1:' + port
const token = randomBytes(32).toString('hex')
const icon = path.join(__dirname, 'icon.ico')
const quiet = !!isolated && process.env.CSPL_ACCEPTANCE === '1'
let main: BrowserWindow | undefined
let editor: BrowserWindow | undefined
let mini: BrowserWindow | undefined
let tray: Tray
let quitting = false
let stopping = false
let service: Electron.UtilityProcess | undefined
let prefs: ReturnType<typeof preferences>
const sleeping = new Map<'main' | 'editor', string>()
const sleepTimers = new Map<BrowserWindow, ReturnType<typeof setTimeout>>()

function log(key: string, params: Record<string, string | number | boolean> = {}) {
  logEvent(prefs.logDir, key, params)
}
function openWindow(small: boolean, editing = false, background = false) {
  const old = small ? mini : editing ? editor : main
  if (old && !old.isDestroyed()) {
    clearTimeout(sleepTimers.get(old))
    sleepTimers.delete(old)
    if (old.isMinimized()) old.restore()
    if (!quiet) {
      old.show()
      old.focus()
    }
    return old
  }
  const role = editing ? 'editor' : 'main'
  const win = new BrowserWindow({
    width: small ? 364 : 1320,
    height: small ? 370 : 820,
    minWidth: small ? 305 : 690,
    minHeight: small ? 300 : 480,
    title: small ? 'CSPL · 迷你台' : 'CSPL 导播台',
    show: false,
    alwaysOnTop: small,
    icon,
    backgroundColor: '#101010',
    autoHideMenuBar: true,
    webPreferences: {
      additionalArguments: !small && sleeping.has(role) ? ['--senn-resume'] : [],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: !quiet,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  })
  if (small) mini = win
  else if (editing) editor = win
  else main = win
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.setAudioMuted(true)
  watchRequests(win)
  win.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    win.hide()
    clearTimeout(sleepTimers.get(win))
    const timer = setTimeout(async () => {
      if (win.isDestroyed() || stopping || quitting || win.isVisible()) return
      let session: string | undefined
      const canSleep = await request(win, 'sleep', (data) => { session = data })
      if (
        !canSleep ||
        win.isDestroyed() ||
        win.isVisible() ||
        sleepTimers.get(win) !== timer ||
        stopping ||
        quitting
      )
        return
      if (win === main && prefs.info().enabled) return
      if (!small && session) sleeping.set(role, session)
      win.destroy()
    }, 1400)
    sleepTimers.set(win, timer)
  })
  win.on('closed', () => {
    clearTimeout(sleepTimers.get(win))
    sleepTimers.delete(win)
    if (win === mini) mini = undefined
    if (win === editor) editor = undefined
    if (win === main) main = undefined
  })
  win.once('ready-to-show', () => {
    if (!quiet && !background) win.show()
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    log('renderer.gone', { reason: details.reason, mini: small })
    if (!quitting && !win.isDestroyed())
      setTimeout(() => {
        if (quitting || win.isDestroyed()) return
        const reopen = win.isVisible() || (!small && !editing)
        win.destroy()
        if (small) mini = undefined
        else if (editing) editor = undefined
        else main = undefined
        if (reopen || quiet) openWindow(small, editing)
      }, 300)
  })
  void win.loadURL(origin + '/studio' + (small ? '?mini=1' : editing ? '?editor=1' : ''))
  return win
}

async function post(route: string, body: unknown, onConflict?: (code: string) => void) {
  const response = await fetch(origin + '/api/' + route, {
    method: 'POST',
    headers: { 'x-cspl-token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(4000),
  })
  if (response.status === 409 && onConflict) return onConflict((await response.json()).code)
  if (!response.ok) throw Error('本机服务未能完成请求')
}
function trigger(action: string) {
  if (action === 'emergency') {
    void post('action', { action }).catch(() => openWindow(false))
    for (const win of [main, editor, mini]) interruptShortcuts(win)
    return
  }
  const uncertain = () => request(openWindow(false), 'shortcut-uncertain')
  // Never queue a broadcast command for a snapshot that hasn't been loaded yet.
  if (!acceptsShortcuts(main)) {
    if (['hide', 'stop', 'mute'].includes(action)) {
      void post('action', { action, payload: { immediateOnly: true } }, (code) => {
        if (code === 'ACTION_BUSY') void request(openWindow(false), 'shortcut-busy')
        else if (code === 'REMAPPED') void request(openWindow(false), 'shortcut-remapped')
        else void uncertain()
      }).catch(uncertain)
    } else void request(openWindow(false), 'shortcut-unavailable')
    return
  }
  void request(main, action).then((ok) => {
    if (!ok) void uncertain()
  })
}
async function quit(owner?: BrowserWindow, interactive = true) {
  if (stopping || quitting) return
  stopping = true
  try {
    let discardBp = false
    if (interactive) {
      const pending = await Promise.all(
        [main, editor].map((win) => win && !win.isDestroyed() && request(win, 'prepare-exit')),
      )
      discardBp = pending.includes(true)
      const notice = '将先保存草稿，再隐藏画面、停止声音并关闭本地服务。'
      const accepted = await request(owner ?? openWindow(false), {
        title: discardBp ? '放弃未导入的 BP 并退出？' : '退出导播台？',
        message: discardBp
          ? ['场次编辑框中还有未导入的 BP，退出会清空这些输入。取消后可回到赛事管理继续核对。', notice]
          : notice,
        action: discardBp ? '放弃输入并退出' : '退出导播台',
        danger: true,
      })
      if (!accepted) return
    }
    for (const win of [main, editor]) {
      if (!win || win.isDestroyed() || (await request(win, discardBp ? 'flush-exit' : 'flush'))) continue
      log('desktop.exit-blocked', { editor: win === editor, interactive })
      if (interactive)
        await request(openWindow(false, win === editor), {
          title: '暂未退出',
          message: '当前窗口仍有未保存内容或上传任务。请先处理，再退出导播台。',
        })
      return
    }
    await post('remote', { action: 'disable' })
    await post('action', { action: 'emergency' })
    await post('service/stop', {})
    quitting = true
    log('desktop.exit')
    setTimeout(() => app.quit(), 300)
  } catch (error) {
    log('desktop.exit-error', { interactive })
    if (interactive)
      await request(openWindow(false), { title: '暂未退出', message: (error as Error).message })
  } finally {
    stopping = false
  }
}
let credentialQueue = Promise.resolve()
function serializeCredentials<T>(operation: () => Promise<T>): Promise<T> {
  const task = credentialQueue.then(operation)
  credentialQueue = task.then(
    () => undefined,
    () => undefined,
  )
  return task
}
async function syncCredentials(child: Electron.UtilityProcess | undefined) {
  const credentials = await prefs.secrets()
  if (child && service === child) child.postMessage(credentials)
}
function failStudio(title: string, message: string) {
  if (quitting) return
  quitting = true
  globalShortcut.unregisterAll()
  tray?.destroy()
  editor?.destroy()
  mini?.destroy()
  showFailure(main, title, message, icon, quiet)
}

function launch() {
  const child = utilityProcess.fork(path.join(app.getAppPath(), 'server', 'index.mjs'), [], {
    env: {
      ...process.env,
      CSPL_INSTALL_ROOT: prefs.root,
      PORT: String(port),
      CSPL_DESKTOP_TOKEN: token,
      CSPL_TEST_LEGACY: '0',
    },
    stdio: 'pipe',
    serviceName: 'CSPL 本地播出',
  })
  let ready = false
  service = child
  child.on('message', async (message) => {
    if (message?.type === 'remote-identity') {
      const result = await serializeCredentials(() =>
        remoteIdentity(profile, message.suffix, message.cert),
      ).catch(() => null)
      if (service === child) child.postMessage({ type: message.type, id: message.id, result })
      return
    }
    if (message?.type === 'ready') {
      try {
        prefs.activate()
      } catch {
        child.kill()
        return
      }
      ready = true
      await serializeCredentials(() => syncCredentials(child))
      if (service !== child) return
      log('service.ready')
      openWindow(false)
      prefs.bind(trigger)
    }
    if (message?.type === 'audit' && /^[\w.-]{1,40}$/.test(message.event)) {
      // Stop commands can also come from another window while the main window is waking up.
      if (message.event === 'emergency' && message.ok)
        for (const win of [main, editor, mini]) interruptShortcuts(win)
      log(message.event, { ok: !!message.ok, ms: Number(message.ms) || 0 })
    }
  })
  child.stdout?.on('data', (data) => {
    if (quiet) console.log(data.toString())
  })
  child.stderr?.on('data', (data) => {
    log('service.stderr')
    if (!app.isPackaged || quiet) console.error(data.toString())
  })
  child.on('exit', (code) => {
    if (service === child) service = undefined
    if (quitting) return
    if (!ready && prefs.fallback()) {
      log('migration.reverted')
      launch()
      return
    }
    log('service.exit', { code })
    failStudio('本地服务已停止', '请检查资料目录和端口 ' + port + '，确认 OBS 状态后重新启动。')
  })
}

async function boot() {
  prefs = preferences(profile, isolated)
  await prefs.prepare()
  fs.mkdirSync(prefs.root, { recursive: true })
  log('desktop.start')
  Menu.setApplicationMenu(null)
  session.defaultSession.setPermissionRequestHandler((_web, _permission, answer) => answer(false))
  session.defaultSession.webRequest.onBeforeSendHeaders((details, done) => {
    if (new URL(details.url).origin === origin) details.requestHeaders['x-cspl-token'] = token
    done({ requestHeaders: details.requestHeaders })
  })
  tray = new Tray(icon)
  tray.setToolTip('CSPL 导播台')
  tray.on('double-click', () => openWindow(false))
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开导播台', click: () => openWindow(false) },
      { label: '迷你台', click: () => openWindow(true) },
      { type: 'separator' },
      { label: '紧急停止 CSPL', click: () => trigger('emergency') },
      { label: '退出导播台', click: () => void quit() },
    ]),
  )
  ipcMain.handle('director', async (event, key: string, value: unknown) => {
    const owner = [main, mini, editor].find(
      (win) => win && !win.isDestroyed() && win.webContents === event.sender,
    )
    if (quitting || !owner || event.senderFrame !== event.sender.mainFrame) throw Error('操作来源无效')
    const ask = (question: Question) => request(owner, question)
    const role = owner === editor ? 'editor' : 'main'
    if (key === 'resume' && owner !== mini) return sleeping.get(role)
    if (key === 'controls-loaded') {
      if (owner !== mini) sleeping.delete(role)
      controlsLoaded(owner.webContents)
      return
    }
    if (key === 'appearance') {
      const appearance = await prefs.command(key, value, ask)
      for (const win of [main, editor, mini]) {
        if (win && !win.isDestroyed()) win.webContents.send('appearance', appearance)
      }
      return appearance
    }
    if (key === 'editor') {
      openWindow(false, true)
      return
    }
    if (key === 'mini') {
      openWindow(true)
      return
    }
    if (key === 'main') {
      openWindow(false)
      return
    }
    if (key === 'pin') {
      mini?.setAlwaysOnTop(!!value)
      return
    }
    if (key === 'quit') {
      void quit(owner)
      return
    }
    if (key === 'export')
      return exportPng(
        origin,
        prefs.root,
        typeof value === 'string' && /^draft-[a-z]+$/.test(value) ? value : 'live',
      )
    if (!['settings', 'password', 'rotateKey', 'showKey', 'info'].includes(key))
      return prefs.command(key, value, ask)
    return serializeCredentials(async () => {
      const result = await prefs.command(key, value, ask)
      if (key === 'showKey' || key === 'info') return result
      if (key === 'settings') {
        if (prefs.info().enabled && !main) openWindow(false, false, true)
        prefs.bind(trigger)
      }
      await syncCredentials(service)
      for (const win of [main, editor, mini]) {
        if (win && win !== owner && !win.isDestroyed()) win.webContents.send('settings-changed')
      }
      return prefs.info()
    })
  })
  launch()
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('window-all-closed', () => {})
  app.on('second-instance', () => {
    if (service && !quitting) openWindow(false)
  })
  app.on('before-quit', (event) => {
    if (!quitting && service) {
      event.preventDefault()
      void quit(undefined, !quiet)
    }
  })
  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    service?.kill()
    tray?.destroy()
  })
  void app
    .whenReady()
    .then(boot)
    .catch((error) => {
      console.error(error)
      const message =
        error instanceof SyntaxError
          ? '无法读取本机配置或资料库。请保留原文件，检查资料完整性后重启。'
          : String(error)
      failStudio('启动失败', message)
    })
}
