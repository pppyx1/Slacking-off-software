export type OnlineStyle = { color: string; backgroundColor: string; fontSize: number; lineHeight: number; opacity: number }
export type OnlineState = { url: string; title: string; loading: boolean; reading: boolean; canRead: boolean; previous: string; next: string; error: string; notice: string }
export interface ElectronAPI {
  openOnline: (url: string, style: OnlineStyle) => Promise<{ success: boolean; error?: string }>
  onlineAction: (action: string) => Promise<{ success: boolean; error?: string } | undefined>
  onOnlineState: (callback: (state: OnlineState) => void) => () => void
  readFile: (path: string) => Promise<{ success: boolean; data?: string; error?: string }>
  openFileDialog: () => Promise<{ canceled: boolean; filePath?: string; content?: string; error?: string }>
  openDirectoryDialog: () => Promise<{ canceled: boolean; fileList?: string[]; error?: string }>
  setAlwaysOnTop: (flag: boolean) => Promise<void>
  setIgnoreMouseEvents: (flag: boolean) => Promise<boolean>
  onIgnoreMouseEventsChanged: (callback: (flag: boolean) => void) => () => void
}

declare global {
  interface Window {
    electronAPI: ElectronAPI
  }
}
