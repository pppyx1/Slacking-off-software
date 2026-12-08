import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { fitText } from './pagination'
import './reader.css'
import OnlineReader from './OnlineReader'

type Chapter = { title: string; offset: number }
type ContextMenuState = { x: number; y: number; visible: boolean }
type ReaderTheme = {
  id: string
  name: string
  color: string
  backgroundColor: string
  fontFamily: string
  fontSize: number
  lineHeight: number
  opacity: number
}

const DEFAULT_TEXT = `这里是摸鱼阅读器。

功能说明：
1. 拖入 TXT 文件，或右键打开本地文件
2. 按 Ctrl+R 隐藏/显示窗口
3. 按 Alt+Shift+X 切换鼠标穿透
4. 鼠标滚轮、方向键、PageUp/PageDown 翻页
5. 右键菜单可调整样式、打开目录和跳转章节
6. Ctrl+F 在线搜书，支持番茄小说和章节网址`

const SETTINGS_KEY = 'loaf_reader_settings_v2'

const THEMES: ReaderTheme[] = [
  { id: 'stealth', name: '隐身', color: '#8a8f98', backgroundColor: 'transparent', fontFamily: 'Consolas, "Cascadia Mono", "Microsoft YaHei", monospace', fontSize: 14, lineHeight: 1.55, opacity: 0.92 },
  { id: 'ide', name: 'IDE', color: '#6a9955', backgroundColor: 'rgba(30, 30, 30, 0.58)', fontFamily: 'Consolas, "Cascadia Code", "Microsoft YaHei", monospace', fontSize: 14, lineHeight: 1.55, opacity: 0.95 },
  { id: 'document', name: '文档', color: '#202124', backgroundColor: 'rgba(248, 249, 250, 0.86)', fontFamily: '"Microsoft YaHei", "Segoe UI", sans-serif', fontSize: 15, lineHeight: 1.75, opacity: 0.98 },
  { id: 'terminal', name: '日志', color: '#9cdcfe', backgroundColor: 'rgba(12, 12, 12, 0.72)', fontFamily: 'Consolas, "Cascadia Mono", monospace', fontSize: 13, lineHeight: 1.5, opacity: 0.96 },
]


type ReadingStyle = Omit<ReaderTheme, 'id' | 'name'>
type Book = { path: string; text: string; files: string[]; offset: number }

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const fileName = (path: string) => path.split(/[\\/]/).pop() || path
function lineStarts(text: string) {
  const starts = [0]
  let newline = text.indexOf('\n')
  while (newline !== -1) {
    starts.push(newline + 1)
    newline = text.indexOf('\n', newline + 1)
  }
  return starts
}

function getReadingStyle(): ReadingStyle {
  const { color, backgroundColor, fontFamily, fontSize, lineHeight, opacity } = THEMES[0]
  const defaults = { color, backgroundColor, fontFamily, fontSize, lineHeight, opacity }
  try {
    const value: Partial<ReadingStyle> = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') ?? {}
    return {
      color: typeof value.color === 'string' ? value.color : color,
      backgroundColor: typeof value.backgroundColor === 'string' ? value.backgroundColor : backgroundColor,
      fontFamily: typeof value.fontFamily === 'string' ? value.fontFamily : fontFamily,
      fontSize: typeof value.fontSize === 'number' ? clamp(value.fontSize, 10, 32) : fontSize,
      lineHeight: typeof value.lineHeight === 'number' ? clamp(value.lineHeight, 1.2, 2.2) : lineHeight,
      opacity: typeof value.opacity === 'number' ? clamp(value.opacity, 0.1, 1) : opacity,
    }
  } catch {
    return defaults
  }
}

function restoreOffset(path: string, text: string) {
  const savedOffset = Number(localStorage.getItem('offset_' + path) ?? NaN)
  if (Number.isSafeInteger(savedOffset) && savedOffset >= 0) {
    const offset = clamp(savedOffset, 0, Math.max(text.length - 1, 0))
    const code = text.charCodeAt(offset)
    return code >= 0xdc00 && code <= 0xdfff && offset > 0 ? offset - 1 : offset
  }
  const savedLine = Number(localStorage.getItem('progress_' + path))
  if (!Number.isSafeInteger(savedLine) || savedLine <= 0) return 0
  const starts = lineStarts(text)
  return starts[clamp(savedLine, 0, starts.length - 1)]
}

function App() {
  const [book, setBook] = useState<Book>({ path: '', text: DEFAULT_TEXT, files: [], offset: 0 })
  const { path: filePath, text, files: fileList, offset } = book
  const [style, setStyle] = useState(getReadingStyle)
  const { fontSize, color, backgroundColor, fontFamily, lineHeight, opacity } = style
  const [pageEnd, setPageEnd] = useState(0)
  const viewportRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLPreElement>(null)
  const latestOpen = useRef(0)
  const [contextMenu, setContextMenu] = useState<ContextMenuState>({ x: 0, y: 0, visible: false })
  const [alwaysOnTop, setAlwaysOnTop] = useState(true)
  const [isClickThrough, setIsClickThrough] = useState(false)
  const [showCatalog, setShowCatalog] = useState(false)
  const [showOnline, setShowOnline] = useState(false)
  const [isHovering, setIsHovering] = useState(false)
  const [statusMessage, setStatusMessage] = useState('拖入 TXT 文件或右键打开')
  const [fileError, setFileError] = useState('')
  const currentFileIndex = fileList.indexOf(filePath)

  const starts = useMemo(() => lineStarts(text), [text])
  let first = 0
  let last = starts.length
  while (last - first > 1) {
    const middle = Math.floor((first + last) / 2)
    if (starts[middle] <= offset) first = middle
    else last = middle
  }
  const currentLineIndex = first
  const chapters = useMemo<Chapter[]>(() => {
    const chapterPattern = /^(?:第[0-9０-９零〇一二三四五六七八九十百千万两]+[章回节卷部]|chapter\s+\d+|[0-9]+[.、]|[一二三四五六七八九十]+[、.])/i
    const result: Chapter[] = []
    starts.forEach((start, index) => {
      const title = text.slice(start, starts[index + 1]).trim()
      if (chapterPattern.test(title)) {
        result.push({ title: title.length > 28 ? title.slice(0, 28) + '…' : title, offset: start })
      }
    })
    return result
  }, [starts, text])
  const nextChapterIndex = chapters.findIndex((chapter) => chapter.offset > offset)
  const activeChapterIndex = nextChapterIndex === -1 ? chapters.length - 1 : nextChapterIndex - 1
  const currentChapterTitle = chapters[activeChapterIndex]?.title
  const progressPercent = text.length ? Math.floor(clamp(pageEnd / text.length, 0, 1) * 100) : 0
  const currentFileName = filePath ? fileName(filePath) : '未打开文件'

  useEffect(() => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(style))
  }, [style])

  useEffect(() => {
    if (filePath) localStorage.setItem('offset_' + filePath, String(offset))
  }, [filePath, offset])

  useEffect(() => {
    if (!fileError) return
    const timeout = window.setTimeout(() => setFileError(''), 6000)
    return () => window.clearTimeout(timeout)
  }, [fileError])

  useEffect(() => {
    return window.electronAPI?.onIgnoreMouseEventsChanged((flag) => {
      setIsClickThrough(flag)
      setStatusMessage(flag ? '鼠标穿透已开启' : '鼠标穿透已关闭')
    })
  }, [])

  const measurePage = useCallback((start: number, direction: 1 | -1, rows?: number) => {
    const viewport = viewportRef.current
    const measure = measureRef.current
    if (!viewport || !measure) return start
    const height = rows ? Math.min(viewport.clientHeight, rows * fontSize * lineHeight + 0.5) : viewport.clientHeight
    return fitText(text, start, direction, (value) => {
      measure.textContent = value
      return measure.getBoundingClientRect().height <= height
    })
  }, [fontSize, lineHeight, text])

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const update = () => setPageEnd(measurePage(offset, 1))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [fontFamily, measurePage, offset])

  const closeContextMenu = useCallback(() => setContextMenu((menu) => ({ ...menu, visible: false })), [])
  const applyTheme = (theme: ReaderTheme) => {
    const { id, name, ...readingStyle } = theme
    setStyle(readingStyle)
    setStatusMessage('已切换为' + name + '模式')
  }

  const jumpTo = useCallback((target: number) => {
    setBook((current) => current.offset === target ? current : { ...current, offset: target })
  }, [])
  const jumpToChapter = useCallback((target: number) => {
    jumpTo(target)
    setShowCatalog(false)
  }, [jumpTo])

  const prevChapter = useCallback(() => {
    const active = chapters[activeChapterIndex]
    const target = active?.offset === offset ? chapters[activeChapterIndex - 1] : active
    if (target) jumpToChapter(target.offset)
  }, [activeChapterIndex, chapters, jumpToChapter, offset])

  const nextChapter = useCallback(() => {
    const target = chapters[nextChapterIndex]
    if (target) jumpToChapter(target.offset)
  }, [chapters, jumpToChapter, nextChapterIndex])

  const move = useCallback((direction: 1 | -1, rows?: number) => {
    const target = direction === 1 && !rows ? pageEnd : measurePage(offset, direction, rows)
    if (target < text.length) jumpTo(target)
  }, [jumpTo, measurePage, offset, pageEnd, text.length])

  const openBook = useCallback(async (read: () => Promise<{ path: string; text: string; files: string[] } | undefined>) => {
    const request = ++latestOpen.current
    setFileError('')
    try {
      const result = await read()
      if (!result || request !== latestOpen.current) return
      const text = result.text.replace(/\r\n?/g, '\n')
      setBook({ ...result, text, offset: restoreOffset(result.path, text) })
      setShowCatalog(false)
      setStatusMessage('已打开 ' + fileName(result.path))
    } catch (err) {
      if (request !== latestOpen.current) return
      setFileError(err instanceof Error ? err.message : '无法读取文件')
    }
  }, [])

  const readBook = useCallback(async (path: string, files: string[] = []) => {
    const result = await window.electronAPI.readFile(path)
    if (!result.success || typeof result.data !== 'string') {
      throw new Error('读取失败：' + (result.error || fileName(path)))
    }
    return { path, text: result.data, files }
  }, [])

  const openFile = useCallback(() => openBook(async () => {
    const result = await window.electronAPI.openFileDialog()
    if (result.canceled) return
    if (result.error) throw new Error('读取失败：' + result.error)
    if (result.filePath && typeof result.content === 'string') {
      return { path: result.filePath, text: result.content, files: [] }
    }
  }), [openBook])

  const openDirectory = useCallback(() => openBook(async () => {
    const result = await window.electronAPI.openDirectoryDialog()
    if (result.canceled) return
    if (result.error) throw new Error('打开目录失败：' + result.error)
    const files = result.fileList
    if (!files?.length) throw new Error('该目录下没有 TXT 文件')
    return readBook(files[0], files)
  }), [openBook, readBook])

  const navigateFile = (direction: 'prev' | 'next') => {
    if (currentFileIndex === -1) return
    const target = fileList[currentFileIndex + (direction === 'prev' ? -1 : 1)]
    if (target) void openBook(() => readBook(target, fileList))
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const file = e.dataTransfer.files?.[0]
    if (!file) return
    void openBook(() => {
      const path = (file as File & { path?: string }).path
      if (!path) throw new Error('无法获取文件路径，请拖入本地 TXT 文件')
      return readBook(path)
    })
  }

  const handleWheel = (e: React.WheelEvent) => {
    if (e.deltaY !== 0) move(e.deltaY > 0 ? 1 : -1, 3)
  }

  const toggleClickThrough = async () => {
    closeContextMenu()
    const applied = await window.electronAPI.setIgnoreMouseEvents(!isClickThrough)
    if (!applied) setFileError('快捷键 Alt+Shift+X 不可用，鼠标穿透未开启')
  }

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    const menuWidth = 300
    const menuHeight = 520
    setContextMenu({
      x: Math.max(8, Math.min(e.clientX, window.innerWidth - menuWidth - 8)),
      y: Math.max(8, Math.min(e.clientY, window.innerHeight - menuHeight - 8)),
      visible: true,
    })
  }

  const handleClick = () => {
    if (contextMenu.visible) closeContextMenu()
  }

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        setShowOnline(true)
        closeContextMenu()
        return
      }
      if (showOnline) return
      if (e.ctrlKey && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        openFile()
        return
      }
      if (e.ctrlKey && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        openDirectory()
        return
      }
      if (e.key === 'Escape') {
        setShowCatalog(false)
        closeContextMenu()
        return
      }
      if (showCatalog || contextMenu.visible || e.ctrlKey || e.altKey || e.metaKey) return
      if (e.target instanceof HTMLElement && e.target.closest('button, input')) return

      if (e.key === 'ArrowDown') move(1, 1)
      else if (e.key === 'ArrowUp') move(-1, 1)
      else if (e.key === 'PageDown' || e.key === ' ') move(1)
      else if (e.key === 'PageUp') move(-1)
      else if (e.key === 'Home') jumpTo(0)
      else if (e.key === 'End') jumpTo(measurePage(text.length, -1))
      else if (e.key === 'ArrowLeft') prevChapter()
      else if (e.key === 'ArrowRight') nextChapter()
      else return
      e.preventDefault()
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [closeContextMenu, contextMenu.visible, jumpTo, measurePage, move, nextChapter, openDirectory, openFile, prevChapter, showCatalog, showOnline, text.length])

  const noDrag = { WebkitAppRegion: 'no-drag' } as React.CSSProperties
  const buttonStyle: React.CSSProperties = { background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.16)', borderRadius: 6, color: 'inherit', cursor: 'pointer', height: 24, minWidth: 28 }
  const menuItemStyle: React.CSSProperties = { alignItems: 'center', borderRadius: 6, cursor: 'pointer', display: 'flex', gap: 10, justifyContent: 'space-between', minHeight: 30, padding: '6px 8px', whiteSpace: 'nowrap' }

  return (
    <div
      style={{ backgroundColor, boxSizing: 'border-box', color, fontFamily, fontSize, height: '100vh', lineHeight, overflow: 'hidden', position: 'relative', userSelect: 'none', WebkitAppRegion: 'drag' } as React.CSSProperties}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      onContextMenu={handleContextMenu}
      onClick={handleClick}
      onMouseEnter={() => setIsHovering(true)}
      onMouseLeave={() => setIsHovering(false)}
    >
      {showOnline && <OnlineReader style={style} onClose={() => setShowOnline(false)} />}
      {showCatalog && (
        <div style={{ ...noDrag, alignItems: 'center', background: 'rgba(0,0,0,0.42)', bottom: 0, display: 'flex', justifyContent: 'center', left: 0, position: 'fixed', right: 0, top: 0, zIndex: 10000 }} onClick={() => setShowCatalog(false)}>
          <div className="chapter-catalog" role="dialog" aria-label="章节目录" tabIndex={0} style={{ background: '#202124', border: '1px solid rgba(255,255,255,0.14)', borderRadius: 8, boxShadow: '0 18px 48px rgba(0,0,0,0.42)', color: '#f1f3f4', maxHeight: '78vh', overflowY: 'auto', padding: 16, width: 'min(340px, calc(100vw - 60px))' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ alignItems: 'center', display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
              <strong>章节目录</strong>
              <span style={{ color: '#9aa0a6', fontSize: 12 }}>{chapters.length} 章</span>
            </div>
            {chapters.length === 0 ? (
              <div style={{ color: '#9aa0a6', padding: '18px 4px' }}>当前文件暂未识别到章节。</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {chapters.map((chapter, index) => {
                  const active = index === activeChapterIndex
                  return <button key={chapter.offset} aria-current={active ? 'location' : undefined} onClick={() => jumpToChapter(chapter.offset)} style={{ background: active ? 'rgba(98, 201, 124, 0.16)' : 'transparent', border: 0, borderRadius: 6, color: active ? '#8fd694' : '#dadce0', cursor: 'pointer', font: 'inherit', padding: '8px 10px', overflowWrap: 'anywhere', textAlign: 'left' }}>{chapter.title}</button>
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {chapters.length > 0 && isHovering && !contextMenu.visible && !showCatalog && (
        <>
          <button style={{ ...noDrag, background: 'rgba(0,0,0,0.5)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 6, color: '#fff', cursor: 'pointer', left: 10, opacity: 0.82, padding: '8px 10px', position: 'fixed', top: '50%', transform: 'translateY(-50%)', zIndex: 9000 }} onClick={prevChapter} title="上一章">上一章</button>
          <button style={{ ...noDrag, background: 'rgba(0,0,0,0.5)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 6, color: '#fff', cursor: 'pointer', opacity: 0.82, padding: '8px 10px', position: 'fixed', right: 10, top: '50%', transform: 'translateY(-50%)', zIndex: 9000 }} onClick={nextChapter} title="下一章">下一章</button>
        </>
      )}

      <div ref={viewportRef} className="reader-viewport" style={{ visibility: showOnline ? 'hidden' : 'visible' }} onWheel={handleWheel}>
        <pre className="reader-page" style={{ opacity, textShadow: backgroundColor === 'transparent' ? '0 1px 1px rgba(255,255,255,0.22)' : 'none' }}>{text.slice(offset, pageEnd)}</pre>
        <pre ref={measureRef} className="reader-page reader-measure" aria-hidden="true" />
      </div>

      {contextMenu.visible && (
        <div className="reader-menu" style={{ ...noDrag, backdropFilter: 'blur(10px)', background: 'rgba(32, 33, 36, 0.96)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 8, boxShadow: '0 18px 46px rgba(0,0,0,0.38)', color: '#f1f3f4', fontSize: 13, left: contextMenu.x, maxHeight: `calc(100% - ${contextMenu.y + 8}px)`, padding: 8, position: 'absolute', top: contextMenu.y, zIndex: 1000 }} onClick={(e) => e.stopPropagation()}>
          <div style={menuItemStyle} onClick={() => { openFile(); closeContextMenu() }}><span>打开文件</span><span style={{ color: '#9aa0a6' }}>Ctrl+O</span></div>
          <div style={menuItemStyle} onClick={() => { setShowOnline(true); closeContextMenu() }}><span>在线搜书</span><span style={{ color: '#9aa0a6' }}>Ctrl+F</span></div>
          <div style={menuItemStyle} onClick={() => { openDirectory(); closeContextMenu() }}><span>打开目录</span><span style={{ color: '#9aa0a6' }}>Ctrl+D</span></div>
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', margin: '6px 0' }} />
          <div style={menuItemStyle} onClick={() => { setShowCatalog(true); closeContextMenu() }}><span>章节目录</span><span style={{ color: '#9aa0a6' }}>{chapters.length}</span></div>
          {fileList.length > 0 && <>
            <div style={{ ...menuItemStyle, opacity: currentFileIndex > 0 ? 1 : 0.45 }} onClick={() => { navigateFile('prev'); closeContextMenu() }}><span>上一个文件</span><span style={{ color: '#9aa0a6' }}>{currentFileIndex + 1}/{fileList.length}</span></div>
            <div style={{ ...menuItemStyle, opacity: currentFileIndex < fileList.length - 1 ? 1 : 0.45 }} onClick={() => { navigateFile('next'); closeContextMenu() }}><span>下一个文件</span><span style={{ color: '#9aa0a6' }}>{currentFileIndex + 1}/{fileList.length}</span></div>
          </>}
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', margin: '6px 0' }} />
          <div style={menuItemStyle} onClick={() => { const nextValue = !alwaysOnTop; setAlwaysOnTop(nextValue); window.electronAPI.setAlwaysOnTop(nextValue); setStatusMessage(nextValue ? '已置顶' : '已取消置顶') }}><span>总在最前</span><span>{alwaysOnTop ? '开' : '关'}</span></div>
          <div style={menuItemStyle} onClick={toggleClickThrough}><span>鼠标穿透</span><span>{isClickThrough ? '开' : '关'}</span></div>
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', margin: '6px 0' }} />
          <div style={{ color: '#bdc1c6', padding: '4px 8px' }}>模式预设</div>
          <div style={{ display: 'grid', gap: 6, gridTemplateColumns: 'repeat(4, 1fr)', padding: '2px 4px 8px' }}>
            {THEMES.map((theme) => <button key={theme.id} onClick={() => applyTheme(theme)} style={{ ...buttonStyle, color: '#f1f3f4', fontSize: 12, minWidth: 0 }}>{theme.name}</button>)}
          </div>
          {([
            { label: '字号', key: 'fontSize', display: fontSize, step: 1, min: 10, max: 32 },
            { label: '行距', key: 'lineHeight', display: lineHeight.toFixed(2), step: 0.05, min: 1.2, max: 2.2 },
            { label: '文字不透明度', key: 'opacity', display: `${Math.round(opacity * 100)}%`, step: 0.05, min: 0.1, max: 1 },
          ] as const).map(({ label, key, display, step, min, max }) => {
            const adjust = (direction: 1 | -1) => setStyle((current) => ({
              ...current,
              [key]: Number(clamp(current[key] + direction * step, min, max).toFixed(2)),
            }))
            return (
              <div key={key} style={menuItemStyle}>
                <span>{label}</span>
                <div>
                  <button style={buttonStyle} aria-label={`减小${label}`} onClick={() => adjust(-1)}>−</button>
                  <span style={{ display: 'inline-block', margin: '0 7px', minWidth: 34, textAlign: 'center' }}>{display}</span>
                  <button style={buttonStyle} aria-label={`增大${label}`} onClick={() => adjust(1)}>+</button>
                </div>
              </div>
            )
          })}
          <div style={menuItemStyle}><span>文字颜色</span><input type="color" value={color} onChange={(e) => setStyle({ ...style, color: e.target.value })} style={{ background: 'transparent', border: 0, cursor: 'pointer', height: 24, padding: 0, width: 32 }} title="自定义文字颜色" /></div>
          <div style={menuItemStyle}><span>背景颜色</span><div style={{ alignItems: 'center', display: 'flex', gap: 6 }}><button style={{ ...buttonStyle, borderStyle: 'dashed', color: '#bdc1c6' }} onClick={() => setStyle({ ...style, backgroundColor: 'transparent' })} title="透明">无</button><input type="color" value={backgroundColor === 'transparent' || backgroundColor.startsWith('rgba') ? '#202124' : backgroundColor} onChange={(e) => setStyle({ ...style, backgroundColor: e.target.value })} style={{ background: 'transparent', border: 0, cursor: 'pointer', height: 24, padding: 0, width: 32 }} title="自定义背景颜色" /></div></div>
        </div>
      )}

      {!showOnline && (isHovering || fileError) && <div className="reader-status" role="status">
        {fileError ? <span>{fileError}</span> : <>
          <span>{progressPercent}%</span><span>{currentLineIndex + 1}/{starts.length}</span><span>{currentFileName}</span>{currentChapterTitle && <span>{currentChapterTitle}</span>}<span>{statusMessage}</span>
        </>}
      </div>}

      <div style={{ background: 'rgba(255,255,255,0.16)', bottom: 0, height: 2, left: 0, position: 'absolute', right: 0 }}>
        <div style={{ background: color, height: '100%', opacity: 0.8, transition: 'width 120ms ease', width: `${progressPercent}%` }} />
      </div>
    </div>
  )
}

export default App
