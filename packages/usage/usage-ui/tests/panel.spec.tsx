// @vitest-environment happy-dom
import type { Context } from '@deepseek-ai/cordis'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ShellAssemblyError } from '@omne-harness/shell-contract'
import { encodeInstant, type Instant } from '@omne-harness/utc-instant'
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { usageProtocol } from '@omne-harness/usage-protocol'
import {
  createUsageUiModule,
  memoryLayoutStore,
  usageWidget,
  type UsageUiOptions,
} from '../src/cordis.tsx'
import type { Layouts } from '../src/index.ts'
import { Present, storedLayouts, USAGE_LAYOUTS_KEY } from '../src/index.ts'
import { SINGLE_CARDS, stubCharts, TENANT } from './fixtures/dom.ts'
import { fakeUsage, type Answer, type Call } from './fixtures/fake-usage.ts'
import { startShell } from './fixtures/reference-shell.tsx'

beforeAll(stubCharts, 60_000)
afterEach(cleanup)

/** Until the page has not changed for three turns of the event loop: counted in turns, never in milliseconds, so a busy machine only makes it slower. */
const settle = () =>
  act(async () => {
    let quiet = 0
    const changes = new MutationObserver(() => {
      quiet = 0
    })
    changes.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    })
    try {
      for (let turn = 0; quiet < 3 && turn < 500; turn += 1) {
        quiet += 1
        await new Promise(resolve => setTimeout(resolve, 0))
      }
    } finally {
      changes.disconnect()
    }
  })

async function page(
  options: UsageUiOptions = {},
  answer?: (call: Call) => Answer | undefined,
  extra?: (ctx: Context) => void,
) {
  const { root, shell } = await startShell()
  shell.tenant = TENANT
  const fake = fakeUsage(answer)
  await serveProtocol(root, usageProtocol, fake.client)
  const store = options.store ?? memoryLayoutStore()
  await root.plugin(createUsageUiModule({ layouts: SINGLE_CARDS, ...options, store }))
  if (extra !== undefined) await root.plugin({ name: 'extra', inject: ['shell'], apply: extra })
  render(<>{shell.items('pages')[0]?.render({ scope: TENANT })}</>)
  await settle()
  return { shell, fake, store }
}

const widgets = () =>
  [...document.querySelectorAll<HTMLElement>('.usage-card')].map(card => card.dataset['widget'])
const card = (id: string) => document.querySelector<HTMLElement>(`.usage-card[data-widget="${id}"]`)
const click = async (name: string, within?: HTMLElement | null) => {
  const scope = within ?? document.body
  const button = [...scope.querySelectorAll('button')].find(node => node.textContent === name)
  if (button === undefined) throw new Error(`no button ${name}`)
  fireEvent.click(button)
  await settle()
}
const bar = () => {
  const header = document.querySelector<HTMLElement>('.usage-panel-bar')
  if (header === null) throw new Error('no panel bar')
  return header
}
/** Opens the panel's `⋯` and gives its menu. */
const openMenu = async () => {
  fireEvent.pointerDown(within(bar()).getByRole('button', { name: '更多' }), {
    button: 0,
    ctrlKey: false,
  })
  await settle()
  return screen.getByRole('menu')
}
const menuItems = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map(item => item.textContent)
/** Chooses an item of the panel's `⋯`. */
const fromMenu = async (name: string) => {
  fireEvent.click(within(await openMenu()).getByRole('menuitem', { name }))
  await settle()
}
/** Opens the `⋯` of one card while editing and gives its menu. */
const openCard = async (id: string) => {
  const trigger = card(id)?.querySelector<HTMLElement>('.usage-card-menu')
  if (trigger === null || trigger === undefined) throw new Error(`no menu on ${id}`)
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
  await settle()
  return screen.getByRole('menu')
}
/** Chooses an item of a card's `⋯`. */
const onCard = async (id: string, name: string) => {
  fireEvent.click(within(await openCard(id)).getByRole('menuitem', { name }))
  await settle()
}
/** Opens a submenu of a card's `⋯` and gives its choices. */
const subOf = async (id: string, name: string) => {
  fireEvent.keyDown(within(await openCard(id)).getByRole('menuitem', { name }), {
    key: 'ArrowRight',
  })
  await settle()
  const menus = screen.getAllByRole('menu')
  return menus[menus.length - 1] as HTMLElement
}
const radios = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitemradio')
    .map(item => [item.textContent, item.getAttribute('aria-checked')])
/** Picks one choice in a submenu of a card's `⋯`. */
const pickOn = async (id: string, sub: string, name: string) => {
  fireEvent.click(within(await subOf(id, sub)).getByRole('menuitemradio', { name }))
  await settle()
}
const addTrigger = () => screen.queryByRole('combobox', { name: '加一张' })
/** Adds a card from the panel's foot. */
const add = async (name: string) => {
  const trigger = addTrigger()
  if (trigger === null) throw new Error('no 加一张')
  fireEvent.keyDown(trigger, { key: 'Enter' })
  fireEvent.click(await screen.findByRole('option', { name }))
  await settle()
}
/** Presses 恢复默认 and then confirms it. */
const reset = async () => {
  await click('恢复默认')
  expect(screen.getByText('你摆的卡片、宽度与画法都会丢掉，回到默认。')).toBeTruthy()
  await click('恢复默认')
}

const DEFAULT = [
  'usage.summary',
  'usage.tokens',
  'usage.by-model',
  'usage.cache',
  'usage.latency',
  'usage.tools',
]

describe('the panel is the charts-first set of widgets in the order of its layout (C28)', () => {
  it('shows the cards in the order of the layout, each with its own default drawing', async () => {
    await page()
    expect(widgets()).toEqual(DEFAULT)
    expect(card('usage.summary')?.textContent).toContain('0.012 USD')
    expect(card('usage.tokens')?.querySelector('.recharts-bar')).not.toBeNull()
    expect(card('usage.by-model')?.querySelector('.omne-share-bar')).not.toBeNull()
    expect(card('usage.cache')?.querySelector('.recharts-line')).not.toBeNull()
  })

  it('takes the layout the assembly gives when the user has changed nothing', async () => {
    const layouts: Layouts = {
      tenant: [{ widget: 'usage.by-model', width: 3, presentation: 'usage.share-list' }],
    }
    await page({ layouts })
    expect(widgets()).toEqual(['usage.by-model'])
    expect(card('usage.by-model')?.querySelector('.usage-share-list')).not.toBeNull()
  })

  it('edits: moves, removes, adds, resizes and changes the presentation, each saved; resets to the default', async () => {
    const { store } = await page()
    await fromMenu('编辑面板')
    await onCard('usage.summary', '下移')
    expect(widgets().slice(0, 2)).toEqual(['usage.tokens', 'usage.summary'])
    await onCard('usage.summary', '上移')
    expect(widgets().slice(0, 2)).toEqual(['usage.summary', 'usage.tokens'])
    await onCard('usage.tools', '去掉')
    expect(widgets()).toEqual(DEFAULT.slice(0, 5))
    await add('工具执行')
    expect(widgets()).toEqual(DEFAULT)
    await pickOn('usage.cache', '宽度', '宽')
    expect(card('usage.cache')?.dataset['width']).toBe('3')
    await pickOn('usage.tokens', '画法', '面积')
    expect(card('usage.tokens')?.querySelector('.recharts-area')).not.toBeNull()
    expect(card('usage.tokens')?.querySelector('.recharts-bar')).toBeNull()
    expect(store.read().tenant?.find(item => item.widget === 'usage.tokens')).toEqual({
      widget: 'usage.tokens',
      width: 2,
      presentation: 'usage.area',
    })
    await reset()
    expect(widgets()).toEqual(DEFAULT)
    expect(store.read().tenant).toBeUndefined()
    expect(card('usage.tokens')?.querySelector('.recharts-bar')).not.toBeNull()
  })

  it('keeps the first and last widget where they are when moved past the end', async () => {
    await page()
    await fromMenu('编辑面板')
    const first = within(await openCard('usage.summary')).getByRole('menuitem', { name: '上移' })
    expect(first.getAttribute('aria-disabled')).toBe('true')
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await settle()
    const last = within(await openCard('usage.tools')).getByRole('menuitem', { name: '下移' })
    expect(last.getAttribute('aria-disabled')).toBe('true')
  })
})

describe('each item of a layout by the rows of T8 (C28)', () => {
  it('a widget no longer registered is a placeholder that can be removed', async () => {
    const store = memoryLayoutStore({
      tenant: [
        { widget: 'gone.widget', width: 1, presentation: null },
        { widget: 'usage.summary', width: 3, presentation: null },
      ],
    })
    await page({ store })
    expect(card('gone.widget')?.textContent).toContain('这张卡片现在用不了')
    const note = within(card('gone.widget') as HTMLElement).getByRole('status')
    expect(note.getAttribute('data-tone')).toBe('caution')
    await click('去掉', card('gone.widget'))
    expect(widgets()).toEqual(['usage.summary'])
    expect(store.read().tenant?.map(item => item.widget)).toEqual(['usage.summary'])
  })

  it('keeps a change of the layout in the preference store, and a page opened later reads it back', async () => {
    const kept = new Map<string, string>()
    const preferences = {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    }
    const store = storedLayouts(() => preferences)
    store.write({
      tenant: [
        { widget: 'gone.widget', width: 1, presentation: null },
        { widget: 'usage.summary', width: 3, presentation: null },
      ],
    })
    await page({ store })
    await click('去掉', card('gone.widget'))
    cleanup()
    await page({ store: storedLayouts(() => preferences) })
    expect(widgets()).toEqual(['usage.summary'])
    expect(JSON.parse(kept.get(USAGE_LAYOUTS_KEY) ?? 'null')).toEqual({
      tenant: [{ widget: 'usage.summary', width: 3, presentation: null }],
    })
  })

  it('a chosen presentation no longer registered gives the default with a note', async () => {
    const store = memoryLayoutStore({
      tenant: [{ widget: 'usage.tokens', width: 2, presentation: 'gone.drawing' }],
    })
    await page({ store })
    expect(card('usage.tokens')?.textContent).toContain('所选的画法不在了')
    expect(card('usage.tokens')?.querySelector('.recharts-bar')).not.toBeNull()
    await click('去掉', card('usage.tokens'))
    expect(card('usage.tokens')?.textContent).not.toContain('所选的画法不在了')
    expect(store.read().tenant).toEqual([{ widget: 'usage.tokens', width: 2, presentation: null }])
  })

  it('a widget whose declared default is not registered either is a placeholder', async () => {
    const store = memoryLayoutStore({
      tenant: [{ widget: 'test.orphan', width: 1, presentation: null }],
    })
    await page({ store }, undefined, ctx =>
      usageWidget.contribute(ctx.shell, 'tenant', {
        id: 'test.orphan',
        order: 9,
        label: '孤儿',
        render: () => (
          <Present
            shape="series"
            fallback="nobody.draws"
            label="孤儿"
            data={{ series: [], rows: [] }}
          />
        ),
      }),
    )
    expect(card('test.orphan')?.textContent).toContain('这张卡片现在画不出来')
    await click('去掉', card('test.orphan'))
    expect(widgets()).toEqual([])
  })

  it('a widget that throws shows its own error and the others draw', async () => {
    const store = memoryLayoutStore({
      tenant: [
        { widget: 'test.broken', width: 1, presentation: null },
        { widget: 'usage.summary', width: 3, presentation: null },
      ],
    })
    const Broken = () => {
      throw new Error('broken widget')
    }
    await page({ store }, undefined, ctx =>
      usageWidget.contribute(ctx.shell, 'tenant', {
        id: 'test.broken',
        order: 9,
        render: () => <Broken />,
      }),
    )
    expect(card('test.broken')?.textContent).toContain('这张卡片出错了')
    expect(
      card('test.broken')?.querySelector('[data-inline-notice]')?.getAttribute('data-tone'),
    ).toBe('danger')
    expect(card('usage.summary')?.textContent).toContain('0.012 USD')
  })

  it('a widget another module puts under an id the panel holds is a conflict: neither is drawn, the others stay', async () => {
    const { shell } = await page({}, undefined, ctx =>
      usageWidget.contribute(ctx.shell, 'tenant', {
        id: 'usage.summary',
        order: 0,
        render: () => null,
      }),
    )
    expect(shell.conflicts('attached')).toEqual([
      {
        slot: 'attached',
        anchor: 'usage.widget:tenant',
        id: 'usage.summary',
        by: ['extra', 'usage-ui'],
      },
    ])
    expect(card('usage.summary')?.textContent ?? '').not.toContain('0.012 USD')
    expect(card('usage.tokens')?.querySelector('svg')).not.toBeNull()
  })

  it('a second widget of one id from the same module is an assembly error', async () => {
    let thrown: unknown
    await page({}, undefined, ctx => {
      const put = () =>
        usageWidget.contribute(ctx.shell, 'tenant', {
          id: 'test.twice',
          order: 0,
          render: () => null,
        })
      put()
      try {
        put()
      } catch (error) {
        thrown = error
      }
    })
    expect(thrown).toBeInstanceOf(ShellAssemblyError)
    expect(thrown).toMatchObject({ slot: 'attached', id: 'test.twice', reason: 'duplicate' })
  })
})

describe('a read that is refused', () => {
  it('says why on the widget and draws no number', async () => {
    await page({}, call => (call.operation === 'query-usage' ? { outcome: 'denied' } : undefined))
    expect(card('usage.summary')?.textContent).toContain('没有权限，或登录已失效。')
    expect(card('usage.tokens')?.querySelector('.recharts-surface')).toBeNull()
  })

  it('says each reason in its tone: one that may pass offers 重试, one outside the protocol is said plainly, without its name', async () => {
    let outcome = 'unavailable'
    const { fake } = await page({}, call =>
      call.operation === 'query-usage' ? { outcome } : undefined,
    )
    const notice = () =>
      card('usage.tokens')?.querySelector<HTMLElement>('[data-inline-notice]') ?? null
    expect(notice()?.getAttribute('data-tone')).toBe('caution')
    expect(notice()?.textContent).toContain('连不上服务，稍后再试。')
    const before = fake.calls.length
    outcome = 'strange'
    await click('重试', card('usage.tokens'))
    expect(fake.calls.length).toBeGreaterThan(before)
    expect(notice()?.getAttribute('data-tone')).toBe('danger')
    expect(notice()?.textContent).toContain('读取没有成功。')
    expect(within(notice() as HTMLElement).queryByText('详情')).toBeNull()
    expect(within(notice() as HTMLElement).queryByRole('button', { name: '重试' })).toBeNull()
    outcome = 'denied'
    await fromMenu('刷新')
    expect(notice()?.getAttribute('data-tone')).toBe('neutral')
  })

  it('the page has the page header of every page: 用量, and the range and ⋯ at its end', async () => {
    await page()
    const header = document.querySelector('.page-header')
    expect(header?.querySelector('h1')?.textContent).toBe('用量')
    expect(header?.querySelector('.page-header-actions')?.contains(bar())).toBe(true)
    expect(document.querySelectorAll('h2')).toHaveLength(0)
  })

  it('another range keeps the cards drawn until its answer is in', async () => {
    const { fake } = await page()
    expect(card('usage.tokens')?.querySelector('.recharts-bar')).not.toBeNull()
    const drawn = card('usage.tokens')?.querySelector('.usage-drawn')
    const thirty = [...document.querySelectorAll('[data-segment]')].find(
      node => node.textContent === '30 天',
    )
    const before = fake.calls.length
    fireEvent.click(thirty as Element)
    expect(document.querySelector('.omne-loading-state')).toBeNull()
    expect(card('usage.tokens')?.querySelector('.recharts-bar')).not.toBeNull()
    await settle()
    expect(fake.calls.length).toBeGreaterThan(before)
    expect(document.querySelector('.omne-loading-state')).toBeNull()
    expect(card('usage.tokens')?.querySelector('.usage-drawn')).toBe(drawn)
  })

  it('reads again on refresh', async () => {
    const { fake } = await page()
    const before = fake.calls.length
    await fromMenu('刷新')
    expect(fake.calls.length).toBeGreaterThan(before)
  })

  it('the top of the panel is the range and one ⋯ (A2): 编辑面板, 完成 while editing, and 刷新', async () => {
    await page()
    const more = within(bar()).getByRole('button', { name: '更多' })
    expect(more.textContent?.trim()).toBe('')
    expect(more.querySelector('svg[data-icon="more"][aria-hidden="true"]')).not.toBeNull()
    expect(
      within(bar())
        .getAllByRole('button')
        .filter(button => !button.hasAttribute('data-segment'))
        .map(button => button.getAttribute('aria-label')),
    ).toEqual(['更多'])
    expect(bar().textContent).not.toMatch(/刷新|编辑面板|完成/u)
    expect(menuItems(await openMenu())).toEqual(['编辑面板', '刷新'])
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑面板' }))
    await settle()
    expect(document.querySelector('.usage-panel')?.getAttribute('data-editing')).toBe('true')
    expect(menuItems(await openMenu())).toEqual(['完成', '刷新'])
    fireEvent.click(screen.getByRole('menuitem', { name: '完成' }))
    await settle()
    expect(document.querySelector('.usage-panel')?.getAttribute('data-editing')).toBe('false')
  })
})

describe('the details of editing (C28)', () => {
  it('shows each card its ⋯ only while editing, named by the widget, and a missing one by its id', async () => {
    const store = memoryLayoutStore({
      tenant: [
        { widget: 'usage.summary', width: 3, presentation: null },
        { widget: 'gone.widget', width: 1, presentation: null },
      ],
    })
    await page({ store })
    expect(document.querySelector('.usage-card-menu')).toBeNull()
    expect(
      within(card('gone.widget') as HTMLElement).getByRole('button', { name: '去掉' }),
    ).toBeTruthy()
    await fromMenu('编辑面板')
    const menu = await openMenu()
    expect(menuItems(menu)).toEqual(['完成', '刷新'])
    fireEvent.keyDown(menu, { key: 'Escape' })
    await settle()
    expect(
      [...document.querySelectorAll('.usage-card-menu')].map(node =>
        node.getAttribute('aria-label'),
      ),
    ).toEqual(['编辑「概览」', '编辑「gone.widget」'])
    expect(document.querySelectorAll('select')).toHaveLength(0)
    expect(menuItems(await openCard('usage.summary'))).toEqual(['上移', '下移', '宽度', '去掉'])
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await settle()
    expect(radios(await subOf('usage.summary', '宽度'))).toEqual([
      ['窄', 'false'],
      ['中', 'false'],
      ['宽', 'true'],
    ])
  })

  it('offers no presentation for a widget that draws itself, and the default first for one that does not', async () => {
    const { store } = await page()
    await fromMenu('编辑面板')
    expect(menuItems(await openCard('usage.summary'))).not.toContain('画法')
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await settle()
    expect(radios(await subOf('usage.tokens', '画法'))).toEqual([
      ['默认', 'true'],
      ['堆叠柱', 'false'],
      ['折线', 'false'],
      ['面积', 'false'],
    ])
    fireEvent.keyDown(screen.getAllByRole('menu')[0] as HTMLElement, { key: 'Escape' })
    await settle()
    await pickOn('usage.tokens', '画法', '折线')
    expect(store.read().tenant?.find(item => item.widget === 'usage.tokens')?.presentation).toBe(
      'usage.line',
    )
    await pickOn('usage.tokens', '画法', '默认')
    expect(
      store.read().tenant?.find(item => item.widget === 'usage.tokens')?.presentation,
    ).toBeNull()
  })

  it('a move keeps the card mounted, so what it holds open stays open', async () => {
    await page()
    await fromMenu('编辑面板')
    const tokens = card('usage.tokens')
    await onCard('usage.tokens', '下移')
    expect(widgets().slice(1, 3)).toEqual(['usage.by-model', 'usage.tokens'])
    expect(card('usage.tokens')).toBe(tokens)
  })

  it('offers to add only the widgets not in the layout, by label or else id, from the shared drop-down', async () => {
    const store = memoryLayoutStore({
      tenant: [{ widget: 'usage.summary', width: 3, presentation: null }],
    })
    await page({ store }, undefined, ctx =>
      usageWidget.contribute(ctx.shell, 'tenant', {
        id: 'test.nameless',
        order: 9,
        render: () => null,
      }),
    )
    await fromMenu('编辑面板')
    const trigger = addTrigger()
    if (trigger === null) throw new Error('no 加一张')
    fireEvent.keyDown(trigger, { key: 'Enter' })
    expect((await screen.findAllByRole('option')).map(option => option.textContent)).toEqual([
      '用了多少',
      '钱花在哪',
      '有没有不对劲',
      '按时间的 token',
      '按模型的 token',
      '缓存读写',
      '延迟',
      '工具执行',
      'test.nameless',
    ])
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })
    await settle()
    expect(widgets()).toEqual(['usage.summary'])
  })

  it('恢复默认 asks first; cancelled, the layout stays; confirmed, the position leaves the stored layouts', async () => {
    const store = memoryLayoutStore({
      tenant: [{ widget: 'usage.summary', width: 3, presentation: null }],
      session: [{ widget: 'usage.tokens', width: 3, presentation: null }],
    })
    await page({ store })
    await fromMenu('编辑面板')
    await click('恢复默认')
    await click('取消')
    expect(Object.keys(store.read())).toEqual(['tenant', 'session'])
    await reset()
    expect(Object.keys(store.read())).toEqual(['session'])
  })

  it('reads again for another range, and at the interval the assembly gives while the page is visible', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] })
    onTestFinished(() => void vi.useRealTimers())
    const { fake } = await page({ refreshMs: 200 })
    const ranges = () =>
      new Set(fake.calls.map(call => encodeInstant((call.body['range'] as { from: Instant }).from)))
    expect(ranges().size).toBe(1)
    const thirty = [...document.querySelectorAll('[data-segment]')].find(
      node => node.textContent === '30 天',
    )
    fireEvent.click(thirty as Element)
    await settle()
    expect(ranges().size).toBe(2)
    expect([...document.querySelectorAll('[data-segment]')].map(node => node.textContent)).toEqual([
      '今天',
      '7 天',
      '30 天',
      '90 天',
    ])
    const before = fake.calls.length
    act(() => void vi.advanceTimersByTime(450))
    await settle()
    expect(fake.calls.length).toBeGreaterThan(before)
  })
})

describe('the labels of the buckets', () => {
  it('names a day by its date and, for today, an hour by its time', async () => {
    await page()
    const rows = () =>
      [...(card('usage.tokens')?.querySelectorAll('table th[scope="row"]') ?? [])].map(
        row => row.textContent ?? '',
      )
    const day = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit' })
    expect(rows()).toEqual(
      ['2026-11-18T16:00:00Z', '2026-11-19T16:00:00Z'].map(at => day.format(new Date(at))),
    )
    const segment = (name: string) =>
      [...document.querySelectorAll('[data-segment]')].find(node => node.textContent === name)
    fireEvent.click(segment('今天') as Element)
    await settle()
    expect(rows().length).toBe(2)
    for (const row of rows()) expect(row).toMatch(/^\d{2}:\d{2}$/u)
    fireEvent.click(segment('90 天') as Element)
    await settle()
    expect(rows().length).toBe(2)
  })
})

describe('what each native widget asks and how it draws by default', () => {
  it.each([
    ['usage.summary', ['source'], null],
    ['usage.latency', ['source'], '.recharts-line'],
    ['usage.tools', ['source'], '.recharts-bar'],
  ])('%s asks for %j and draws %s', async (widget, groupBy, mark) => {
    const store = memoryLayoutStore({ tenant: [{ widget, width: 1, presentation: null }] })
    const { fake } = await page({ store })
    expect(fake.calls.map(call => call.body['groupBy'])).toEqual([groupBy])
    if (mark !== null) expect(card(widget)?.querySelector(mark)).not.toBeNull()
  })
})

describe('a host whose zone is a fixed offset', () => {
  it('still reads: the query names the zone by IANA', async () => {
    const real = Intl.DateTimeFormat.prototype.resolvedOptions
    const resolved = vi
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockImplementation(function (this: Intl.DateTimeFormat) {
        return { ...real.call(this), timeZone: '+08:00' }
      })
    try {
      const { fake } = await page()
      const zones = fake.calls
        .filter(call => call.operation === 'query-usage')
        .map(call => call.body['zone'])
      expect(new Set(zones)).toEqual(new Set(['Etc/GMT-8']))
      expect(card('usage.summary')?.textContent).toContain('0.012 USD')
    } finally {
      resolved.mockRestore()
    }
  })
})

describe('what the panel leaves alone', () => {
  it('lists none of the widgets already in a layout of several, and adds no note when the chosen presentation is there', async () => {
    const store = memoryLayoutStore({
      tenant: [
        { widget: 'usage.summary', width: 3, presentation: null },
        { widget: 'usage.tokens', width: 2, presentation: 'usage.line' },
      ],
    })
    await page({ store })
    expect(card('usage.tokens')?.textContent).not.toContain('所选的画法不在了')
    expect(card('usage.tokens')?.querySelector('.recharts-line')).not.toBeNull()
    await fromMenu('编辑面板')
    const adding = [...document.querySelectorAll('label')].find(node =>
      node.textContent?.startsWith('加一张卡片'),
    )
    const offered = [...(adding?.querySelectorAll('option') ?? [])].map(option => option.value)
    expect(offered).not.toContain('usage.summary')
    expect(offered).not.toContain('usage.tokens')
  })

  it('reads at the interval only while the page is visible, and stops when the panel is gone', async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    onTestFinished(() => void vi.useRealTimers())
    let fake: Awaited<ReturnType<typeof page>>['fake']
    try {
      fake = (await page({ refreshMs: 30 })).fake
      const before = fake.calls.length
      act(() => void vi.advanceTimersByTime(100))
      await settle()
      expect(fake.calls.length).toBe(before)
    } finally {
      Reflect.deleteProperty(document, 'visibilityState')
    }
    const cleared = vi.spyOn(globalThis, 'clearInterval')
    cleanup()
    expect(cleared).toHaveBeenCalled()
    cleared.mockRestore()
    const after = fake.calls.length
    act(() => void vi.advanceTimersByTime(100))
    await settle()
    expect(fake.calls.length).toBe(after)
  })
})
