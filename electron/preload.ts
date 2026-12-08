import { ipcRenderer, contextBridge } from 'electron'

contextBridge.exposeInMainWorld('electronAPI', {
  openOnline: (url: string, style: unknown) => ipcRenderer.invoke('online-open', url, style),
  onlineAction: (action: string) => ipcRenderer.invoke('online-action', action),
  onOnlineState: (callback: (state: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: unknown) => callback(state)
    ipcRenderer.on('online-state', listener)
    return () => ipcRenderer.removeListener('online-state', listener)
  },
  readFile: (path: string) => ipcRenderer.invoke('read-file', path),
  openFileDialog: () => ipcRenderer.invoke('open-file-dialog'),
  openDirectoryDialog: () => ipcRenderer.invoke('open-directory-dialog'),
  setAlwaysOnTop: (flag: boolean) => ipcRenderer.invoke('set-always-on-top', flag),
  setIgnoreMouseEvents: (flag: boolean) => ipcRenderer.invoke('set-ignore-mouse-events', flag),
  onIgnoreMouseEventsChanged: (callback: (flag: boolean) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, flag: boolean) => callback(flag)
    ipcRenderer.on('ignore-mouse-events-changed', listener)
    return () => ipcRenderer.removeListener('ignore-mouse-events-changed', listener)
  },
})
