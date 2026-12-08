import { app, BrowserWindow, globalShortcut, ipcMain, dialog } from 'electron'
import path from 'node:path'
import fs from 'node:fs/promises'
import os from 'node:os'
import { TextDecoder } from 'node:util'
import { registerOnlineReader } from './online'

// 解决 Windows 缓存权限问题：将 UserData 设置到临时目录（仅开发环境或为了避开权限问题）
// 注意：这会重置应用状态（如 localStorage）
const userDataPath = path.join(os.tmpdir(), 'loaf-reader-user-data')
app.setPath('userData', userDataPath)

// The built directory structure
//
// ├─┬─ dist
// │ └── index.html
// ├── dist-electron
// │ ├── main.js
// │ └── preload.js
// 
const rendererDir = path.join(__dirname, '../dist')
const visibilityShortcut = 'Ctrl+R'

let win: BrowserWindow | null
// 🚧 Use ['ENV_NAME'] avoid vite:define plugin - Vite@2.x
const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']

async function readTextFile(filePath: string) {
  const bytes = await fs.readFile(filePath)
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le', { fatal: true }).decode(bytes)
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be', { fatal: true }).decode(bytes)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('gb18030', { fatal: true }).decode(bytes)
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 800,
    height: 600,
    frame: false, // 无边框
    transparent: true, // 透明背景
    alwaysOnTop: true, // 窗口置顶
    hasShadow: false, // 去除阴影
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  })

  // 确保窗口置顶级别为最高 (screen-saver 级别在 Windows 上通常能覆盖任务栏和其他置顶窗口)
  win.setAlwaysOnTop(true, 'screen-saver')

  win.on('closed', () => { win = null })

  if (VITE_DEV_SERVER_URL) {
    win.loadURL(VITE_DEV_SERVER_URL)
  } else {
    win.loadFile(path.join(rendererDir, 'index.html'))
  }
}

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
    win = null
  }
})

app.on('activate', () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})

// 禁用 GPU 磁盘缓存以避免权限错误
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache')

app.whenReady().then(() => {
  registerOnlineReader(() => win)
  createWindow()

  const visibilityShortcutRegistered = globalShortcut.register(visibilityShortcut, () => {
    if (win) {
      if (win.isVisible()) {
        win.hide()
      } else {
        win.show()
      }
    }
  })

  // 注册鼠标穿透切换键 Alt+Shift+X
  let isIgnoreMouseEvents = false
  const applyClickThrough = (flag: boolean) => {
    if (!win) return false
    win.setIgnoreMouseEvents(flag, { forward: true })
    isIgnoreMouseEvents = flag
    win.webContents.send('ignore-mouse-events-changed', flag)
    return true
  }
  const clickThroughShortcut = globalShortcut.register('Alt+Shift+X', () => {
    applyClickThrough(!isIgnoreMouseEvents)
  })

  if (!visibilityShortcutRegistered) {
    console.warn(`Could not register global shortcut: ${visibilityShortcut}`)
  } else {
    console.log(`Registered global shortcut: ${visibilityShortcut}`)
  }

  // 注册文件读取 IPC
  ipcMain.handle('read-file', async (_event, filePath: string) => {
    try {
      const content = await readTextFile(filePath)
      return { success: true, data: content }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  })

  // 注册打开文件对话框 IPC
  ipcMain.handle('open-file-dialog', async () => {
    if (!win) return { canceled: true }
    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [
        { name: 'Text Files', extensions: ['txt'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    })
    
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true }
    }

    // 直接读取选中文件的内容
    const filePath = result.filePaths[0]
    try {
      const content = await readTextFile(filePath)
      return { canceled: false, filePath, content }
    } catch (error) {
      return { canceled: false, error: (error as Error).message }
    }
  })

  // 注册目录选择 IPC (用于章节功能)
  ipcMain.handle('open-directory-dialog', async () => {
    if (!win) return { canceled: true }
    const result = await dialog.showOpenDialog(win, {
      properties: ['openDirectory']
    })
    
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true }
    }

    const dirPath = result.filePaths[0]
    try {
      const entries = await fs.readdir(dirPath, { withFileTypes: true })
      // 过滤 txt 文件并进行自然排序 (1.txt, 2.txt, 10.txt)
      const txtFiles = entries
        .filter(entry => (entry.isFile() || entry.isSymbolicLink()) && entry.name.toLowerCase().endsWith('.txt'))
        .map(entry => entry.name)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
        .map(file => path.join(dirPath, file))
      
      return { canceled: false, fileList: txtFiles }
    } catch (error) {
      return { canceled: false, error: (error as Error).message }
    }
  })

  // 窗口置顶 IPC
  ipcMain.handle('set-always-on-top', (_event, flag: boolean) => {
    if (win) {
      if (flag) {
        win.setAlwaysOnTop(true, 'screen-saver')
      } else {
        win.setAlwaysOnTop(false)
      }
    }
  })

  // 鼠标穿透 IPC (从渲染进程调用)
  ipcMain.handle('set-ignore-mouse-events', (_event, flag: boolean) => {
    return (!flag || clickThroughShortcut) && applyClickThrough(flag)
  })
})

app.on('will-quit', () => {
  // 注销所有快捷键
  globalShortcut.unregisterAll()
})
