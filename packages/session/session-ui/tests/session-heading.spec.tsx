// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { createFakeClient } from './fixtures/fake-client.ts'
import { listed, listPage, page } from './fixtures/frames.ts'
import { mountModule, providerOf, TAKEN } from './fixtures/shell.tsx'
import { providedOn } from '@omne-harness/shell-contract/testing'
import { sessionModelChoiceKey } from '../src/module.tsx'
import { BACK_SETTLE_MS } from '../src/model/session-driver.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const LONG = `ses_${'0123456789abcdef'.repeat(4)}`

type SeatProps = ComponentProps<typeof import('@omne-harness/ui-kit').FigureSeat>
const seats = vi.hoisted(() => [] as SeatProps[])

vi.mock('@omne-harness/ui-kit', async importOriginal => {
  const kit = await importOriginal<typeof import('@omne-harness/ui-kit')>()
  return {
    ...kit,
    FigureSeat: (props: SeatProps) => {
      seats.push(props)
      return kit.FigureSeat(props)
    },
  }
})

afterEach(() => {
  cleanup()
  seats.length = 0
  vi.restoreAllMocks()
})

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

function heading(): HTMLElement {
  const banner = screen.getByRole('region', { name: '对话' }).querySelector('header')
  if (banner === null) throw new Error('no page header')
  return banner
}

async function openLong(fake: ReturnType<typeof createFakeClient>): Promise<Context> {
  return (await mountLong(fake)).root
}

async function mountLong(fake: ReturnType<typeof createFakeClient>) {
  const mounted = await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([listed(LONG, 'say hello')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: /say hello/ }))
  await settle()
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page([], '1') })
  await settle()
  return mounted
}

async function openMore(): Promise<HTMLElement> {
  fireEvent.pointerDown(within(heading()).getByRole('button', { name: '更多' }), {
    button: 0,
    ctrlKey: false,
  })
  return screen.findByRole('menu')
}

it('页头：主标题是列表里的名字；常驻的只有标题与座位，标识与归档收进「更多」', async () => {
  const fake = createFakeClient()
  await openLong(fake)
  const banner = heading()
  expect(within(banner).getByRole('heading').textContent).toBe('say hello')
  expect(banner.textContent).not.toContain(LONG.slice(0, 12))
  expect(within(banner).queryByRole('button', { name: '归档' })).toBeNull()
  expect(within(banner).queryByRole('button', { name: '复制会话标识' })).toBeNull()
  const menu = await openMore()
  const id = within(menu).getByTitle(LONG)
  expect(id.textContent).toBe(`${LONG.slice(0, 12)}…`)
  expect(id.previousElementSibling?.textContent).toBe('会话标识')
  expect(
    within(menu)
      .getAllByRole('menuitem')
      .map(item => item.textContent),
  ).toEqual(['复制会话标识', '置顶', '改标题', '归档'])
})

it('「更多」里复制会话标识：复制整串，菜单不收，复制成了是这一项的对勾，不另写字', async () => {
  const writeText = vi.fn(async (_text: string) => undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  const fake = createFakeClient()
  await openLong(fake)
  const menu = await openMore()
  await act(async () =>
    fireEvent.click(within(menu).getByRole('menuitem', { name: '复制会话标识' })),
  )
  expect(writeText).toHaveBeenCalledWith(LONG)
  expect(screen.getByRole('menu')).toBe(menu)
  const item = within(menu).getByRole('menuitem', { name: '已复制会话标识' })
  expect([item.textContent, item.querySelector('svg')?.dataset['icon']]).toEqual([
    '复制会话标识',
    'done',
  ])
})

it('「更多」里归档：不问，按下就发；撤回了什么是页头里出现一次的回执，人的下一个动作把它收走；列表重读', async () => {
  const fake = createFakeClient()
  await openLong(fake)
  const menu = await openMore()
  fireEvent.click(within(menu).getByRole('menuitem', { name: '归档' }))
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
  const archive = await fake.next('archive-session')
  expect(archive.body).toMatchObject({ session: LONG })
  archive.answer({
    outcome: 'succeeded',
    body: { kind: 'archived', controlId: 'c', runs: 1, backgroundCalls: 2 },
  })
  await settle()
  const said = [...heading().querySelectorAll('.omne-session-receipt')]
  expect(said.map(node => [node.getAttribute('role'), node.textContent])).toEqual([
    ['status', '归档时收起了 1 轮，撤回了 2 项后台调用'],
  ])
  const reread = await fake.next('list-sessions')
  expect(reread.body).toMatchObject({ cursor: null })
  reread.answer(listPage([]))
  await settle()
  expect(heading().textContent).toContain('say hello')
  expect(heading().textContent).not.toContain('新会话')
  fireEvent.keyDown(document.body, { key: 'Tab' })
  expect(heading().querySelector('.omne-session-receipt')).toBeNull()
})

it('归档打开的会话：留在这一页，转写照读；输入框换成一行「这段会话已归档。」加「恢复」；恢复后输入框回来、焦点在里面', async () => {
  const fake = createFakeClient()
  await openLong(fake)
  const composer = () => screen.queryByRole('textbox', { name: '输入消息' })
  expect(composer()).not.toBeNull()
  fireEvent.click(within(await openMore()).getByRole('menuitem', { name: '归档' }))
  ;(await fake.next('archive-session')).answer({
    outcome: 'succeeded',
    body: { kind: 'archived', controlId: 'c', runs: 0, backgroundCalls: 0 },
  })
  await settle()
  ;(await fake.next('list-sessions')).answer(listPage([]))
  await settle()
  expect(composer()).toBeNull()
  const line = screen.getByText('这段会话已归档。', { exact: false })
  expect(line.closest('[role="status"]')).toBe(line)
  expect(
    within(line)
      .getAllByRole('button')
      .map(button => button.textContent),
  ).toEqual(['恢复'])
  expect(screen.getByRole('region', { name: '对话' }).querySelector('header')).not.toBeNull()
  const back = within(line).getByRole('button', { name: '恢复' })
  back.focus()
  fireEvent.click(back)
  const restore = await fake.next('unarchive-session')
  expect(restore.body).toMatchObject({ session: LONG })
  restore.answer({ outcome: 'succeeded', body: { kind: 'unarchived', controlId: 'c' } })
  await settle()
  expect(screen.queryByText('这段会话已归档。', { exact: false })).toBeNull()
  expect(document.activeElement).toBe(composer())
  ;(await fake.next('list-sessions')).answer(listPage([listed(LONG, 'say hello')]))
  await settle()
  expect(document.activeElement).toBe(composer())
})

const archivedHere = {
  outcome: 'succeeded',
  body: {
    sessions: [
      {
        session: LONG,
        createdAt: null,
        lastActivityAt: null,
        lifecycle: 'archived',
        title: 'say hello',
        archivedAt: null,
        archivedBy: 'person',
      },
    ],
    next: null,
    completeness: 'complete',
  },
}

it('别处归档了打开的会话：回到前台重读的列表里没有它，就读已归档的行，输入框换成「这段会话已归档。」加「恢复」（UR-0709）', async () => {
  const fake = createFakeClient()
  await openLong(fake)
  act(() => void window.dispatchEvent(new Event('focus')))
  await act(() => new Promise(resolve => setTimeout(resolve, BACK_SETTLE_MS * 2)))
  ;(await fake.next('list-sessions')).answer(listPage([]))
  await settle()
  ;(await fake.next('list-archived-sessions')).answer(archivedHere)
  await settle()
  expect(screen.queryByRole('textbox', { name: '输入消息' })).toBeNull()
  const line = screen.getByText('这段会话已归档。', { exact: false })
  expect(within(line).getByRole('button', { name: '恢复' })).toBeTruthy()
})

it('别处又恢复了：回到前台重读的列表里又有它，再读已归档的行，输入框回来（UR-0709）', async () => {
  const fake = createFakeClient()
  await openLong(fake)
  const comeBack = async () => {
    act(() => void window.dispatchEvent(new Event('focus')))
    await act(() => new Promise(resolve => setTimeout(resolve, BACK_SETTLE_MS * 2)))
  }
  await comeBack()
  ;(await fake.next('list-sessions')).answer(listPage([]))
  await settle()
  ;(await fake.next('list-archived-sessions')).answer(archivedHere)
  await settle()
  expect(screen.queryByRole('textbox', { name: '输入消息' })).toBeNull()
  await comeBack()
  ;(await fake.next('list-sessions')).answer(listPage([listed(LONG, 'say hello')]))
  await settle()
  ;(await fake.next('list-archived-sessions')).answer({
    outcome: 'succeeded',
    body: { sessions: [], next: null, completeness: 'complete' },
  })
  await settle()
  expect(screen.queryByText('这段会话已归档。', { exact: false })).toBeNull()
  expect(screen.getByRole('textbox', { name: '输入消息' })).toBeTruthy()
})

it('发一句被拒为已归档：重读列表，同样换成已归档的那一行（UR-0709）', async () => {
  const fake = createFakeClient()
  await openLong(fake)
  const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '输入消息' })
  fireEvent.change(box, { target: { value: '还在吗' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  ;(await fake.next('send-input')).answer({ outcome: 'archived' })
  await settle()
  ;(await fake.next('list-sessions')).answer(listPage([]))
  await settle()
  ;(await fake.next('list-archived-sessions')).answer(archivedHere)
  await settle()
  expect(screen.queryByRole('textbox', { name: '输入消息' })).toBeNull()
  expect(screen.getByText('这段会话已归档。', { exact: false })).toBeTruthy()
})

it('恢复没有成：那一行还在，写明原因，输入框不回来', async () => {
  const fake = createFakeClient()
  await openLong(fake)
  fireEvent.click(within(await openMore()).getByRole('menuitem', { name: '归档' }))
  ;(await fake.next('archive-session')).answer({
    outcome: 'succeeded',
    body: { kind: 'already-archived', controlId: 'c' },
  })
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '恢复' }))
  ;(await fake.next('unarchive-session')).answer({ outcome: 'conflict' })
  await settle()
  expect(document.querySelector('.omne-session-archived')?.textContent).toBe(
    '这段会话已归档。撤销归档没有完成：和服务端已有的记录冲突。恢复',
  )
  expect(screen.queryByRole('textbox', { name: '输入消息' })).toBeNull()
})

it('收进「更多」的选择在最上面，会话标识在分隔线之后，改标题与归档最后', async () => {
  layOut(560)
  const fake = createFakeClient()
  await openWithChoices(fake)
  const menu = await openMore()
  const order = [...menu.querySelectorAll('[role="menuitem"], [role="separator"], dl')].map(node =>
    node.getAttribute('role') === 'separator' ? '—' : (node.textContent ?? ''),
  )
  expect(order).toEqual([
    '模型gpt-x',
    '推理强度默认',
    '权限处理需要时问我',
    '—',
    `会话标识${LONG.slice(0, 12)}…`,
    '复制会话标识',
    '—',
    '置顶',
    '改标题',
    '归档',
  ])
})

it('观察：在连时页头什么都不画；断开重连时页头下面一行中性的字，不写第几次', async () => {
  const fake = createFakeClient()
  await openLong(fake)
  const page = screen.getByRole('region', { name: '对话' })
  expect(page.textContent).not.toContain('正在连接')
  expect(page.textContent).not.toContain('重连')
  const observation = fake.observations[0]
  if (observation === undefined) throw new Error('no observation')
  act(() => observation.end({ kind: 'uncertain' }))
  await settle()
  const line = page.querySelector('.omne-session-connection')
  expect(line?.textContent).toBe('更新断开了，正在重连……')
  expect(line?.getAttribute('role')).toBe('status')
  expect(page.querySelectorAll('.omne-session-connection').length).toBe(1)
  expect(heading().contains(line ?? null)).toBe(false)
  expect(line?.parentElement?.classList.contains('omne-session-main')).toBe(true)
})

it('会话不可用（被拒）：页里一句中性的原因，不是红色', async () => {
  const fake = createFakeClient()
  await openLong(fake)
  const observation = fake.observations[0]
  if (observation === undefined) throw new Error('no observation')
  act(() => observation.end({ kind: 'ended', reason: 'denied' }))
  await settle()
  const notice = screen.getByText(/会话不可用/u).closest('[data-tone]')
  expect(notice?.getAttribute('data-tone')).toBe('neutral')
})

it('页头的名字带着这段会话用的是哪份 Agent 定义的提示；会话还不在列表里时没有这句提示', async () => {
  const fake = createFakeClient()
  await openLong(fake)
  const name = () => heading().querySelector('.omne-session-figure-name')
  expect(name()?.textContent).toBe('Agent')
  expect(name()?.getAttribute('title')).toBe('Agent 定义：coding')
  cleanup()
  const fresh = createFakeClient()
  await mountModule(fresh.client, TENANT)
  ;(await fresh.next('list-sessions')).answer(listPage([]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '新建会话' }))
  ;(await fresh.next('create-session')).answer({
    outcome: 'succeeded',
    body: { session: LONG, recovered: false },
  })
  await settle()
  expect(name()?.textContent).toBe('Agent')
  expect(name()?.hasAttribute('title')).toBe(false)
})

it('页头：会话还不在列表里时，主标题是「新会话」', async () => {
  const fake = createFakeClient()
  await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '新建会话' }))
  ;(await fake.next('create-session')).answer({
    outcome: 'succeeded',
    body: { session: LONG, recovered: false },
  })
  await settle()
  expect(within(heading()).getByRole('heading').textContent).toBe('新会话')
})

it('没有会话时没有头部、座位不在，形留在家；主区是共用的空状态，一句话，不画成标题', async () => {
  const fake = createFakeClient()
  const { rerender } = await mountModule(fake.client, undefined)
  const page = () => screen.getByRole('region', { name: '对话' })
  expect(page().querySelector('header')).toBeNull()
  expect(page().querySelector('[data-figure-seat]')).toBeNull()
  expect(page().textContent).toBe('')
  rerender(TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  expect(page().querySelector('header')).toBeNull()
  expect(page().querySelector('[data-figure-seat]')).toBeNull()
  expect(within(page()).queryByRole('heading')).toBeNull()
  expect(page().textContent).toBe('点「新建会话」开始一段对话。')
  const line = within(page()).getByText('点「新建会话」开始一段对话。')
  expect(line.closest('.omne-empty')?.getAttribute('data-empty')).toBe('none')
  expect(seats).toEqual([])
})

it('对话头：页头里放形的座位，名字 header、优先级 2，在正中、名字在它右边；会话打开了才有', async () => {
  const fake = createFakeClient()
  await openLong(fake)
  const seat = () => heading().querySelector('[data-figure-seat]')
  expect(seat()?.getAttribute('data-figure-seat')).toBe('header')
  expect(seats.length).toBeGreaterThan(0)
  expect(seats.every(props => props.name === 'header' && props.priority === 2)).toBe(true)
  expect(seat()?.closest('.omne-session-figure')?.textContent).toBe('Agent')
  expect(seat()?.nextElementSibling?.textContent).toBe('Agent')
  expect([...heading().children].map(child => child.className)).toEqual([
    'omne-session-title',
    'omne-session-figure',
    'omne-session-bar-end',
  ])
  expect(seat()?.closest('.omne-session-heading')).toBeNull()
})

/**
 * The layout a browser would give the heading, which happy-dom does not: the figure and its name 120, the model 200,
 * the workspace 180, the permissions 150, the `⋯` 32; the bar's gap 16, the right end's 8, and `corner` kept clear at the end's far
 * side. The title and the end each have a side column, (row − 120 − 2 × 16) / 2: the end wants 398, 240 with the
 * permissions folded, 32 with both.
 */
/** A receipt is as wide as a long model name; where the stylesheet puts it is read from the stylesheet. */
const RECEIPT_WIDTH = 300
const STYLES = readFileSync('src/view/session-ui.css', 'utf8')
const ruleOf = (selector: string): string =>
  new RegExp(`\\n\\s*${selector.replace(/[[\]().]/gu, '\\$&')} \\{([^}]*)\\}`, 'u').exec(
    STYLES,
  )?.[1] ?? ''
const RECEIPT_POSITION = /position: absolute;/u.test(ruleOf('.omne-session-receipt'))
  ? 'absolute'
  : 'static'

const CHOICE_WIDTHS = [
  ['.omne-session-model', 200],
  ['.omne-session-workspace', 180],
] as const

function layOut(row: number, corner = 0): void {
  const isMore = (element: Element) =>
    element.matches('[aria-label="更多"]') ||
    (element.parentElement?.classList.contains('omne-session-bar-end') === true &&
      element.querySelector('[aria-label="更多"]') !== null)
  const inFlow = (receipt: Element) => window.getComputedStyle(receipt).position !== 'absolute'
  const said = (element: HTMLElement): number =>
    [...element.querySelectorAll('.omne-session-receipt')].filter(inFlow).length * RECEIPT_WIDTH
  const width = (element: HTMLElement): number => {
    if (element.classList.contains('omne-session-figure')) return 120
    if (element.classList.contains('omne-session-receipt')) return RECEIPT_WIDTH
    if (element.classList.contains('omne-session-choice'))
      return (
        (CHOICE_WIDTHS.find(([name]) => element.querySelector(name) !== null)?.[1] ?? 150) +
        said(element)
      )
    return isMore(element) ? 32 : 0
  }
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return width(this)
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('omne-session-bar') ? row : 0
  })
  const computed = window.getComputedStyle.bind(window)
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const real = computed(element, pseudo)
    const own: Record<string, string> = element.classList.contains('omne-session-bar')
      ? { columnGap: '16px' }
      : element.classList.contains('omne-session-bar-end')
        ? { columnGap: '8px', marginInlineEnd: `${corner}px` }
        : element.classList.contains('omne-session-receipt')
          ? { position: RECEIPT_POSITION }
          : {}
    return new Proxy(real, {
      get: (target, key) => {
        if (typeof key === 'string' && key in own) return own[key]
        const value = Reflect.get(target, key) as unknown
        return typeof value === 'function' ? (value as () => unknown).bind(target) : value
      },
    })
  })
}

async function openWithChoices(fake: ReturnType<typeof createFakeClient>): Promise<void> {
  await openLong(fake)
  ;(await fake.next('read-model-selection')).answer({
    outcome: 'succeeded',
    body: { model: 'openai/gpt-x', revision: '1' },
  })
  ;(await fake.next('read-permission-mode')).answer({
    outcome: 'succeeded',
    body: { mode: 'auto_permission', revision: '4' },
  })
  await settle()
}

const shownInBar = () =>
  [...heading().querySelectorAll('.omne-session-choice')]
    .filter(choice => !choice.hasAttribute('data-folded'))
    .map(choice =>
      choice.querySelector('.omne-session-model') !== null
        ? '模型'
        : choice.querySelector('.omne-session-workspace') !== null
          ? '工作区'
          : '权限处理',
    )

const foldedItems = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map(item => item.textContent)
    .filter(text => ['模型', '工作区', '权限处理'].some(name => text?.startsWith(name) === true))

it('头部三栏放不下：右端只用自己那一栏，留出远端让开的宽，先把权限处理、再把模型收进「更多」，菜单里写当前的值', async () => {
  const cases: readonly (readonly [number, number, readonly string[], readonly string[]])[] = [
    [1000, 0, ['模型', '权限处理'], []],
    [800, 0, ['模型'], ['权限处理需要时问我']],
    [560, 0, [], ['模型gpt-x', '权限处理需要时问我']],
    [1000, 100, ['模型'], ['权限处理需要时问我']],
  ]
  for (const [row, corner, bar, folded] of cases) {
    layOut(row, corner)
    const fake = createFakeClient()
    await openWithChoices(fake)
    expect([row, corner, shownInBar()]).toEqual([row, corner, bar])
    const hidden = [...heading().querySelectorAll('.omne-session-choice[data-folded]')]
    expect(hidden.every(choice => choice.getAttribute('aria-hidden') === 'true')).toBe(true)
    expect(hidden.every(choice => choice.hasAttribute('inert'))).toBe(true)
    expect(foldedItems(await openMore())).toEqual(folded)
    cleanup()
    vi.restoreAllMocks()
  }
})

it('头部在宽窄之间来回：缩回同一个宽度，收进「更多」的与一开始就是这个宽度时一样，页头在会话打开之后也被量着', async () => {
  const watched: { observed: Set<Element>; changed: () => void }[] = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly observed = new Set<Element>()
      constructor(readonly changed: () => void) {
        watched.push(this)
      }
      observe(element: Element) {
        this.observed.add(element)
      }
      unobserve(element: Element) {
        this.observed.delete(element)
      }
      disconnect() {
        this.observed.clear()
      }
    },
  )
  const resize = (row: number) => {
    vi.restoreAllMocks()
    layOut(row)
    act(() => {
      for (const observer of watched) if (observer.observed.has(heading())) observer.changed()
    })
  }
  try {
    layOut(800)
    const fake = createFakeClient()
    await openWithChoices(fake)
    expect(shownInBar()).toEqual(['模型'])
    resize(1000)
    expect(shownInBar()).toEqual(['模型', '权限处理'])
    resize(800)
    expect(shownInBar()).toEqual(['模型'])
  } finally {
    vi.unstubAllGlobals()
  }
})

it('页头的宽度由什么变都停在一种排法上（UR-0585）：回执不在控件那一行里，收起的选择照它自己的宽量', async () => {
  expect(ruleOf('.omne-session-choice[data-folded]')).toContain('width: max-content;')
  expect(RECEIPT_POSITION).toBe('absolute')
  const watched: { observed: Set<Element>; changed: () => void }[] = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly observed = new Set<Element>()
      constructor(readonly changed: () => void) {
        watched.push(this)
      }
      observe(element: Element) {
        this.observed.add(element)
      }
      unobserve(element: Element) {
        this.observed.delete(element)
      }
      disconnect() {
        this.observed.clear()
      }
    },
  )
  const measured = () => {
    act(() => {
      for (const observer of watched) if (observer.observed.size > 0) observer.changed()
    })
    return shownInBar()
  }
  try {
    layOut(1000)
    const fake = createFakeClient()
    const root = await openLong(fake)
    const model = 'test/reasoner'
    await act(async () => {
      providerOf(root, TAKEN.modelChoices).attach({
        list: async () => ({
          kind: 'listed',
          choices: [
            { route: model, selectable: true, note: null, reasoningEfforts: ['high', 'xhigh'] },
            { route: 'test/other', selectable: true, note: null, reasoningEfforts: ['high'] },
          ],
        }),
      })
    })
    ;(await fake.next('read-model-selection')).answer({
      outcome: 'succeeded',
      body: { model, revision: '1', reasoningEffort: 'high' },
    })
    ;(await fake.next('read-permission-mode')).answer({
      outcome: 'succeeded',
      body: { mode: 'auto_permission', revision: '1' },
    })
    await settle()
    expect(shownInBar()).toEqual(['模型', '权限处理'])
    const pick = async (
      name: string,
      option: string,
      revision: string,
      body: object,
      credential = 'available',
    ) => {
      fireEvent.keyDown(within(heading()).getByRole('combobox', { name }), { key: 'Enter' })
      fireEvent.click(await screen.findByRole('option', { name: new RegExp(option, 'u') }))
      ;(await fake.next('select-model')).answer({
        outcome: 'succeeded',
        body: { controlId: `c${revision}`, model, credential },
      })
      await settle()
      ;(await fake.next('read-model-selection')).answer({
        outcome: 'succeeded',
        body: { revision, ...body },
      })
      await settle()
    }
    await pick('推理强度', '极高', '2', { model, reasoningEffort: 'xhigh' }, 'missing')
    expect(within(heading()).getByRole('status').textContent).toBe(
      'test/reasoner 还没有配置凭据，暂时调不了',
    )
    expect([measured(), measured(), measured()]).toEqual([
      ['模型', '权限处理'],
      ['模型', '权限处理'],
      ['模型', '权限处理'],
    ])
    await pick('模型', 'other', '3', { model: 'test/other', reasoningEffort: 'high' })
    expect([measured(), measured(), measured()]).toEqual([
      ['模型', '权限处理'],
      ['模型', '权限处理'],
      ['模型', '权限处理'],
    ])
  } finally {
    vi.unstubAllGlobals()
  }
})

it('收进「更多」的型号选择，打开时按这段会话重读列表：读不了这段会话的型号写出原因', async () => {
  layOut(560)
  const fake = createFakeClient()
  const root = await openLong(fake)
  const asked: unknown[] = []
  const model = 'test/reasoner'
  await act(async () => {
    providerOf(root, TAKEN.modelChoices).attach({
      list: async (tenant: string, session?: string) => {
        asked.push(session)
        const later = asked.length > 1
        return {
          kind: 'listed',
          choices: [
            { route: model, selectable: true, note: null },
            later
              ? {
                  route: 'text/only',
                  selectable: false,
                  note: '不能选：读不了这段会话里的 1 块内容',
                  blocks: 1,
                }
              : { route: 'text/only', selectable: true, note: null },
          ],
        }
      },
    })
  })
  ;(await fake.next('read-model-selection')).answer({
    outcome: 'succeeded',
    body: { model, revision: '1' },
  })
  ;(await fake.next('read-permission-mode')).answer({
    outcome: 'succeeded',
    body: { mode: 'auto_permission', revision: '1' },
  })
  await settle()
  const before = asked.length
  const menu = await openMore()
  fireEvent.keyDown(within(menu).getByRole('menuitem', { name: /^模型/ }), { key: 'ArrowRight' })
  const choices = await screen.findByRole('menu', { name: /^模型/ })
  await settle()
  expect(asked.length).toBe(before + 1)
  expect(asked.at(-1)).toBe(LONG)
  const stopped = within(choices).getByRole('menuitemradio', { name: /only/u })
  expect(stopped.getAttribute('aria-disabled')).toBe('true')
  expect(stopped.textContent).toContain('读不了这段会话里的 1 块内容')
})

it('型号收进「更多」时别处要换型号：「更多」打开，直接展开这段会话的型号列表', async () => {
  layOut(560)
  const fake = createFakeClient()
  const { root, shell } = await mountLong(fake)
  const model = 'test/reasoner'
  await act(async () => {
    providerOf(root, TAKEN.modelChoices).attach({
      list: async () => ({
        kind: 'listed',
        choices: [
          { route: model, selectable: true, note: null },
          { route: 'test/other', selectable: true, note: null },
        ],
      }),
    })
  })
  ;(await fake.next('read-model-selection')).answer({
    outcome: 'succeeded',
    body: { model, revision: '1' },
  })
  ;(await fake.next('read-permission-mode')).answer({
    outcome: 'succeeded',
    body: { mode: 'auto_permission', revision: '1' },
  })
  await settle()
  expect(screen.queryByRole('menu')).toBeNull()
  act(() => providedOn(shell, sessionModelChoiceKey)?.open('another-session'))
  await settle()
  expect(screen.queryByRole('menu')).toBeNull()
  act(() => providedOn(shell, sessionModelChoiceKey)?.open(LONG))
  const choices = await screen.findByRole('menu', { name: /^模型/ })
  fireEvent.click(within(choices).getByRole('menuitemradio', { name: 'other' }))
  expect((await fake.next('select-model')).body).toMatchObject({
    session: LONG,
    model: 'test/other',
  })
})

it('收进「更多」的推理强度沿用型号能力，选择后读回会话档位', async () => {
  layOut(560)
  const fake = createFakeClient()
  const root = await openLong(fake)
  const model = 'test/reasoner'
  await act(async () => {
    providerOf(root, TAKEN.modelChoices).attach({
      list: async () => ({
        kind: 'listed',
        choices: [
          { route: model, selectable: true, note: null, reasoningEfforts: ['high', 'xhigh'] },
        ],
      }),
    })
  })
  ;(await fake.next('read-model-selection')).answer({
    outcome: 'succeeded',
    body: { model, revision: '1', reasoningEffort: 'high' },
  })
  ;(await fake.next('read-permission-mode')).answer({
    outcome: 'succeeded',
    body: { mode: 'auto_permission', revision: '1' },
  })
  await settle()
  const menu = await openMore()
  fireEvent.keyDown(within(menu).getByRole('menuitem', { name: /^推理强度/ }), {
    key: 'ArrowRight',
  })
  const choices = await screen.findByRole('menu', { name: /^推理强度/ })
  expect(
    within(choices)
      .getByRole('menuitemradio', { name: /低.*此型号未提供/u })
      .getAttribute('aria-disabled'),
  ).toBe('true')
  fireEvent.click(within(choices).getByRole('menuitemradio', { name: '极高' }))
  const change = await fake.next('select-model')
  expect(change.body).toMatchObject({ session: LONG, model, reasoningEffort: 'xhigh' })
  change.answer({ outcome: 'succeeded', body: { controlId: 'c', model, credential: 'available' } })
  await settle()
  ;(await fake.next('read-model-selection')).answer({
    outcome: 'succeeded',
    body: { model, revision: '2', reasoningEffort: 'xhigh' },
  })
  await settle()
  expect(within(await openMore()).getByRole('menuitem', { name: /^推理强度/ }).textContent).toBe(
    '推理强度极高',
  )
})

it('收进「更多」的权限处理照样能改：选一个值就发；改成了页头不写「已改为……」，菜单里写新的值', async () => {
  layOut(560)
  const fake = createFakeClient()
  await openWithChoices(fake)
  const menu = await openMore()
  const trigger = within(menu).getByRole('menuitem', { name: /^权限处理/ })
  fireEvent.keyDown(trigger, { key: 'ArrowRight' })
  const choices = await screen.findByRole('menu', { name: /^权限处理/ })
  expect(
    within(choices)
      .getAllByRole('menuitemradio')
      .map(item => item.textContent),
  ).toEqual([
    '需要时拒绝agent 要你许可的动作直接不做',
    '需要时问我agent 要你许可的动作先停下来问你',
    '跳过询问agent 的动作直接做，只有每次都问的那些还问你',
  ])
  fireEvent.click(within(choices).getByRole('menuitemradio', { name: /^跳过询问/u }))
  const change = await fake.next('change-permission-mode')
  expect(change.body).toMatchObject({
    session: LONG,
    mode: 'bypass-permissions',
    expectedRevision: '4',
  })
  change.answer({ outcome: 'succeeded', body: { mode: 'bypass-permissions', revision: '5' } })
  await settle()
  ;(await fake.next('read-permission-mode')).answer({
    outcome: 'succeeded',
    body: { mode: 'bypass-permissions', revision: '5' },
  })
  await settle()
  expect(heading().querySelector('.omne-session-receipt')).toBeNull()
  expect(heading().textContent).not.toMatch(/已改为/u)
  const again = await openMore()
  expect(within(again).getByRole('menuitem', { name: /^权限处理/ }).textContent).toBe(
    '权限处理跳过询问',
  )
  vi.restoreAllMocks()
})

const BLOG = { workspace: 'wsp_blog', instance: 'wsi_blog' }
const SHOP = { workspace: 'wsp_shop', instance: 'wsi_shop' }
const at = (target: typeof BLOG) => ({ kind: 'workspace', ...target })

it('头部放不下：工作区最先收进「更多」，菜单里写当前的工作区与工作目录，照样能换', async () => {
  layOut(1000)
  const fake = createFakeClient()
  const root = await openLong(fake)
  const holder = providerOf(root, TAKEN.workspaceChoices)
  await act(async () => {
    holder.attach({
      list: async () => ({
        kind: 'listed',
        choices: [
          { ...BLOG, label: 'blog', selectable: true, note: null },
          { ...SHOP, label: 'shop', selectable: true, note: null },
        ],
      }),
    })
  })
  const attached = (workspace: typeof BLOG, revision: string) => ({
    outcome: 'succeeded' as const,
    body: {
      resource: at(workspace),
      state: 'attached',
      directory: `/srv/${workspace.instance.slice(4)}`,
      roots: [],
      reason: null,
      revision,
    },
  })
  ;(await fake.next('read-resource-selection')).answer(attached(BLOG, '1'))
  ;(await fake.next('read-model-selection')).answer({
    outcome: 'succeeded',
    body: { model: 'openai/gpt-x', revision: '1' },
  })
  ;(await fake.next('read-permission-mode')).answer({
    outcome: 'succeeded',
    body: { mode: 'auto_permission', revision: '4' },
  })
  await settle()
  expect(shownInBar()).toEqual(['模型', '权限处理'])
  const menu = await openMore()
  expect(foldedItems(menu)).toEqual(['工作区blog'])
  const place = within(menu).getByTitle('工作目录：/srv/blog')
  expect(place.textContent).toBe('工作目录：/srv/blog')
  expect(place.closest('[data-disabled]')).toBeNull()
  expect(
    within(menu)
      .getByRole('menuitem', { name: /^工作区/ })
      .querySelector('.omne-session-folded-label')?.textContent,
  ).toBe('工作区')
  fireEvent.keyDown(within(menu).getByRole('menuitem', { name: /^工作区/ }), { key: 'ArrowRight' })
  const choices = await screen.findByRole('menu', { name: /^工作区/ })
  expect(
    within(choices)
      .getAllByRole('menuitemradio')
      .map(item => item.textContent),
  ).toEqual(['不选工作区', 'blog', 'shop'])
  fireEvent.click(within(choices).getByRole('menuitemradio', { name: 'shop' }))
  const moved = await fake.next('select-resource')
  expect(moved.body).toMatchObject({ session: LONG, resource: at(SHOP) })
  moved.answer({ outcome: 'succeeded', body: { controlId: 'c', directory: '/srv/shop' } })
  await settle()
  ;(await fake.next('read-resource-selection')).answer(attached(SHOP, '2'))
  await settle()
  expect(heading().querySelector('.omne-session-receipt')).toBeNull()
  expect(foldedItems(await openMore())).toEqual(['工作区shop'])
})

const menuItems = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map(item => item.textContent)

it.each([
  [
    '没有工作区可选：只写工作目录，不写工作区',
    {
      outcome: 'succeeded',
      body: {
        resource: null,
        state: 'default',
        directory: '/srv/default',
        roots: [],
        reason: null,
        revision: '1',
      },
    },
    '工作目录：/srv/default',
  ],
  ['工作目录读不到：写读不到', { outcome: 'unknown' }, '工作目录读不到：没有收到答复。'],
] as const)('头部放不下、工作区收进「更多」时，%s', async (_, read, said) => {
  layOut(1000)
  const fake = createFakeClient()
  await openLong(fake)
  ;(await fake.next('read-resource-selection')).answer(read)
  ;(await fake.next('read-model-selection')).answer({
    outcome: 'succeeded',
    body: { model: 'openai/gpt-x', revision: '1' },
  })
  ;(await fake.next('read-permission-mode')).answer({
    outcome: 'succeeded',
    body: { mode: 'auto_permission', revision: '4' },
  })
  await settle()
  expect(shownInBar()).toEqual(['模型', '权限处理'])
  const menu = await openMore()
  expect(within(menu).getByText(said)).toBeTruthy()
  expect(menuItems(menu).filter(text => text?.startsWith('工作区') === true)).toEqual([])
})

it('头部跟着会话的修订号重读：谁改的都一样，观察到新的修订号，模型、工作区、权限处理都读回服务端此刻的值', async () => {
  layOut(2000)
  const fake = createFakeClient()
  const root = await openLong(fake)
  await act(async () => {
    providerOf(root, TAKEN.workspaceChoices).attach({
      list: async () => ({
        kind: 'listed',
        choices: [
          { ...BLOG, label: 'blog', selectable: true, note: null },
          { ...SHOP, label: 'shop', selectable: true, note: null },
        ],
      }),
    })
  })
  const workspaceAt = (workspace: typeof BLOG, revision: string) => ({
    outcome: 'succeeded' as const,
    body: {
      resource: at(workspace),
      state: 'attached',
      directory: '/srv/x',
      roots: [],
      reason: null,
      revision,
    },
  })
  const answerAll = async (
    workspace: typeof BLOG,
    model: string,
    mode: string,
    revision: string,
  ): Promise<void> => {
    ;(await fake.next('read-resource-selection')).answer(workspaceAt(workspace, revision))
    ;(await fake.next('read-model-selection')).answer({
      outcome: 'succeeded',
      body: { model, revision },
    })
    ;(await fake.next('read-permission-mode')).answer({
      outcome: 'succeeded',
      body: { mode, revision },
    })
    await settle()
  }
  await answerAll(BLOG, 'openai/gpt-x', 'auto_permission', '1')
  const shown = () => [
    within(heading()).getByRole('combobox', { name: '工作区' }).textContent,
    heading().querySelector('.omne-session-model')?.textContent,
    within(heading()).getByRole('combobox', { name: '权限处理' }).textContent,
  ]
  const before = shown()
  const observation = fake.observations[0]
  if (observation === undefined) throw new Error('no observation')
  act(() =>
    observation.push({ kind: 'state', run: null, revision: '2', phase: null, target: null }),
  )
  await settle()
  await answerAll(SHOP, 'anthropic/claude-y', 'bypass-permissions', '2')
  expect({ before, after: shown() }).toEqual({
    before: ['blog', '模型：gpt-x推理强度：默认', '需要时问我'],
    after: ['shop', '模型：claude-y推理强度：默认', '跳过询问'],
  })
})

it('权限处理收进「更多」时按 ⌘⇧P：「更多」打开，直接展开权限处理，焦点在已勾的那一项', async () => {
  layOut(560)
  const fake = createFakeClient()
  const { shell } = await mountLong(fake)
  ;(await fake.next('read-model-selection')).answer({
    outcome: 'succeeded',
    body: { model: 'test/reasoner', revision: '1' },
  })
  ;(await fake.next('read-permission-mode')).answer({
    outcome: 'succeeded',
    body: { mode: 'bypass-permissions', revision: '1' },
  })
  await settle()
  const pick = shell.items('actions').find(action => action.id === 'session.pick-permission')!
  expect(pick.available()).toBe(true)
  fireEvent.keyDown(document, { key: 'P', metaKey: true, shiftKey: true })
  act(() => void pick.run())
  const modes = await screen.findByRole('menu', { name: /^权限处理/ }, { timeout: 5000 })
  const checked = within(modes).getByRole('menuitemradio', { name: /跳过询问/ })
  expect(checked.getAttribute('aria-checked')).toBe('true')
  await vi.waitFor(() => expect(document.activeElement).toBe(checked))
})
