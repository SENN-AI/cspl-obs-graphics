import { contextBridge, ipcRenderer } from 'electron'
contextBridge.exposeInMainWorld('director', {
  command: (key: string, value?: unknown) => ipcRenderer.invoke('director', key, value),
  onRequest: (fn: (command: string) => Promise<void>) => {
    const receive = async (_event: Electron.IpcRendererEvent, id: string, key: string) => {
      try {
        await fn(key)
        ipcRenderer.send('completed', id, true)
      } catch {
        ipcRenderer.send('completed', id, false)
      }
    }
    ipcRenderer.on('request', receive)
    return () => ipcRenderer.removeListener('request', receive)
  },
})
