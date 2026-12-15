import { ipcMain, type BrowserWindow, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import type { DesktopRequest } from '../src/shared/desktop'

type Request = {
  owner: WebContents
  action: DesktopRequest
  finish: (ok: boolean, session?: string) => void
}

const ready = new WeakMap<WebContents, 'listening' | 'loaded'>()
const pending = new Map<string, Request>()

export function watchRequests(win: BrowserWindow) {
  const owner = win.webContents
  function clear() {
    ready.delete(owner)
    for (const job of pending.values()) if (job.owner === owner) job.finish(false)
  }
  owner.on('did-start-navigation', ({ isSameDocument, isMainFrame }) => {
    if (isMainFrame && !isSameDocument && ready.has(owner)) clear()
  })
  owner.on('render-process-gone', clear)
  owner.on('destroyed', clear)
  win.on('close', () => {
    for (const job of pending.values()) {
      if (job.owner === owner && typeof job.action !== 'string') job.finish(false)
    }
    if (ready.has(owner)) owner.send('request', '', 'dismiss')
  })
}

ipcMain.on('listening', (event) => {
  const owner = event.sender
  if (event.senderFrame !== owner.mainFrame || ready.has(owner)) return
  ready.set(owner, 'listening')
  for (const [uid, job] of pending) {
    if (job.owner === owner) owner.send('request', uid, job.action)
  }
})

ipcMain.on('completed', (event, id, ok, session) => {
  const job = pending.get(id)
  if (job?.owner === event.sender && event.senderFrame === event.sender.mainFrame)
    job.finish(ok === true, session)
})

export function controlsLoaded(owner: WebContents) {
  if (ready.has(owner)) ready.set(owner, 'loaded')
}

export function acceptsShortcuts(win?: BrowserWindow) {
  return win && !win.isDestroyed() && ready.get(win.webContents) === 'loaded'
}

export function interruptShortcuts(win?: BrowserWindow) {
  if (win && !win.isDestroyed() && ready.has(win.webContents)) win.webContents.send('request', '', 'dismiss')
}

export function request(win: BrowserWindow | undefined, action: DesktopRequest, onSleep?: (session: string) => void) {
  if (!win || win.isDestroyed()) return Promise.resolve(false)
  const owner = win.webContents
  return new Promise<boolean>((resolve) => {
    const uid = randomUUID()
    function finish(ok: boolean, session?: string) {
      clearTimeout(timer)
      pending.delete(uid)
      if (ok && action === 'sleep' && typeof session === 'string') onSleep?.(session)
      resolve(ok)
    }
    const timer = typeof action === 'string' ? setTimeout(() => finish(false), 7000) : undefined
    pending.set(uid, { owner, action, finish })
    if (ready.has(owner)) owner.send('request', uid, action)
  })
}
