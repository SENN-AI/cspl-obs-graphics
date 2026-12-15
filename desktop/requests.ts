import { ipcMain, type BrowserWindow, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import type { DesktopRequest } from '../src/shared/desktop'

type Request = {
  owner: WebContents
  action: DesktopRequest
  shortcut: boolean
  finish: (ok: boolean) => void
}

const ready = new WeakSet<WebContents>()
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
  ready.add(owner)
  for (const [uid, job] of pending) {
    if (job.owner === owner) owner.send('request', uid, job.action)
  }
})

ipcMain.on('completed', (event, id, ok) => {
  const job = pending.get(id)
  if (job?.owner === event.sender && event.senderFrame === event.sender.mainFrame) job.finish(ok === true)
})

export function interruptShortcuts(win?: BrowserWindow) {
  if (!win || win.isDestroyed()) return
  const owner = win.webContents
  // A just-created main window may still be loading, with shortcuts queued for delivery.
  for (const job of pending.values()) if (job.owner === owner && job.shortcut) job.finish(true)
  if (ready.has(owner)) owner.send('request', '', 'dismiss')
}

export function request(win: BrowserWindow | undefined, action: DesktopRequest, shortcut = false) {
  if (!win || win.isDestroyed()) return Promise.resolve(false)
  const owner = win.webContents
  return new Promise<boolean>((resolve) => {
    const uid = randomUUID()
    function finish(ok: boolean) {
      clearTimeout(timer)
      pending.delete(uid)
      resolve(ok)
    }
    const timer = typeof action === 'string' ? setTimeout(() => finish(false), 7000) : undefined
    pending.set(uid, { owner, action, shortcut, finish })
    if (ready.has(owner)) owner.send('request', uid, action)
  })
}
