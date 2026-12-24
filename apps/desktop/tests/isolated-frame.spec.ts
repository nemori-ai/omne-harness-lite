import { describe, expect, it } from 'vitest'
import { driveIsolated, isolatedAt, type IsolatedContent } from '../src/page/isolated/frame.ts'
import type { AppLook } from '../src/page/isolated/look.ts'
import type { IsolatedLook, ToIsolated } from '../src/shared/isolated-page.ts'

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const LIGHT: IsolatedLook = { css: 'light{}', scheme: 'light', lang: 'zh' }
const DARK: IsolatedLook = { css: 'dark{}', scheme: 'dark', lang: 'zh' }

function driven(most = 500) {
  const told: ToIsolated[] = []
  const contentWindow = { postMessage: (message: ToIsolated) => void told.push(message) }
  const listeners = new Set<(event: unknown) => void>()
  const opened: string[] = []
  const page = {
    location: { protocol: 'http:', port: '5173' },
    addEventListener: (_name: string, listener: (event: unknown) => void) =>
      void listeners.add(listener),
    removeEventListener: (_name: string, listener: (event: unknown) => void) =>
      void listeners.delete(listener),
    open: (url: string) => void opened.push(url),
  }
  const loads: string[] = []
  const element = {
    ownerDocument: { defaultView: page },
    contentWindow,
    style: {} as Record<string, string>,
    getBoundingClientRect: () => ({ left: 100, top: 200 }),
    set src(url: string) {
      loads.push(url)
    },
  }
  let now = LIGHT
  let changed: (() => void) | undefined
  const look: AppLook = {
    now: () => now,
    subscribe(listener) {
      changed = listener
      return () => {
        changed = undefined
      }
    },
  }
  const heard: unknown[] = []
  const frame = driveIsolated(element as unknown as HTMLIFrameElement, {
    most,
    look,
    id: ID,
    heard: {
      message: (value, from) => void heard.push({ value, ...from }),
      fault: text => void heard.push({ fault: text }),
    },
  })
  const say = (data: unknown, source: unknown = contentWindow): void => {
    for (const listener of listeners) listener({ source, data })
  }
  return {
    at: () => isolatedAt(element as unknown as Element),
    frame,
    say,
    heard,
    opened,
    loads,
    listeners,
    style: element.style,
    show: (html: string, more: Partial<IsolatedContent> = {}) =>
      frame.show({ html, whole: false, css: '', modules: [], ...more }),
    ready: () => say({ t: 'ready', byPerson: false }),
    wear(next: IsolatedLook) {
      now = next
      changed?.()
    },
    watched: () => changed !== undefined,
    /** What the page was told since the last time this was asked. */
    told: () => told.splice(0),
  }
}

const NONE = { t: 'begin', most: 500 }

describe('应用怎样往隔离页里写', () => {
  it('页没就绪之前什么都不发；就绪之后只发新长出来的那一段，写完才让脚本跑', () => {
    const { show, ready, told, loads } = driven()
    show('<p>a')
    expect([told(), loads]).toEqual([[], [`http://d-${ID}.localhost:5173/`]])
    ready()
    expect(told()).toEqual([{ t: 'look', ...LIGHT }, NONE, { t: 'write', text: '<p>a' }])
    show('<p>ab')
    expect(told()).toEqual([{ t: 'write', text: 'b' }])
    show('<p>ab', { whole: true })
    expect(told()).toEqual([{ t: 'run' }])
    show('<p>ab', { whole: true })
    expect(told()).toEqual([])
  })

  it('内容不是接着长的，或脚本跑过之后又变了，就从头写', () => {
    const { show, ready, told } = driven()
    ready()
    show('<p>one')
    told()
    show('<i>other', { whole: true })
    expect(told()).toEqual([NONE, { t: 'write', text: '<i>other' }, { t: 'run' }])
    show('<i>other more', { whole: true })
    expect(told()).toEqual([NONE, { t: 'write', text: '<i>other more' }, { t: 'run' }])
  })

  it('空内容也收场', () => {
    const { show, ready, told } = driven()
    ready()
    show('', { whole: true })
    expect(told()).toEqual([{ t: 'look', ...LIGHT }, NONE, { t: 'run' }])
  })

  it('页被重新装载之后，全部再给一遍', () => {
    const { show, ready, told } = driven()
    ready()
    show('<p>a', { whole: true, css: 'x{}', modules: ['m'] })
    const first = told()
    ready()
    expect(told()).toEqual(first)
    expect(first).toEqual([
      { t: 'look', ...LIGHT, css: 'light{}x{}' },
      { t: 'module', code: 'm' },
      NONE,
      { t: 'write', text: '<p>a' },
      { t: 'run' },
    ])
  })

  it('观感变了只换观感；模块换了要整页重来，同样内容的另一个数组不算换', () => {
    const { show, ready, told, wear, loads, style } = driven()
    ready()
    show('<p>a', { modules: ['m'] })
    told()
    wear(DARK)
    expect(told()).toEqual([{ t: 'look', ...DARK }])
    expect(style['colorScheme']).toBe('dark')
    show('<p>a', { modules: ['m'] })
    expect([told(), loads.length]).toEqual([[], 1])
    show('<p>a', { modules: ['n'] })
    expect([told(), loads.length, style['opacity']]).toEqual([[], 2, '0'])
    ready()
    expect(told()).toContainEqual({ t: 'module', code: 'n' })
  })
})

describe('应用怎样听隔离页说的', () => {
  it('量到高度才露出来，高度夹在最小与最大之间，不是数的不收', () => {
    const { say, style } = driven()
    expect(style['opacity']).toBe('0')
    say({ t: 'size', height: 'x' })
    expect(style['opacity']).toBe('0')
    say({ t: 'size', height: 120 })
    expect([style['height'], style['opacity']]).toEqual(['120px', '1'])
    say({ t: 'size', height: 9_000 })
    expect(style['height']).toBe('500px')
    say({ t: 'size', height: 0 })
    expect(style['height']).toBe('24px')
  })

  it('只听自己那个框：别的窗口发来的一样不收', () => {
    const { say, heard } = driven()
    say({ t: 'send', value: 1, byPerson: true }, {})
    say({ t: 'send', value: 1, byPerson: true }, null)
    expect(heard).toEqual([])
    say({ t: 'send', value: 2, byPerson: true })
    say({ t: 'fault', text: 'broken', byPerson: false })
    expect(heard).toEqual([{ value: 2, byPerson: true }, { fault: 'broken' }])
  })

  it('链接只在人刚动过时交出去，而且只认网页与邮件', () => {
    const { say, opened } = driven()
    say({ t: 'open', url: 'https://a.example/', byPerson: false })
    say({ t: 'open', url: 'javascript:alert(1)', byPerson: true })
    say({ t: 'open', url: 'file:///etc/passwd', byPerson: true })
    say({ t: 'open', url: 'https://b.example/', byPerson: true })
    say({ t: 'open', url: 'mailto:a@b.example', byPerson: true })
    expect(opened).toEqual(['https://b.example/', 'mailto:a@b.example'])
  })

  it('收起之后不再听，也不再盯观感', () => {
    const { frame, listeners, watched } = driven()
    expect([listeners.size, watched()]).toEqual([1, true])
    frame.close()
    expect([listeners.size, watched()]).toEqual([0, false])
  })
})

describe('应用怎样问隔离页', () => {
  const { signal } = new AbortController()
  const HELD = { t: 'held', ask: 1, text: '每月  500', controls: [], more: 0, byPerson: false }

  it('写进去之后才问；答来的只留文字与数，位置折算到应用里', async () => {
    const { at, show, ready, told, say } = driven()
    const read = at()!.read(signal)
    ready()
    expect(told()).not.toContainEqual({ t: 'read', ask: 1 })
    show('<p>a', { whole: true })
    expect(told().at(-1)).toEqual({ t: 'read', ask: 1 })
    say({ t: 'fault', text: 'broken  now', byPerson: false })
    say({
      ...HELD,
      controls: [
        { name: '月份', role: 'slider', value: '24', x: 1.4, y: 2, w: 30, h: 'x' },
        { name: 7 },
        null,
      ],
      more: 'many',
    })
    expect(await read).toEqual({
      text: '每月 500',
      controls: [
        { name: '月份', role: 'slider', value: '24', box: { x: 101, y: 202, w: 30, h: 0 } },
      ],
      more: 0,
    })
    expect(at()!.faults()).toEqual(['broken now'])
  })

  it('一步答做没做成；页收起或不再问了就是没答', async () => {
    const { at, frame, show, ready, say } = driven()
    ready()
    show('<p>a')
    const page = at()!
    const stepped = page.step({ do: 'click', control: '重算' }, signal)
    say({ ...HELD, did: 'missing' })
    expect(await stepped).toMatchObject({ did: 'missing' })
    const stop = new AbortController()
    const dropped = page.read(stop.signal)
    stop.abort()
    expect(await dropped).toBeUndefined()
    const closed = page.read(signal)
    frame.close()
    expect(await closed).toBeUndefined()
    expect(at()).toBeUndefined()
  })
})
