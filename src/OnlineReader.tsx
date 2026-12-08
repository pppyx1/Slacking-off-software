import { useEffect, useRef, useState } from 'react'
import type { OnlineState, OnlineStyle } from './global'

const sources = [
  { name: '番茄小说', domain: 'fanqienovel.com' },
  { name: '起点中文网', domain: 'qidian.com' },
  { name: '七猫中文网', domain: 'qimao.com' },
  { name: '晋江文学城', domain: 'jjwxc.net' },
]

export default function OnlineReader({ style, onClose }: { style: OnlineStyle; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [source, setSource] = useState(sources[0].domain)
  const [state, setState] = useState<OnlineState>()
  const [error, setError] = useState('')
  const [opening, setOpening] = useState(false)
  const request = useRef(0)
  const styleRef = useRef(style)

  useEffect(() => {
    const unsubscribe = window.electronAPI.onOnlineState((next) => {
      setState(next)
      if (/^https?:\/\//.test(next.url)) localStorage.setItem('loaf_online_last_url', next.url)
    })
    return () => {
      request.current++
      unsubscribe()
      void window.electronAPI.onlineAction('close')
    }
  }, [])

  const open = async (url: string) => {
    const token = ++request.current
    setError('')
    setOpening(true)
    try {
      const result = await window.electronAPI.openOnline(url, styleRef.current)
      if (token === request.current && !result.success) setError(result.error || '打开失败')
    } catch { if (token === request.current) setError('打开网页失败，请重试') }
    finally { if (token === request.current) setOpening(false) }
  }
  const action = async (name: string) => {
    setError('')
    const result = await window.electronAPI.onlineAction(name)
    if (result && !result.success) setError(result.error || '操作失败')
  }
  const search = () => {
    const keyword = query.trim()
    if (!keyword) { setError('先输入书名、作者或章节网址'); return }
    if (/^https?:\/\//i.test(keyword)) { void open(keyword); return }
    const url = source === 'fanqienovel.com'
      ? `https://fanqienovel.com/search/${encodeURIComponent(keyword)}`
      : `https://www.bing.com/search?q=${encodeURIComponent(`site:${source} ${keyword} 小说`)}`
    void open(url)
  }
  const resume = () => {
    const url = localStorage.getItem('loaf_online_last_url')
    if (url) void open(url)
    else setError('还没有在线阅读记录，先搜一本书吧')
  }

  return (
    <section className={`online-reader${state?.reading ? ' is-reading' : ''}`} role="dialog" aria-label="在线搜书" onContextMenu={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <header className="online-heading">
        <strong>在线搜书</strong>
        <span>Ctrl+R 隐藏 / 显示</span>
        <button onClick={onClose}>返回本地阅读</button>
      </header>
      <form className="online-search" onSubmit={(e) => { e.preventDefault(); search() }}>
        <select aria-label="小说来源" value={source} onChange={(e) => setSource(e.target.value)}>
          {sources.map((item) => <option key={item.domain} value={item.domain}>{item.name}</option>)}
        </select>
        <input autoFocus aria-label="书名、作者或网址" placeholder="输入书名、作者，或粘贴章节网址" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button type="submit">搜索</button>
        <button type="button" onClick={resume}>继续阅读</button>
      </form>
      <nav className="online-actions">
        <button onClick={() => void action('back')}>后退</button>
        <button onClick={() => void action('reload')}>刷新</button>
        <button onClick={() => void action(state?.reading ? 'browse' : 'read')} disabled={!state?.reading && !state?.canRead}>{state?.reading ? '查看原网页 / 目录' : '阅读模式'}</button>
        <button disabled={!state?.previous} onClick={() => void action('previous')}>上一章</button>
        <button disabled={!state?.next} onClick={() => void action('next')}>下一章</button>
      </nav>
      {!state && !opening && <div className="online-empty">搜到书后打开具体章节，点击“阅读模式”即可使用透明背景和当前文字样式。</div>}
      <footer className="online-footer" role="status">
        {error || state?.error || (opening || state?.loading ? '正在加载网页…' : state?.notice || state?.title || '优先使用番茄小说搜索；也可选择其他来源或粘贴网址')}
      </footer>
    </section>
  )
}
