// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cssRules, normalise, valueOf } from './design-gates/css-text.ts'
import { followAppLook, mirrorRoot } from '../src/page/widgets/look.ts'

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

const record = (theme: string) =>
  JSON.stringify({ version: 1, stamp: { t: 1, id: 'a' }, preferences: { theme, size: 'large' } })

/** A window that keeps its storage in memory and hears storage events as the host page does. */
function hostWindow() {
  const kept = new Map<string, string>()
  const localStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  }
  return Object.assign(new EventTarget(), {
    localStorage,
    matchMedia: undefined,
  }) as never as Window
}

describe('小组件跟着应用的样子', () => {
  it('宿主页在别的窗口改了主题、字号档与整个应用的令牌时跟着重画', () => {
    const window = hostWindow()
    const root = document.createElement('html')
    const stop = followAppLook(window, root)
    window.localStorage.setItem('omne.visual', record('dark'))
    window.localStorage.setItem('omne.tokens', JSON.stringify({ '--omne-accent': '#0a7a4a' }))
    window.dispatchEvent(new StorageEvent('storage', { key: 'omne.tokens' }))
    expect(root.dataset['theme']).toBe('dark')
    expect(root.dataset['size']).toBe('large')
    expect(root.style.getPropertyValue('--omne-accent')).toBe('#0a7a4a')
    window.localStorage.setItem('omne.visual', record('light'))
    window.localStorage.removeItem('omne.tokens')
    window.dispatchEvent(new StorageEvent('storage', { key: 'omne.visual' }))
    expect(root.dataset['theme']).toBe('light')
    expect(root.style.getPropertyValue('--omne-accent')).toBe('')
    stop()
    window.localStorage.setItem('omne.visual', record('dark'))
    window.dispatchEvent(new StorageEvent('storage', { key: 'omne.visual' }))
    expect(root.dataset['theme']).toBe('light')
  })

  it('小组件窗口的根与宿主页的根同样，宿主页的根变了它跟着变', async () => {
    const from = document.createElement('html')
    from.setAttribute('lang', 'zh-CN')
    from.dataset['theme'] = 'light'
    const into = document.createElement('html')
    into.setAttribute('data-stale', '')
    const stop = mirrorRoot(from, into)
    expect(into.getAttribute('lang')).toBe('zh-CN')
    expect(into.hasAttribute('data-stale')).toBe(false)
    from.dataset['theme'] = 'dark'
    from.style.setProperty('--omne-accent', 'red')
    await flush()
    expect(into.dataset['theme']).toBe('dark')
    expect(into.getAttribute('style')).toBe(from.getAttribute('style'))
    stop()
    from.dataset['theme'] = 'light'
    await flush()
    expect(into.dataset['theme']).toBe('dark')
  })
})

describe('小组件的标题栏', () => {
  it('关掉钮贴着窗口的上边与右边时，焦点环也整圈在窗口里：标题栏上下与右边各留出环的那一圈', () => {
    const css = readFileSync(join(import.meta.dirname, '../src/page/widgets/widgets.css'), 'utf8')
    const [bar] = cssRules(css).filter(rule => rule.selector === '.widget-bar')
    expect(normalise(valueOf(bar!, 'padding-block') ?? '')).toBe('var(--omne-ring-room)')
    expect(normalise(valueOf(bar!, 'padding-inline') ?? '')).toBe(
      normalise('var(--omne-space-inline) calc(var(--omne-space-inline) + var(--omne-ring-room))'),
    )
  })
})
