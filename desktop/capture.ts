import { BrowserWindow } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'

export async function exportPng(origin: string, root: string, mode: string) {
  const win = new BrowserWindow({
    show: false,
    width: 1920,
    height: 1080,
    useContentSize: true,
    enableLargerThanScreen: true,
    frame: false,
    webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false, offscreen: true },
  })
  try {
    win.webContents.setAudioMuted(true)
    await win.loadURL(origin + '/studio?capture=' + encodeURIComponent(mode))
    await win.webContents.executeJavaScript('window.imageReady')
    const image = await win.webContents.capturePage()
    if (image.isEmpty()) throw Error('捕获画面为空')
    const filename = 'CSPL-' + mode + '-' + Date.now() + '.png'
    const size = image.getSize()
    const png =
      size.width === 1920 && size.height === 1080
        ? image.toPNG({ scaleFactor: 1 })
        : image.resize({ width: 1920, height: 1080, quality: 'best' }).toPNG({ scaleFactor: 1 })
    await fs.writeFile(path.join(root, 'exports', filename), png, { flag: 'wx' })
    return filename
  } finally {
    win.destroy()
  }
}
