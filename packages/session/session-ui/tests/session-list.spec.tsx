// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { Context } from '@deepseek-ai/cordis'
import { formatInstant, type StateLabel } from '@omne-harness/ui-kit'
import { encodeInstant, parseInstant, type Instant } from '@omne-harness/utc-instant'
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import { conversationsOf, type ListedSession, type SessionList } from '../src/model/session-list.ts'
import { BACK_SETTLE_MS } from '../src/model/session-driver.ts'
import { SessionListView } from '../src/view/session-list-panel.tsx'
import { createFakeClient } from './fixtures/fake-client.ts'
import { listed, listPage, page } from './fixtures/frames.ts'
import { stubInView } from './fixtures/in-view.ts'
import { mountModule, providerOf, TAKEN } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

beforeAll(() => {
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    scrollIntoView: () => undefined,
  })
})
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const list = () => screen.getByRole('navigation', { name: '会话列表' })
const minutesAgo = (minutes: number): Instant => {
  const parsed = parseInstant(new Date(Date.now() - minutes * 60_000).toISOString())
  if (!parsed.ok) throw new Error('fixture instant')
  return parsed.value
}
const holderOf = (root: Context) => providerOf(root, TAKEN.modelChoices)

describe('会话列表的顶上一行', () => {
  it('「新建会话」是导航那一列里的一行：图标加字的安静钮，不是描边框；模型列着也不在侧栏里选，新会话不带模型', async () => {
    const fake = createFakeClient()
    const { root } = await mountModule(fake.client, TENANT)
    await act(async () => {
      holderOf(root).attach({
        list: async () => ({
          kind: 'listed',
          choices: [{ route: 'openai/gpt-x', selectable: true, note: null }],
        }),
      })
    })
    await settle()
    const create = screen.getByRole('button', { name: '新建会话' })
    expect(create.getAttribute('data-variant')).toBe('ghost')
    expect(create.classList.contains('omne-sessions-new')).toBe(true)
    expect([...create.children].map(child => child.tagName.toLowerCase())).toEqual(['svg', 'span'])
    expect(create.querySelector('svg[data-icon="add"][aria-hidden]')).not.toBeNull()
    expect(create.textContent).toBe('新建会话')
    expect(create.parentElement?.classList.contains('omne-sessions-new-row')).toBe(true)
    expect(create.parentElement?.parentElement?.classList.contains('omne-session-sidebar')).toBe(
      true,
    )
    expect(screen.queryByRole('button', { name: /模型/u })).toBeNull()
    expect(document.querySelector('.omne-session-sidebar')?.textContent).not.toMatch(/模型/u)
    fireEvent.click(create)
    expect((await fake.next('create-session')).body).toEqual({
      createCallId: expect.any(String),
      purpose: '',
    })
  })

  it('建好的会话打开时，焦点落在它的输入框里：建会话是为了写；打开一段已有的会话不抢焦点', async () => {
    const fake = createFakeClient()
    await mountModule(fake.client, TENANT)
    ;(await fake.next('list-sessions')).answer(listPage([listed('ses_old', '旧的')]))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: '旧的' }))
    await settle()
    ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page([], '1') })
    await settle()
    expect(document.activeElement).not.toBe(screen.getByRole('combobox', { name: '输入消息' }))
    act(() => (document.activeElement as HTMLElement | null)?.blur())
    const create = screen.getByRole('button', { name: '新建会话' }) as HTMLButtonElement
    expect(create.disabled).toBe(false)
    fireEvent.click(create)
    expect(create.disabled).toBe(true)
    ;(await fake.next('create-session')).answer({
      outcome: 'succeeded',
      body: { session: 'ses_new', recovered: false },
    })
    await settle()
    expect(create.disabled).toBe(false)
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: '输入消息' }))
  })
})

describe('会话列表的行', () => {
  it('一行是标题与离现在多久，精确的时刻在这一行的提示里，不写创建时间', async () => {
    const fake = createFakeClient()
    await mountModule(fake.client, TENANT)
    const at = minutesAgo(3)
    const created = minutesAgo(600)
    const first = await fake.next('list-sessions')
    expect(first.body).toEqual({
      tenant: expect.anything(),
      cursor: null,
      conversations: true,
      withWorkspaces: true,
      pinnedFirst: true,
    })
    first.answer(
      // The fixture types the creation time as absent; the wire may carry one, and the row must not show it.
      listPage([
        { ...listed('ses_t', '周末安排'), lastActivityAt: at, createdAt: created as never },
      ]),
    )
    await settle()
    const row = screen.getByRole('button', { name: /周末安排/u })
    expect(row.querySelector('.omne-session-item-title')?.textContent).toBe('周末安排')
    expect(row.querySelector('.omne-session-item-age')?.textContent).toBe('3 分钟前')
    expect(row.textContent).toBe('周末安排3 分钟前')
    expect(row.querySelector('time')).toBeNull()
    expect(row.getAttribute('title')).toBe(formatInstant(encodeInstant(at)))
  })

  it('别的模块说哪一段在等人时行尾写它给的词，换了词跟着换，撤走就没有', async () => {
    const fake = createFakeClient()
    const { root } = await mountModule(fake.client, TENANT)
    ;(await fake.next('list-sessions')).answer(
      listPage([listed('ses_a', '甲'), listed('ses_b', '乙')]),
    )
    await settle()
    const tail = () =>
      screen.getByRole('button', { name: /^甲/u }).querySelector('[data-state-word]')?.textContent
    expect(tail()).toBeUndefined()
    let states: ReadonlyMap<string, StateLabel> = new Map([['ses_a', 'reply']])
    const listeners = new Set<() => void>()
    const source = {
      subscribe: (_tenant: string, listener: () => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      states: () => states,
    }
    const withdraw = providerOf(root, TAKEN.sessionsWaiting).attach(source)
    await settle()
    expect(tail()).toBe('待回复')
    act(() => {
      states = new Map([['ses_a', 'approval']])
      for (const listener of listeners) listener()
    })
    expect(tail()).toBe('待确认')
    withdraw()
    await settle()
    expect(tail()).toBeUndefined()
    expect(listeners.size).toBe(0)
  })

  it('每行是滑动高亮的行，当前会话是选中的底', async () => {
    const fake = createFakeClient()
    await mountModule(fake.client, TENANT)
    ;(await fake.next('list-sessions')).answer(
      listPage([listed('ses_a', '甲'), listed('ses_b', '乙')]),
    )
    await settle()
    fireEvent.click(screen.getByRole('button', { name: '乙' }))
    await settle()
    const rows = within(within(list()).getByRole('list')).getAllByRole('button')
    expect(rows.every(row => row.closest('[data-glide-menu]') !== null)).toBe(true)
    expect(rows.every(row => row.hasAttribute('data-glide-row'))).toBe(true)
    expect(rows.map(row => row.getAttribute('data-selected'))).toEqual(['false', 'true'])
  })

  it('当前会话只在对话页显示着时是选中的底；别的页显示着时没有一行被选中', async () => {
    const fake = createFakeClient()
    const { shell } = await mountModule(fake.client, TENANT)
    ;(await fake.next('list-sessions')).answer(
      listPage([listed('ses_a', '甲'), listed('ses_b', '乙')]),
    )
    await settle()
    fireEvent.click(screen.getByRole('button', { name: '乙' }))
    await settle()
    const marks = () =>
      within(within(list()).getByRole('list'))
        .getAllByRole('button')
        .map(row => [row.getAttribute('data-selected'), row.getAttribute('aria-current')])
    expect(marks()).toEqual([
      ['false', null],
      ['true', 'true'],
    ])
    act(() => shell.navigate('history-search'))
    expect(marks()).toEqual([
      ['false', null],
      ['false', null],
    ])
    act(() => shell.navigate('conversation'))
    expect(marks()).toEqual([
      ['false', null],
      ['true', 'true'],
    ])
  })

  it('行尾的状态词只给正在初始化与已冻结，中性；正常的会话行尾什么都不写，在跑的写在标题下面', async () => {
    const fake = createFakeClient()
    await mountModule(fake.client, TENANT)
    ;(await fake.next('list-sessions')).answer(
      listPage([
        listed('ses_i', '在建的', 'initializing'),
        listed('ses_f', '冻住的', 'frozen'),
        listed('ses_a', '在跑的', 'active'),
        listed('ses_d', '歇着的', 'dormant'),
      ]),
    )
    await settle()
    const word = (name: string) =>
      screen.getByRole('button', { name: new RegExp(name, 'u') }).querySelector('[data-tone]')
    expect(word('在建的')?.textContent).toBe('正在初始化')
    expect(word('冻住的')?.textContent).toBe('已冻结')
    expect([word('在建的'), word('冻住的')].map(node => node?.getAttribute('data-tone'))).toEqual([
      'neutral',
      'neutral',
    ])
    // Words of the shared table, drawn as state words: no pill around them.
    expect(
      [word('在建的'), word('冻住的')].map(node => node?.getAttribute('data-state-word')),
    ).toEqual(['initializing', 'frozen'])
    expect(document.querySelector('[data-status-pill]')).toBeNull()
    expect(screen.getByRole('button', { name: /在跑的/u }).textContent).toBe('在跑的处理中')
    expect(screen.getByRole('button', { name: /歇着的/u }).textContent).toBe('歇着的')
  })
})

describe('会话列表的加载、空与读不到', () => {
  it('读的时候是共用的加载件：它自己晚一个入场才显示，读得快时看不到；读完就收起', async () => {
    const fake = createFakeClient()
    await mountModule(fake.client, TENANT)
    const first = await fake.next('list-sessions')
    await settle()
    expect(within(list()).getByRole('status').className).toContain('omne-loading-state')
    first.answer(listPage([listed('ses_a', '甲')]))
    await settle()
    expect(list().textContent).not.toContain('正在读会话列表')
  })

  it('读的时候写「正在读会话列表……」；空时列表什么都不写，主区的那一句已经说了，顶上就是「新建会话」', async () => {
    const fake = createFakeClient()
    await mountModule(fake.client, TENANT)
    const first = await fake.next('list-sessions')
    await settle()
    expect(within(list()).getByRole('status').textContent).toBe('正在读会话列表……')
    first.answer(listPage([]))
    await settle()
    expect(within(list()).queryByRole('status')).toBeNull()
    expect(list().textContent).toBe('')
    expect(document.querySelector('.omne-session-sidebar .empty-state')).toBeNull()
    expect(screen.getAllByText('点「新建会话」开始一段对话。')).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: '新建会话' })).toHaveLength(1)
  })

  it('建会话时别的行照常，不整列变淡；有了行之后，活动后的重读不出加载的字', async () => {
    const fake = createFakeClient()
    await mountModule(fake.client, TENANT)
    ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: '新建会话' }))
    const create = await fake.next('create-session')
    expect(screen.getByRole('button', { name: /甲/u }).hasAttribute('disabled')).toBe(false)
    create.answer({
      outcome: 'succeeded',
      body: { session: 'ses_new', recovered: false },
    })
    await settle()
    await fake.next('list-sessions')
    expect(list().textContent).not.toContain('正在读会话列表')
  })

  it('读不到能重试是注意的语气并带「重试」；被拒是中性的一句原因，不能重试', async () => {
    const fake = createFakeClient()
    await mountModule(fake.client, TENANT)
    ;(await fake.next('list-sessions')).answer({ outcome: 'basis-unavailable' })
    await settle()
    const notice = () => list().querySelector('[data-inline-notice]')
    expect(notice()?.getAttribute('data-tone')).toBe('caution')
    expect(notice()?.textContent).toContain('会话列表暂时读不到。')
    expect(
      within(list()).getByRole('button', { name: '重试' }).querySelector('svg[data-icon="retry"]'),
    ).not.toBeNull()
    fireEvent.click(within(list()).getByRole('button', { name: '重试' }))
    ;(await fake.next('list-sessions')).answer({ outcome: 'denied' })
    await settle()
    expect(notice()?.getAttribute('data-tone')).toBe('neutral')
    expect(notice()?.textContent).toBe('没有权限，或登录已失效。')
    expect(within(list()).queryByRole('button', { name: '重试' })).toBeNull()
  })

  it('末尾「列表可能不全」是说明字号', async () => {
    const fake = createFakeClient()
    await mountModule(fake.client, TENANT)
    ;(await fake.next('list-sessions')).answer(
      listPage([listed('ses_a', '甲')], 'cur-2', 'partial'),
    )
    await settle()
    const end = list().querySelector('.omne-sessions-end')!
    expect(end.querySelector('.omne-sessions-note')?.textContent).toBe('列表可能不全')
  })
})

describe('会话列表的末尾：进了视野就接着读，不放「更多」', () => {
  afterEach(() => vi.unstubAllGlobals())

  const reads = (fake: ReturnType<typeof createFakeClient>) =>
    fake.calls.filter(call => call.operation === 'list-sessions').length

  it('末尾进了视野就读下一页；读着时不重读；读完了不再读', async () => {
    const view = stubInView()
    const fake = createFakeClient()
    await mountModule(fake.client, TENANT)
    ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')], 'cur-2'))
    await settle()
    expect(within(list()).queryByRole('button', { name: '更多' })).toBeNull()
    expect(list().textContent).not.toContain('更多')
    expect(reads(fake)).toBe(1)
    act(() => view.enter())
    const second = await fake.next('list-sessions')
    expect(second.body).toEqual({
      tenant: expect.anything(),
      cursor: 'cur-2',
      conversations: true,
      pinnedFirst: true,
    })
    act(() => view.enter())
    await settle()
    expect(reads(fake)).toBe(2)
    second.answer(listPage([listed('ses_b', '乙')], 'cur-3'))
    await settle()
    act(() => view.enter())
    const third = await fake.next('list-sessions')
    expect(third.body).toEqual({
      tenant: expect.anything(),
      cursor: 'cur-3',
      conversations: true,
      pinnedFirst: true,
    })
    third.answer(listPage([listed('ses_c', '丙')]))
    await settle()
    expect(
      [...list().querySelectorAll('.omne-session-item-title')].map(node => node.textContent),
    ).toEqual(['甲', '乙', '丙'])
    expect(view.watched()).toEqual([])
    act(() => view.enter())
    await settle()
    expect(reads(fake)).toBe(3)
  })

  it('读不到：照现有的说法，行内通知带「重试」，不另加钮，末尾也不再自己读', async () => {
    const view = stubInView()
    const fake = createFakeClient()
    await mountModule(fake.client, TENANT)
    ;(await fake.next('list-sessions')).answer(
      listPage([listed('ses_a', '甲')], 'cur-2', 'partial'),
    )
    await settle()
    act(() => view.enter())
    ;(await fake.next('list-sessions')).answer({ outcome: 'basis-unavailable' })
    await settle()
    const notice = list().querySelector('[data-inline-notice]')
    expect(notice?.textContent).toContain('会话列表暂时读不到。')
    expect(list().querySelector('.omne-sessions-note')?.textContent).toBe('列表可能不全')
    expect(
      within(list())
        .getAllByRole('button')
        .filter(button => !button.hasAttribute('data-segment'))
        .map(button => button.textContent),
    ).toEqual(['甲', '重试'])
    expect(view.watched()).toEqual([])
    act(() => view.enter())
    await settle()
    expect(reads(fake)).toBe(2)
  })
})

describe('回到窗口时重读第一页：别的客户端建的会话跟上', () => {
  let visibility: DocumentVisibilityState = 'visible'
  beforeAll(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    })
  })
  afterEach(() => {
    visibility = 'visible'
  })

  const reads = (fake: ReturnType<typeof createFakeClient>) =>
    fake.calls.filter(call => call.operation === 'list-sessions').length
  const settled = () => act(() => new Promise(resolve => setTimeout(resolve, BACK_SETTLE_MS * 2)))
  const titles = () =>
    [...list().querySelectorAll('.omne-session-item-title')].map(node => node.textContent)
  const comeBack = () =>
    act(() => {
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('focus'))
    })

  it('一阵焦点与可见只读一次第一页，别处建的会话出现；前台闲着不再读', async () => {
    const fake = createFakeClient()
    await mountModule(fake.client, TENANT)
    ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
    await settle()
    comeBack()
    await settled()
    expect(reads(fake)).toBe(2)
    const again = await fake.next('list-sessions')
    expect(again.body).toEqual({
      tenant: expect.anything(),
      cursor: null,
      conversations: true,
      withWorkspaces: true,
      pinnedFirst: true,
    })
    again.answer(listPage([listed('ses_b', '乙'), listed('ses_a', '甲')]))
    await settle()
    expect(titles()).toEqual(['乙', '甲'])
    await settled()
    await settled()
    expect(reads(fake)).toBe(2)
  })

  it('会话列表没画（窄窗口的抽屉关着）时回到窗口照样重读第一页（UR-0713）', async () => {
    const fake = createFakeClient()
    await mountModule(fake.client, TENANT, { sidebarDrawn: false })
    ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
    await settle()
    comeBack()
    await settled()
    expect(reads(fake)).toBe(2)
  })

  it('读着时回到窗口不再起一次读；页面藏着时不读', async () => {
    const fake = createFakeClient()
    await mountModule(fake.client, TENANT)
    ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
    await settle()
    visibility = 'hidden'
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await settled()
    expect(reads(fake)).toBe(1)
    visibility = 'visible'
    comeBack()
    await settled()
    const reading = await fake.next('list-sessions')
    comeBack()
    await settled()
    expect(reads(fake)).toBe(2)
    reading.answer({ outcome: 'basis-unavailable' })
    await settle()
    expect(titles()).toEqual(['甲'])
  })
})

const id = (letter: string) => letter.repeat(64)
const item = (letter: string, extra: Partial<ListedSession> = {}): ListedSession =>
  ({
    session: id(letter),
    createdAt: null,
    lastActivityAt: null,
    lifecycle: 'dormant',
    title: `会话 ${letter}`,
    relation: 'main',
    parent: null,
    origin: null,
    root: id(letter),
    depth: 0,
    attendance: 'attended',
    definition: 'coding',
    ...extra,
  }) as ListedSession
const child = (letter: string, parent: string, depth = 1) =>
  item(letter, { relation: 'child', parent: id(parent), depth, attendance: 'unattended' })
const A = item('a')
const B = item('b')
const A1 = child('c', 'a')
const A11 = child('d', 'c', 2)
const HANDED = item('e', { relation: 'handoff', origin: id('a') })
const ORPHAN = child('f', 'z')
const ALL = [A1, B, A11, A, HANDED, ORPHAN]
const letters = (rows: readonly ListedSession[]) => rows.map(row => row.session[0])

// Noon of a fixed day on this device, so no row falls on the other side of midnight while a test runs.
const NOON = new Date(2026, 11, 16, 12, 0, 0).getTime()
const at = (daysBack: number, hour = 9): Instant => {
  const when = new Date(2026, 11, 16 - daysBack, hour, 0, 0)
  const parsed = parseInstant(when.toISOString())
  if (!parsed.ok) throw new Error('fixture instant')
  return parsed.value
}

describe('the rows of the session list', () => {
  it('are the conversations a person returns to: no session an agent sent out; one handed off is a row like any other', () => {
    expect(letters(conversationsOf(ALL))).toEqual(['b', 'a', 'e'])
  })

  it('reads a row that does not say what the session is to others as a conversation', () => {
    const { relation: _r, parent: _p, origin: _o, attendance: _a, ...old } = A
    expect(letters(conversationsOf([old as ListedSession, A1]))).toEqual(['a'])
  })
})

describe('the session list as a person sees it', () => {
  const listOf = (sessions: readonly ListedSession[], next: string | null = null): SessionList => ({
    kind: 'read',
    issued: 1,
    page: { sessions, next, completeness: 'complete' },
  })
  const view = (
    list: SessionList,
    over: {
      current?: string | null
      usual?: string | null
      waiting?: ReadonlyMap<string, StateLabel>
      onOpen?: (s: string) => void
    } = {},
  ) => (
    <SessionListView
      list={list}
      current={over.current ?? null}
      usual={over.usual ?? null}
      {...(over.waiting === undefined ? {} : { waiting: over.waiting })}
      onOpen={over.onOpen ?? vi.fn()}
      driver={{ loadList: vi.fn(), loadMoreSessions: vi.fn() } as never}
    />
  )
  const nav = () => screen.getByRole('navigation', { name: '会话列表' })
  const rows = () => [...nav().querySelectorAll<HTMLElement>('.omne-session-item')]
  const drawn = () => [...nav().querySelectorAll('li')].map(row => row.textContent ?? '')

  it('is one list: no tabs by relation, no child, nothing set in and no word of relation', () => {
    render(view(listOf(ALL)))
    expect(screen.queryByRole('radiogroup')).toBeNull()
    expect(drawn()).toEqual(['会话 b', '会话 a', '会话 e'])
    expect(nav().textContent).not.toMatch(/子会话|交接而来|主会话/u)
    expect(nav().querySelector('[data-level]')).toBeNull()
  })

  it('says under the title how long ago it was last active, and keeps the exact time in its hint', () => {
    vi.useFakeTimers({ now: NOON, toFake: ['Date'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const today = at(0)
    render(
      view(
        listOf([
          item('a', { lastActivityAt: today }),
          item('b', { lastActivityAt: at(1) }),
          item('c', { lastActivityAt: at(3) }),
          item('d'),
        ]),
      ),
    )
    expect(drawn()).toEqual(['会话 a3 小时前', '会话 b1 天前', '会话 c3 天前', '会话 d'])
    expect(rows()[0]?.getAttribute('title')).toBe(formatInstant(encodeInstant(today)))
    expect(rows()[3]?.hasAttribute('title')).toBe(false)
  })

  it('says before that the main workspace the session works in; a session that works in none says nothing', () => {
    vi.useFakeTimers({ now: NOON, toFake: ['Date'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const [shop, docs] = ['shop', 'docs'].map(name => ({ workspace: `wsp_${name}`, name }))
    render(
      view(
        listOf([
          item('a', { lastActivityAt: at(0), workspaces: [docs!, shop!] }),
          item('b', { workspaces: [shop!] }),
          item('c', { workspaces: [] }),
        ]),
      ),
    )
    const notes = rows().map(row => row.querySelector('.omne-session-item-note')?.textContent)
    expect(notes).toEqual(['docs 3 小时前', 'shop ', undefined])
  })

  it('says in amber what a session waits for the person to do; a state that is not normal comes first', () => {
    const waiting = new Map<string, StateLabel>([
      [id('a'), 'reply'],
      [id('b'), 'approval'],
    ])
    render(view(listOf([item('a'), item('b', { lifecycle: 'frozen' }), item('c')]), { waiting }))
    const tails = rows().map(row => row.querySelector('.omne-session-item-tail'))
    expect(tails.map(tail => tail?.textContent)).toEqual(['待回复', '已冻结', ''])
    expect(tails[0]?.querySelector('[data-state-word="reply"]')).not.toBeNull()
  })

  it('says at the end of a row only what is not usual: a state, that nobody attends it, or the Agent it is with', () => {
    render(
      view(
        listOf([
          item('a'),
          item('b', { definition: 'av-editor' }),
          item('c', { attendance: 'unattended', definition: 'av-editor' }),
          item('d', { lifecycle: 'frozen', attendance: 'unattended' }),
        ]),
        { usual: 'coding' },
      ),
    )
    const tails = rows().map(row => row.querySelector('.omne-session-item-tail')?.textContent)
    expect(tails).toEqual(['', 'av-editor', '无人值守', '已冻结'])
  })

  it('names no Agent while the server has not said which one is usual', () => {
    render(view(listOf([item('a'), item('b', { definition: 'av-editor' })])))
    expect(nav().textContent).not.toContain('av-editor')
  })

  it('selects the row it is told is current, and opens the session of the row a person picks', () => {
    const onOpen = vi.fn()
    render(view(listOf([A, B]), { current: id('b'), onOpen }))
    expect(rows().map(row => row.getAttribute('aria-current'))).toEqual([null, 'true'])
    fireEvent.click(screen.getByRole('button', { name: '会话 a' }))
    expect(onOpen).toHaveBeenCalledWith(id('a'))
  })

  it('only a session that comes in above the rows already shown arrives; the first page and rows read on the end do not', () => {
    const arriving = () =>
      rows()
        .map(row => row.closest('li'))
        .filter(row => row?.hasAttribute('data-arriving'))
        .map(row => row?.textContent?.slice(0, 4))
    const C = item('e')
    const { rerender } = render(view(listOf([A, B])))
    expect(arriving()).toEqual([])
    rerender(view(listOf([A, B, C])))
    expect(arriving()).toEqual([])
    const D = item('f')
    rerender(view(listOf([D, A, B, C])))
    expect(arriving()).toEqual(['会话 f'])
  })

  it('a session that arrives above opens its own room first, then rises; no row is moved over another', () => {
    const tokens = document.createElement('style')
    tokens.textContent =
      '* { --omne-motion-layout: 300ms; --omne-motion-enter: 240ms; --omne-motion-ease-enter: ease-out }'
    document.head.append(tokens)
    const played: { node: Element; frames: Keyframe[]; options: KeyframeAnimationOptions }[] = []
    const animate = vi.spyOn(Element.prototype, 'animate').mockImplementation(function (
      this: Element,
      frames,
      options,
    ) {
      played.push({
        node: this,
        frames: frames as Keyframe[],
        options: options as KeyframeAnimationOptions,
      })
      return { cancel: () => undefined } as Animation
    })
    onTestFinished(() => {
      animate.mockRestore()
      tokens.remove()
    })
    const { rerender } = render(view(listOf([A, B])))
    expect(played).toEqual([])
    const D = item('f')
    rerender(view(listOf([D, A, B])))
    expect(played.map(({ node }) => node.textContent?.slice(0, 4))).toEqual(['会话 f'])
    const [{ node, frames, options }] = played as [(typeof played)[number]]
    expect(node.hasAttribute('data-glide-row')).toBe(true)
    expect(frames[0]).toMatchObject({ height: '0px', paddingBlock: '0px', opacity: 0 })
    expect(frames[1]).toMatchObject({ opacity: 0, offset: 300 / 540 })
    expect(frames[2]).toMatchObject({ opacity: 1, translate: '0 0' })
    expect(options.duration).toBe(540)
  })
})

describe('会话列表按一个工作区筛', () => {
  const SHOP = { workspace: 'wsp_shop', name: 'shop' }
  const DOCS = { workspace: 'wsp_docs', name: 'docs' }
  const answered = (
    rows: Parameters<typeof listPage>[0],
    workspaces?: readonly object[],
    more = {},
  ) => {
    const { outcome, body } = listPage(rows)
    return { outcome, body: workspaces === undefined ? body : { ...body, workspaces, ...more } }
  }
  const filter = () => screen.queryByRole('combobox', { name: '列出哪个工作区的会话' })
  const titles = () =>
    [...list().querySelectorAll('.omne-session-item-title')].map(e => e.textContent)
  async function pick(name: string): Promise<void> {
    fireEvent.keyDown(filter()!, { key: 'Enter' })
    fireEvent.click(await screen.findByRole('option', { name }))
    await settle()
  }
  async function mounted(workspaces?: readonly object[], more = {}) {
    const fake = createFakeClient()
    const { root } = await mountModule(fake.client, TENANT)
    const read = await fake.next('list-sessions')
    expect(read.body).toMatchObject({ cursor: null, conversations: true, withWorkspaces: true })
    expect(read.body).not.toHaveProperty('workspace')
    read.answer(answered([listed('ses_a', '甲'), listed('ses_b', '乙')], workspaces, more))
    await settle()
    return { fake, root }
  }

  it.each([
    ['服务端没说有哪些', undefined],
    ['一个都没用过', []],
    ['只用过一个', [SHOP]],
  ])('%s：没有这个下拉', async (_, workspaces) => {
    await mounted(workspaces)
    expect(titles()).toEqual(['甲', '乙'])
    expect(filter()).toBeNull()
  })

  it('用过两个：顶上写「全部工作区」；选一个就只列它的，由服务端筛；选回全部时不再问', async () => {
    const { fake } = await mounted([SHOP, DOCS])
    expect(filter()?.textContent).toBe('全部工作区')
    expect(filter()?.closest('.omne-sessions-workspace')?.nextElementSibling).toBe(list())
    await pick('docs')
    const narrowed = await fake.next('list-sessions')
    expect(narrowed.body).toMatchObject({
      cursor: null,
      conversations: true,
      workspace: 'wsp_docs',
    })
    narrowed.answer(answered([listed('ses_b', '乙')]))
    await settle()
    expect(filter()?.textContent).toBe('docs')
    expect(titles()).toEqual(['乙'])
    const before = fake.calls.filter(call => call.operation === 'list-sessions').length
    await pick('全部工作区')
    expect(titles()).toEqual(['甲', '乙'])
    expect(fake.calls.filter(call => call.operation === 'list-sessions')).toHaveLength(before)
  })

  it('筛着的那个工作区不再有会话时，下拉还写着它，选得回全部', async () => {
    const { fake } = await mounted([SHOP, DOCS])
    await pick('docs')
    ;(await fake.next('list-sessions')).answer(answered([]))
    await settle()
    fireEvent.focus(window)
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, BACK_SETTLE_MS + 20))
    })
    ;(await fake.next('list-sessions')).answer(answered([listed('ses_a', '甲')], [SHOP]))
    ;(await fake.next('list-sessions')).answer(answered([]))
    await settle()
    expect(filter()?.textContent).toBe('docs')
    expect(titles()).toEqual([])
    await pick('全部工作区')
    expect(filter()).toBeNull()
    expect(titles()).toEqual(['甲'])
  })

  it('服务端没列全时，列表末尾写明没有列全、列了几个；列全了不写', async () => {
    for (const more of [true, false]) {
      await mounted([SHOP, DOCS], more ? { moreWorkspaces: true } : {})
      fireEvent.keyDown(filter()!, { key: 'Enter' })
      expect(await screen.findAllByRole('option')).toHaveLength(3)
      expect(screen.queryByText('没有列全，列出了 2 个') !== null).toBe(more)
      cleanup()
    }
  })

  it('没记下名字的工作区照工作区列表里的名字写；列表里也没有时写明没记下，不当成没有工作区', async () => {
    const lost = { workspace: 'wsp_lost', name: null }
    const old = { workspace: 'wsp_shop', name: null }
    const { root, fake } = await mounted([old, lost])
    fireEvent.focus(window)
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, BACK_SETTLE_MS + 20))
    })
    const rows = [
      { ...listed('ses_a', '甲'), workspaces: [old] },
      { ...listed('ses_b', '乙'), workspaces: [lost] },
      { ...listed('ses_c', '丙'), workspaces: [] },
    ]
    ;(await fake.next('list-sessions')).answer(answered(rows, [old, lost]))
    const choice = { instance: 'i', selectable: true as const, note: null }
    await act(async () => {
      providerOf(root, TAKEN.workspaceChoices).attach({
        list: async () => ({
          kind: 'listed',
          choices: [{ ...choice, workspace: 'wsp_shop', label: 'shop', path: '/srv/shop' }],
        }),
      })
    })
    await settle()
    expect(
      [...list().querySelectorAll('.omne-session-item-workspace')].map(e => e.textContent),
    ).toEqual(['shop', '没记下名字的工作区'])
    fireEvent.keyDown(filter()!, { key: 'Enter' })
    expect((await screen.findAllByRole('option')).map(option => option.textContent)).toEqual([
      '全部工作区',
      'shop',
      '没记下名字的工作区',
    ])
  })

  it('两个同名的工作区照工作区列表里的目录分开', async () => {
    const other = { workspace: 'wsp_other', name: 'shop' }
    const { root } = await mounted([SHOP, other])
    const choice = { instance: 'i', selectable: true as const, note: null }
    await act(async () => {
      providerOf(root, TAKEN.workspaceChoices).attach({
        list: async () => ({
          kind: 'listed',
          choices: [{ ...choice, workspace: 'wsp_shop', label: 'shop', path: '/srv/shop' }],
        }),
      })
    })
    await settle()
    fireEvent.keyDown(filter()!, { key: 'Enter' })
    expect((await screen.findAllByRole('option')).map(option => option.textContent)).toEqual([
      '全部工作区',
      '/srv/shop',
      'shop（wsp_other）',
    ])
  })
})
