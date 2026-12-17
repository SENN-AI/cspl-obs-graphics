import { contextBridge, ipcRenderer } from 'electron'
import type { Appearance, DesktopBridge, DesktopRequest } from '../src/shared/desktop'

const director: DesktopBridge = {
  initialAppearance: process.argv.includes('--senn-appearance=light') ? 'light' : 'dark',
  resume: process.argv.includes('--senn-resume'),
  command: (key, value) => ipcRenderer.invoke('director', key, value),
  onSettings: (fn) => {
    const receive = () => fn()
    ipcRenderer.on('settings-changed', receive)
    return () => ipcRenderer.removeListener('settings-changed', receive)
  },
  onAppearance: (fn) => {
    const receive = (_event: Electron.IpcRendererEvent, value: Appearance) => fn(value)
    ipcRenderer.on('appearance', receive)
    return () => ipcRenderer.removeListener('appearance', receive)
  },
  onRequest: (fn) => {
    const receive = async (_event: Electron.IpcRendererEvent, id: string, key: DesktopRequest) => {
      try {
        const result = await fn(key)
        ipcRenderer.send('completed', id, result !== false, key === 'sleep' ? result : undefined)
      } catch {
        ipcRenderer.send('completed', id, false)
      }
    }
    ipcRenderer.on('request', receive)
    ipcRenderer.send('listening')
    return () => ipcRenderer.removeListener('request', receive)
  },
}
contextBridge.exposeInMainWorld('director', director)
