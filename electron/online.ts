import { BrowserView, BrowserWindow, ipcMain } from 'electron'

type OnlineStyle = { color: string; backgroundColor: string; fontSize: number; lineHeight: number; opacity: number }
const defaultStyle: OnlineStyle = { color: '#8a8f98', backgroundColor: 'transparent', fontSize: 14, lineHeight: 1.55, opacity: 0.92 }

// Keep the site's font intact. Some sites render characters through a custom font.
const inspectPage = `(() => {
  const selectors = ['.muye-reader-content', '.read-content', '.chapter-content', '#chaptercontent', '#content', 'article'];
  const content = selectors.map(s => document.querySelector(s)).find(el => el && el.textContent.trim().length > 80);
  document.querySelectorAll('[data-loaf-content]').forEach(el => el.removeAttribute('data-loaf-content'));
  if (content) {
    content.setAttribute('data-loaf-content', '');
    if (!content.dataset.loafBookmark) {
      content.dataset.loafBookmark = 'true';
      const key = 'loaf_scroll_' + location.pathname;
      let timer;
      content.addEventListener('scroll', () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          try { localStorage.setItem(key, String(content.scrollTop)); } catch {}
        }, 150);
      });
    }
  }
  const links = Array.from(document.querySelectorAll('a[href]'));
  const find = pattern => links.find(el => pattern.test(el.textContent.trim()))?.href || '';
  const chapter = /(^|\\.)fanqienovel.com$/.test(location.hostname) ? window.__INITIAL_STATE__?.reader?.chapterData : null;
  const chapterUrl = id => /^\\d+$/.test(id || '') ? 'https://fanqienovel.com/reader/' + id : '';
  return { canRead: !!content,
    previous: chapterUrl(chapter?.preItemId) || find(/^(?:上一章|上一节|上章|上一页)$/),
    next: chapterUrl(chapter?.nextItemId) || find(/^(?:下一章|下一节|下章|下一页)$/),
    notice: chapter?.isChapterLock ? '当前章节仅展示网站提供的试读内容，请返回原网页查看登录或阅读要求' : '',
  };
})()`

function safeUrl(value: string) {
  const url = new URL(value)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('请输入 http 或 https 网页地址')
  return url.href
}

export function registerOnlineReader(getWindow: () => BrowserWindow | null) {
  let view: BrowserView | undefined
  let style = defaultStyle
  let reading = false
  let cssKey: string | undefined
  let generation = 0
  let details = { canRead: false, previous: '', next: '', notice: '' }
  let pageError = ''
  let boundsWindow: BrowserWindow | undefined
  const sendState = () => {
    if (!view || view.webContents.isDestroyed()) return
    getWindow()?.webContents.send('online-state', {
      url: view.webContents.getURL(), title: view.webContents.getTitle(),
      loading: view.webContents.isLoading(), reading, ...details, error: pageError,
    })
  }
  const resize = () => {
    const win = getWindow()
    if (!view || !win) return
    const [width, height] = win.getContentSize()
    view.setBounds({ x: 0, y: 108, width, height: Math.max(1, height - 150) })
  }
  const applyStyle = async () => {
    const active = view
    if (!active) return
    const token = ++generation
    if (cssKey) await active.webContents.removeInsertedCSS(cssKey).catch(() => {})
    cssKey = undefined
    if (!reading || !details.canRead || active !== view) return
    const css = `
      html:root, html:root body { background: ${style.backgroundColor} !important; overflow: hidden !important; }
      body * { visibility: hidden !important; background-color: transparent !important; }
      [data-loaf-content], [data-loaf-content] * { visibility: visible !important; }
      [data-loaf-content] {
        position: fixed !important; inset: 16px 22px !important; margin: 0 !important;
        width: auto !important; height: auto !important; max-width: none !important;
        padding: 0 !important; overflow: auto !important; z-index: 2147483647 !important;
        background: transparent !important; color: ${style.color} !important;
        font-size: ${style.fontSize}px !important; line-height: ${style.lineHeight} !important;
        opacity: ${style.opacity} !important; scrollbar-width: none;
      }
      [data-loaf-content] * {
        color: inherit !important; background: transparent !important;
        font-size: inherit !important; line-height: inherit !important;
      }
      [data-loaf-content]::-webkit-scrollbar { display: none !important; }
    `
    const key = await active.webContents.insertCSS(css)
    if (token === generation && active === view) {
      cssKey = key
      await active.webContents.executeJavaScript(`(() => {
        const el = document.querySelector('[data-loaf-content]');
        if (el && !el.dataset.loafRestored) {
          el.dataset.loafRestored = 'true';
          try { el.scrollTop = Number(localStorage.getItem('loaf_scroll_' + location.pathname)) || 0; } catch {}
        }
        if (el) { el.tabIndex = 0; el.focus({ preventScroll: true }); }
      })()`)
    }
    else await active.webContents.removeInsertedCSS(key).catch(() => {})
  }
  const refresh = async () => {
    const active = view
    if (!active) return
    try {
      const result = await active.webContents.executeJavaScript(inspectPage)
      if (view !== active) return
      details = result
      await applyStyle()
      sendState()
    } catch { /* A new navigation can destroy the previous document. */ }
  }
  const close = () => {
    generation++
    if (view) {
      getWindow()?.removeBrowserView(view)
      view.webContents.close()
      view = undefined
    }
    boundsWindow?.removeListener('resize', resize)
    boundsWindow = undefined
    cssKey = undefined
  }
  const create = () => {
    if (view) return view
    const win = getWindow()
    if (!win) throw new Error('阅读窗口已关闭')
    view = new BrowserView({ webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      partition: 'persist:online-books',
    } })
    view.setBackgroundColor('#00000000')
    win.addBrowserView(view)
    boundsWindow = win
    win.on('resize', resize)
    win.once('closed', close)
    resize()
    const contents = view.webContents
    contents.setWindowOpenHandler(({ url }) => {
      try { void contents.loadURL(safeUrl(url)).catch(() => {}) } catch { /* Unsupported page action. */ }
      return { action: 'deny' }
    })
    contents.on('will-navigate', (event, url) => {
      try { safeUrl(url) } catch { event.preventDefault() }
    })
    contents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
    contents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
      if (!mainFrame) return
      pageError = ''
      details = { canRead: false, previous: '', next: '', notice: '' }
      if (!inPlace) cssKey = undefined
      sendState()
    })
    contents.on('did-stop-loading', () => { void refresh() })
    contents.on('did-navigate-in-page', () => { void refresh() })
    contents.on('page-title-updated', sendState)
    contents.on('did-fail-load', (_event, code, description, _url, mainFrame) => {
      if (!mainFrame || code === -3) return
      pageError = `网页加载失败（${description}），请检查网络后重试`
      sendState()
    })
    return view
  }
  ipcMain.handle('online-open', async (_event, url: string, newStyle: OnlineStyle) => {
    try {
      const target = safeUrl(url)
      style = { ...defaultStyle, ...newStyle }
      reading = /\/reader\/\d+/.test(target)
      await create().webContents.loadURL(target)
      await refresh()
      return { success: true }
    } catch (error) { return { success: false, error: (error as Error).message } }
  })
  ipcMain.handle('online-action', async (_event, action: string) => {
    if (!view) return
    try {
      const contents = view.webContents
      if (action === 'close') close()
      else if (action === 'read') {
        await refresh()
        if (!details.canRead) throw new Error('请先打开具体章节；页面加载完成后再试')
        reading = true
        await applyStyle()
      } else if (action === 'browse') {
        reading = false
        await applyStyle()
      } else if (action === 'reload') contents.reload()
      else if (action === 'back' && contents.canGoBack()) contents.goBack()
      else if (action === 'previous' || action === 'next') {
        const url = details[action]
        if (!url) throw new Error(action === 'next' ? '未找到下一章链接' : '未找到上一章链接')
        await contents.loadURL(safeUrl(url))
      }
      sendState()
      return { success: true }
    } catch (error) { return { success: false, error: (error as Error).message } }
  })
}
