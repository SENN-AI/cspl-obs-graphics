import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopBridge, DesktopRequest } from '../src/shared/desktop'

const director: DesktopBridge = {
  command: (key, value) => ipcRenderer.invoke('director', key, value),
  onRequest: (fn) => {
    const receive = async (_event: Electron.IpcRendererEvent, id: string, key: DesktopRequest) => {
      try {
        const result = await fn(key)
        ipcRenderer.send('completed', id, result !== false)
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
