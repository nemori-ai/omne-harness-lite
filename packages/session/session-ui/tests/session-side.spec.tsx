// @vitest-environment happy-dom
import type { Context } from '@deepseek-ai/cordis'
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { providedOn } from '@omne-harness/shell-contract/testing'
import { moveRegion } from '@omne-harness/ui-kit'
import { createPortal } from 'react-dom'
import { afterEach, expect, it, vi } from 'vitest'
import {
  conversationTarget,
  SESSION_DOCK,
  SESSION_SIDE,
  sessionDock,
  sessionSide,
  sessionSideOpenerKey,
} from '../src/cordis.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { assistantEntry, listed, listPage, page } from './fixtures/frames.ts'
import { iconButton } from './fixtures/icon-button.ts'
import { stubRoom } from './fixtures/room.ts'
import { mountModule, providerOf, TAKEN } from './fixtures/shell.tsx'
import { SidePanel } from '../src/view/side-panel.tsx'
import { SideFrameContext, useSideFrame } from '../src/view/side-frame.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

afterEach(() => {
  cleanup()
  document.documentElement.style.removeProperty('--omne-size')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

async function openFromList(fake: ReturnType<typeof createFakeClient>, name: string, id: string) {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page([assistantEntry('1', '1', `${id}的内容`)], '1'),
  })
  await settle()
}

async function opened(sessions: readonly (readonly [string, string])[] = [['ses_a', '甲']]) {
  const fake = createFakeClient()
  const mounted = await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(
    listPage(sessions.map(([id, name]) => listed(id, name))),
  )
  await settle()
  const [first] = sessions
  if (first !== undefined) await openFromList(fake, first[1], first[0])
  return { fake, ...mounted }
}

function side(id: string, order: number, label?: string) {
  return {
    id,
    order,
    ...(label === undefined ? {} : { label }),
    render: ({
      scope,
      subject,
    }: {
      readonly scope: string | undefined
      readonly subject: { readonly session: string }
    }) => (
      <p data-testid={id}>
        {subject.session}|{scope}
      </p>
    ),
  }
}

async function contribute(root: Context, name: string, put: (ctx: Context) => void) {
  const fiber = root.plugin({ name, inject: ['shell'], apply: put })
  await act(async () => {
    await fiber
  })
  return fiber
}

const panel = () => document.querySelector<HTMLElement>('.omne-session-side')
const control = () => screen.getByRole('button', { name: 'Agent' })
/** The side area's markup, its generated id aside: each mount names it anew. */
const markup = () => (panel()?.outerHTML ?? '').replace(/ id="[^"]*"/, '')
/** Folded where it docks: kept in its grid track, out of reach. */
const folded = () => panel()?.dataset['open'] === 'false' && panel()?.inert === true
const paneOf = (id: string) => screen.getByTestId(id).closest<HTMLElement>('[data-side-pane]')
const tabs = () =>
  [...(panel()?.querySelectorAll<HTMLElement>('[data-segment]') ?? [])].map(tab => tab.textContent)

it('两个拓展点的名字：session.dock 与 session.side', () => {
  expect(SESSION_SIDE).toBe('session.side')
  expect(sessionSide.name).toBe(SESSION_SIDE)
  expect(sessionDock.name).toBe(SESSION_DOCK)
})

it('没有贡献时没有侧边区的元素，对话页的主体只有主列', async () => {
  await opened()
  expect(panel()).toBeNull()
  const body = document.querySelector('.omne-session-body')
  expect(body?.childElementCount).toBe(1)
  expect(body?.firstElementChild?.className).toBe('omne-session-main')
})

it('一个贡献：侧边区出现在主列之后，这一项收到当前会话与租户，不出页签', async () => {
  stubRoom(1440)
  const { root } = await opened()
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0, '状态')))
  expect(panel()?.previousElementSibling?.className).toBe('omne-session-main')
  expect(screen.getByTestId('status').textContent).toBe(`ses_a|${TENANT}`)
  expect(tabs()).toEqual([])
  expect(panel()?.querySelector('.omne-session-side-title')?.textContent).toBe('状态')
})

it('两个贡献：两个页签，次序取项上写的次序；点第二个，第二个显示、第一个藏起来不卸下', async () => {
  stubRoom(1440)
  const { root } = await opened()
  await contribute(root, 'two', ctx => {
    sessionSide.contribute(ctx.shell, side('later', 2, '后'))
    sessionSide.contribute(ctx.shell, side('earlier', 1))
  })
  expect(tabs()).toEqual(['earlier', '后'])
  expect(paneOf('earlier')?.hidden).toBe(false)
  expect(paneOf('later')?.hidden).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '后' }))
  expect(paneOf('earlier')?.hidden).toBe(true)
  expect(paneOf('later')?.hidden).toBe(false)
})

it('两个贡献方按三种先后放进来：会话打开之后先甲后乙、先乙后甲、打开之前就放，侧边区逐字相同', async () => {
  stubRoom(1440)
  const first = (ctx: Context) => sessionSide.contribute(ctx.shell, side('a', 1, '甲签'))
  const second = (ctx: Context) => sessionSide.contribute(ctx.shell, side('b', 2, '乙签'))
  const markups: string[] = []
  for (const order of [
    [first, second],
    [second, first],
  ]) {
    const { root } = await opened()
    for (const [index, put] of order.entries()) await contribute(root, `c${index}`, put)
    markups.push(markup())
    cleanup()
  }
  const fake = createFakeClient()
  const { root } = await mountModule(fake.client, TENANT)
  await contribute(root, 'early-b', second)
  await contribute(root, 'early-a', first)
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  await openFromList(fake, '甲', 'ses_a')
  markups.push(markup())
  expect(tabs()).toEqual(['甲签', '乙签'])
  expect(new Set(markups).size).toBe(1)
})

it('换一个会话：侧边区的项收到的对象跟着变', async () => {
  stubRoom(1440)
  const { root, fake } = await opened([
    ['ses_a', '甲'],
    ['ses_b', '乙'],
  ])
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0)))
  expect(screen.getByTestId('status').textContent).toContain('ses_a|')
  await openFromList(fake, '乙', 'ses_b')
  expect(screen.getByTestId('status').textContent).toContain('ses_b|')
})

it('没有会话打开时没有侧边区，有贡献也一样', async () => {
  const { root } = await opened([])
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0)))
  expect(screen.getByText('点「新建会话」开始一段对话。')).toBeTruthy()
  expect(panel()).toBeNull()
  expect(screen.queryByTestId('status')).toBeNull()
})

it('没有人提供环的画法时没有「环」页签；有人提供就出现，收到租户与会话、不画上一次，撤回就收回', async () => {
  stubRoom(1440)
  const { root } = await opened()
  expect(panel()).toBeNull()
  const draw = vi.fn(({ session, ended }: { session: string; ended: boolean }) => (
    <p data-testid="loop">
      {session}|{String(ended)}
    </p>
  ))
  let back = () => undefined as void
  await act(async () => {
    back = providerOf(root, TAKEN.sessionLoop).attach({ draw, row: () => null })
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  expect(panel()?.querySelector('.omne-session-side-title')?.textContent).toBe('环')
  expect(screen.getByTestId('loop').textContent).toBe('ses_a|false')
  expect(draw).toHaveBeenLastCalledWith({
    tenant: TENANT,
    session: 'ses_a',
    ended: false,
    onDispatched: expect.any(Function),
    onAwaiting: expect.any(Function),
  })
  await act(async () => {
    back()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  expect(panel()).toBeNull()
})

it('「环」排在别人放的页签之后：别的页签在前，点「环」看到这个会话的环', async () => {
  stubRoom(1440)
  const { root } = await opened()
  await contribute(root, 'goal', ctx => sessionSide.contribute(ctx.shell, side('goal', 10, '目标')))
  await act(async () => {
    providerOf(root, TAKEN.sessionLoop).attach({
      draw: () => <p data-testid="loop">环图</p>,
      row: () => null,
    })
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  expect(tabs()).toEqual(['目标', '环'])
  fireEvent.click(screen.getByRole('button', { name: '环' }))
  expect(screen.getByTestId('loop').closest<HTMLElement>('[data-side-pane]')?.hidden).toBe(false)
})

it('「环」里列出这个会话派出去的 agent（按父会话读）；点「进入这个会话」，外壳导航到那个子会话（C407）', async () => {
  stubRoom(1440)
  const { root, fake, shell } = await opened()
  await act(async () => {
    providerOf(root, TAKEN.sessionLoop).attach({
      draw: () => <p data-testid="loop">环图</p>,
      row: ({ session }) => <span data-testid={`row:${session}`}>官方环</span>,
    })
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  const children = await fake.next('list-sessions')
  expect(children.body).toMatchObject({ parent: 'ses_a' })
  children.answer(listPage([listed('ses_child', '跑测试')]))
  await settle()
  expect(screen.getByTestId('row:ses_child')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '进入这个会话' }))
  expect(shell.navigated.at(-1)).toBe(conversationTarget('ses_child').page)
  expect(shell.subjects.at(-1)).toBe(conversationTarget('ses_child').subject)
})

it('选中的项撤下：回到第一项；项全撤下：侧边区消失', async () => {
  stubRoom(1440)
  const { root } = await opened()
  const first = await contribute(root, 'first', ctx =>
    sessionSide.contribute(ctx.shell, side('a', 1, '甲签')),
  )
  const second = await contribute(root, 'second', ctx =>
    sessionSide.contribute(ctx.shell, side('b', 2, '乙签')),
  )
  fireEvent.click(screen.getByRole('button', { name: '乙签' }))
  expect(paneOf('b')?.hidden).toBe(false)
  await act(async () => {
    await second.dispose()
  })
  expect(screen.queryByTestId('b')).toBeNull()
  expect(paneOf('a')?.hidden).toBe(false)
  await act(async () => {
    await first.dispose()
  })
  expect(panel()).toBeNull()
})

it('打开会话时侧边区缺省收着：停靠的侧边区标成收起、不可操作，对话头的控件没展开；按控件才展开', async () => {
  stubRoom(1440)
  const { root } = await opened()
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0)))
  expect(panel()?.dataset['presentation']).toBe('docked')
  expect(folded()).toBe(true)
  expect(screen.getByTestId('status')).toBeTruthy()
  expect(control().getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(control())
  expect(folded()).toBe(false)
  expect(control().getAttribute('aria-expanded')).toBe('true')
})

it('停靠时收起与展开：收起后整个侧边区藏起来不卸下，对话头的控件再展开', async () => {
  stubRoom(1440)
  const { root } = await opened()
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0)))
  fireEvent.click(control())
  expect(panel()?.dataset['presentation']).toBe('docked')
  expect(panel()?.dataset['keyboardRegion']).toBe('side')
  expect(control().getAttribute('aria-expanded')).toBe('true')
  expect(control().getAttribute('aria-controls')).toBe(panel()?.id)
  expect(folded()).toBe(false)
  const fold = iconButton(document.body, '收起侧边区', 'fold')
  expect(fold.querySelector('[data-icon="fold"]')?.hasAttribute('data-icon-reversed')).toBe(true)
  fireEvent.click(fold)
  expect(folded()).toBe(true)
  expect(screen.getByTestId('status')).toBeTruthy()
  expect(control().getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(control())
  expect(folded()).toBe(false)
  fireEvent.click(control())
  expect(folded()).toBe(true)
})

it('停靠的侧边区收起时留在格线轨道里滑走：不藏起元素，标成收起并且不可操作', async () => {
  stubRoom(1440)
  const { root } = await opened()
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0)))
  const sheet = () => panel()?.querySelector(':scope > .omne-session-side-sheet')
  expect(sheet()?.querySelector('[data-side-pane="status"]')).toBeTruthy()
  fireEvent.click(control())
  fireEvent.click(iconButton(document.body, '收起侧边区', 'fold'))
  expect(panel()?.hidden).toBe(false)
  expect(panel()?.dataset['open']).toBe('false')
  expect(sheet()).toBeTruthy()
})

it('对话区不小于 832 时停靠，窄于 832 收在对话头的控件后面；量的是对话区自己的宽度，不是窗口', async () => {
  const room = stubRoom(832)
  const { root } = await opened()
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0, '状态')))
  expect(panel()?.dataset['presentation']).toBe('docked')
  expect(panel()?.previousElementSibling?.className).toBe('omne-session-main')
  fireEvent.click(control())
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1920)
  act(() => room.resize(800))
  expect(panel()).toBeNull()
  expect(screen.queryByTestId('status')).toBeNull()
  expect(control().getAttribute('aria-expanded')).toBe('false')
  act(() => room.resize(831))
  expect(panel()).toBeNull()
  act(() => room.resize(832))
  expect(panel()?.dataset['presentation']).toBe('docked')
  expect(control().getAttribute('aria-expanded')).toBe('true')
})

it('门槛随字号档变：系数 1.25 时对话区 1000 收进墨框、1040 停靠；字号变了宽度不变也重新量', async () => {
  document.documentElement.style.setProperty('--omne-size', '1.25')
  const room = stubRoom(1000)
  const { root } = await opened()
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0)))
  expect(panel()).toBeNull()
  expect(control().getAttribute('aria-expanded')).toBe('false')
  act(() => room.resize(1039))
  expect(panel()).toBeNull()
  act(() => room.resize(1040))
  expect(panel()?.dataset['presentation']).toBe('docked')
  act(() => room.resize(1000))
  expect(panel()).toBeNull()
  await act(async () => {
    document.documentElement.style.setProperty('--omne-size', '1')
    document.documentElement.setAttribute('data-size', 'standard')
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  expect(panel()?.dataset['presentation']).toBe('docked')
  document.documentElement.removeAttribute('data-size')
})

it('F6 走得到侧边区：停靠时与墨框里都是一个区；收起的停靠侧边区不算', async () => {
  const room = stubRoom(1440, boxes)
  const { root } = await opened()
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0)))
  fireEvent.click(control())
  act(() => void moveRegion('next'))
  expect(panel()?.contains(document.activeElement)).toBe(true)
  act(() => (document.activeElement as HTMLElement).blur())
  fireEvent.click(iconButton(document.body, '收起侧边区', 'fold'))
  expect(moveRegion('next')).toBe(false)
  expect(document.activeElement).toBe(document.body)
  act(() => room.resize(800))
  fireEvent.click(control(), { detail: 1 })
  act(() => void moveRegion('next'))
  expect(panel()?.dataset['presentation']).toBe('bubble')
  expect(panel()?.contains(document.activeElement)).toBe(true)
})

const heading = () => document.querySelector<HTMLElement>('.omne-session-bar')!
const toggle = (word: '展开' | '收起') => iconButton(heading(), `${word}侧边区`, 'fold')

it('对话头最右端的开合钮：和按形做同一件事，名字说按下会怎样；侧边区没有一项时没有它', async () => {
  stubRoom(1440)
  const { root } = await opened()
  const none = () => heading().querySelector('[data-icon="fold"]')
  expect(none()).toBeNull()
  const one = await contribute(root, 'one', ctx =>
    sessionSide.contribute(ctx.shell, side('status', 0)),
  )
  expect(heading().querySelector('.omne-session-bar-end')?.lastElementChild).toBe(toggle('展开'))
  fireEvent.click(toggle('展开'), { detail: 1 })
  expect(folded()).toBe(false)
  expect(toggle('收起').getAttribute('aria-controls')).toBe(panel()?.id)
  expect([toggle('收起'), control()].map(each => each.getAttribute('aria-expanded'))).toEqual([
    'true',
    'true',
  ])
  fireEvent.click(control())
  expect(folded()).toBe(true)
  fireEvent.click(toggle('展开'), { detail: 1 })
  fireEvent.click(toggle('收起'), { detail: 1 })
  expect(folded()).toBe(true)
  await act(async () => {
    await one.dispose()
  })
  expect(none()).toBeNull()
})

it('窄时按开合钮展开墨框：按它自己不算按在别处，Escape 把焦点还给它，按形打开的还给形；从键盘打开时焦点进墨框', async () => {
  stubRoom(800, boxes)
  const { root } = await opened()
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0, '状态')))
  fireEvent.click(toggle('展开'), { detail: 1 })
  expect(panel()?.dataset['presentation']).toBe('bubble')
  fireEvent.pointerDown(toggle('收起'), { button: 0 })
  expect(toggle('收起').getAttribute('aria-expanded')).toBe('true')
  fireEvent.keyDown(screen.getByTestId('status'), { key: 'Escape' })
  expect(document.activeElement).toBe(toggle('展开'))
  fireEvent.click(control())
  fireEvent.keyDown(screen.getByTestId('status'), { key: 'Escape' })
  expect(document.activeElement).toBe(control())
  fireEvent.click(toggle('展开'), { detail: 0 })
  await nextFrame()
  expect(document.activeElement).toBe(panel()?.querySelector('[data-initial-focus]'))
  fireEvent.keyDown(toggle('收起'), { key: 'Escape' })
  expect(document.activeElement).toBe(toggle('展开'))
})

const HEADER = { left: 240, top: 0, width: 900, height: 64 }
const SEAT = { left: 674, top: 16, width: 32, height: 32 }
const boxes = new Map([
  ['.omne-session-bar', HEADER],
  ['[data-figure-seat="header"]', SEAT],
])

it('窄时按对话头的控件展开淡墨框：盖在页面上，开在头部细线下 8，宽度不越出头部', async () => {
  stubRoom(800, boxes)
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800)
  const { root } = await opened()
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0, '状态')))
  expect(panel()).toBeNull()
  fireEvent.click(control())
  const bubble = panel()!
  expect(bubble.dataset['presentation']).toBe('bubble')
  expect(bubble.dataset['keyboardRegion']).toBe('side')
  expect(bubble.dataset['inkStrength']).toBe('light')
  expect(bubble.classList.contains('omne-ink-bubble')).toBe(true)
  expect(bubble.style.top).toBe(`${HEADER.top + HEADER.height + 8}px`)
  expect(bubble.style.maxWidth).toBe(`${HEADER.width}px`)
  expect(bubble.style.maxHeight).toBe(`${800 - (HEADER.height + 8) - 8}px`)
  expect(control().getAttribute('aria-expanded')).toBe('true')
  expect(control().getAttribute('aria-controls')).toBe(bubble.id)
  expect(screen.getByTestId('status').closest('.omne-session-side')).toBe(bubble)
  expect(bubble.querySelector('.omne-session-side-title')?.textContent).toBe('状态')
  expect(document.querySelector('.omne-session-main')?.contains(bubble)).toBe(false)
})

it('墨框收起：Escape 收起并把焦点还给对话头的控件；点墨框外面收起；点墨框里面不收', async () => {
  stubRoom(800, boxes)
  const { root } = await opened()
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0)))
  fireEvent.click(control())
  const inside = screen.getByTestId('status')
  fireEvent.pointerDown(inside)
  expect(control().getAttribute('aria-expanded')).toBe('true')
  fireEvent.keyDown(inside, { key: 'Escape' })
  expect(control().getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(control())
  fireEvent.click(control())
  expect(control().getAttribute('aria-expanded')).toBe('true')
  fireEvent.pointerDown(document.querySelector('.omne-session-main')!)
  expect(control().getAttribute('aria-expanded')).toBe('false')
})

it('墨框里的项经 portal 打开的东西（菜单、下拉）按下不收；按在墨框与控件之外照样收', async () => {
  stubRoom(800, boxes)
  const { root } = await opened()
  await contribute(root, 'menu', ctx =>
    sessionSide.contribute(ctx.shell, {
      id: 'menu',
      order: 0,
      render: () => (
        <p data-testid="menu">{createPortal(<button type="button">一项</button>, document.body)}</p>
      ),
    }),
  )
  fireEvent.click(control())
  expect(control().getAttribute('aria-expanded')).toBe('true')
  const item = screen.getByRole('button', { name: '一项' })
  expect(panel()?.contains(item)).toBe(false)
  fireEvent.pointerDown(item)
  expect(control().getAttribute('aria-expanded')).toBe('true')
  fireEvent.pointerDown(document.querySelector('.omne-session-main')!)
  expect(control().getAttribute('aria-expanded')).toBe('false')
})

it('墨框开着时按对话头的控件：这一下不算在别处，控件自己的点按把墨框收起', async () => {
  stubRoom(800, boxes)
  const { root } = await opened()
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0)))
  fireEvent.click(control())
  fireEvent.pointerDown(control(), { button: 0 })
  expect(control().getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(control())
  expect(control().getAttribute('aria-expanded')).toBe('false')
})

/** Enter on the focused control: the browser's keyboard activation is a keydown, then a click. */
function openFromKeyboard(): void {
  act(() => control().focus())
  fireEvent.keyDown(control(), { key: 'Enter' })
  fireEvent.click(control())
}

async function nextFrame(): Promise<void> {
  await act(async () => {
    await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)))
  })
}

it('从键盘打开墨框，焦点进到墨框里标着的地方；Escape 收起后回到对话头的控件', async () => {
  stubRoom(800, boxes)
  const { root } = await opened()
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0, '状态')))
  openFromKeyboard()
  await nextFrame()
  const marked = panel()?.querySelector('[data-initial-focus]')
  expect(marked?.classList.contains('omne-session-side-body')).toBe(true)
  expect(document.activeElement).toBe(marked)
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(control().getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(control())
})

it('Escape 之后用指针按形：按下先放掉键盘给的焦点；指针打开的墨框不抢焦点', async () => {
  stubRoom(800, boxes)
  const { root } = await opened()
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0)))
  openFromKeyboard()
  await nextFrame()
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(document.activeElement).toBe(control())
  fireEvent.pointerDown(control(), { button: 0 })
  expect(document.activeElement).not.toBe(control())
  fireEvent.click(control(), { detail: 1 })
  await nextFrame()
  expect(control().getAttribute('aria-expanded')).toBe('true')
  expect(panel()?.contains(document.activeElement)).toBe(false)
})

it('按画在座位上的形，外壳经 click() 转给控件：算指针，焦点放掉再像指针那样拿，墨框不抢焦点', async () => {
  stubRoom(800, boxes)
  const { root } = await opened()
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0)))
  openFromKeyboard()
  await nextFrame()
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  const blur = vi.spyOn(control(), 'blur')
  act(() => control().click())
  await nextFrame()
  expect(control().getAttribute('aria-expanded')).toBe('true')
  expect(blur).toHaveBeenCalledTimes(1)
  expect(document.activeElement).toBe(control())
  expect(panel()?.contains(document.activeElement)).toBe(false)
})

it('墨框开着时按控件上的 Escape 也收起；变宽时墨框收起，侧边区回到停靠', async () => {
  const room = stubRoom(800, boxes)
  const { root } = await opened()
  await contribute(root, 'one', ctx => sessionSide.contribute(ctx.shell, side('status', 0)))
  fireEvent.click(control())
  fireEvent.keyDown(control(), { key: 'Escape' })
  expect(control().getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(control())
  act(() => room.resize(1440))
  expect(panel()?.dataset['presentation']).toBe('docked')
  act(() => room.resize(800))
  expect(control().getAttribute('aria-expanded')).toBe('false')
})

it('宽窄之间切换时，选中的页签不变', async () => {
  const room = stubRoom(1440, boxes)
  const { root } = await opened()
  await contribute(root, 'two', ctx => {
    sessionSide.contribute(ctx.shell, side('a', 1, '甲签'))
    sessionSide.contribute(ctx.shell, side('b', 2, '乙签'))
  })
  fireEvent.click(control())
  fireEvent.click(screen.getByRole('button', { name: '乙签' }))
  act(() => room.resize(800))
  fireEvent.click(control())
  expect(panel()?.dataset['presentation']).toBe('bubble')
  expect(screen.getByRole('button', { name: '乙签' }).getAttribute('aria-pressed')).toBe('true')
  expect(paneOf('b')?.hidden).toBe(false)
  act(() => room.resize(1440))
  expect(panel()?.dataset['presentation']).toBe('docked')
  expect(paneOf('b')?.hidden).toBe(false)
  expect(paneOf('a')?.hidden).toBe(true)
})

it('没有侧边区的内容时，对话头只有座位与名字，不是控件', async () => {
  stubRoom(800, boxes)
  await opened()
  expect(screen.queryByRole('button', { name: 'Agent' })).toBeNull()
  const seat = document.querySelector('.omne-session-bar [data-figure-seat="header"]')
  expect(seat?.closest('.omne-session-figure')?.textContent).toBe('Agent')
})

it('经带类型的点往 session.dock 放的项，出现在转写的末尾，收到解回来的会话', async () => {
  const { root } = await opened()
  await contribute(root, 'dock', ctx =>
    sessionDock.contribute(ctx.shell, {
      id: 'typed',
      order: 0,
      render: ({ scope, subject }) => (
        <aside data-testid="typed">
          {subject.session}|{scope}
        </aside>
      ),
    }),
  )
  const typed = screen.getByTestId('typed')
  expect(typed.textContent).toBe(`ses_a|${TENANT}`)
  const dock = typed.closest('.omne-session-dock')
  expect(dock?.parentElement?.classList.contains('omne-conversation')).toBe(true)
  expect(dock?.parentElement?.lastElementChild).toBe(dock)
})

it('没有选过时侧边区开在有东西在跑的那一项；换页签再换回来，那一页的滚动位置还在', () => {
  render(
    <SidePanel
      entries={[
        { id: 'goal', label: '目标', node: <p>没有目标</p> },
        { id: 'background-calls', label: '后台', count: 1, node: <p>一项</p> },
      ]}
    />,
  )
  const body = () => document.querySelector<HTMLElement>('.omne-session-side-body')!
  expect(screen.getByText('一项').closest<HTMLElement>('[data-side-pane]')?.hidden).toBe(false)
  body().scrollTop = 120
  fireEvent.scroll(body())
  fireEvent.click(screen.getByRole('button', { name: '目标' }))
  expect(body().scrollTop).toBe(0)
  fireEvent.click(screen.getByRole('button', { name: /后台/u }))
  expect(body().scrollTop).toBe(120)
})

it('页签放在能左右拖的一条里；侧边区里不另放收起钮，对话头已有', async () => {
  stubRoom(1440)
  const { root } = await opened()
  await contribute(root, 'two', ctx => {
    sessionSide.contribute(ctx.shell, side('a', 1, '甲签'))
    sessionSide.contribute(ctx.shell, side('b', 2, '乙签'))
  })
  fireEvent.click(control())
  const strip = panel()!.querySelector('.omne-slide-strip')!
  expect([...strip.querySelectorAll('[data-segment]')].map(tab => tab.textContent)).toEqual([
    '甲签',
    '乙签',
  ])
  expect(within(panel()!).queryByRole('button', { name: '收起侧边区' })).toBeNull()
})

function keyed(ctx: Context, key: string, id = 'studio', order = 1) {
  ctx.shell.contribute('attached', {
    anchor: 'session.agent-side:' + key,
    id,
    label: id,
    order,
    render: ({ scope, subject }) => (
      <p data-testid={id}>
        {subject}|{scope}
      </p>
    ),
  })
}

it('只给采用这个定义的会话展开专属页签，焦点留在原处，切换不串用', async () => {
  stubRoom(1440)
  const fake = createFakeClient()
  const { root } = await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(
    listPage([listed('ses_a', '甲'), { ...listed('ses_b', 'coding'), definition: 'other' }]),
  )
  await settle()
  await openFromList(fake, '甲', 'ses_a')
  await contribute(root, 'general', ctx => sessionSide.contribute(ctx.shell, side('general', 0)))
  control().focus()
  const focus = document.activeElement
  await contribute(root, 'keyed', ctx => {
    keyed(ctx, 'other', 'another')
    keyed(ctx, 'coding', 'second', 2)
    keyed(ctx, 'coding')
  })
  expect(panel()?.dataset['open']).toBe('true')
  expect(document.activeElement).toBe(focus)
  expect(screen.getByTestId('studio').textContent).toBe('ses_a|' + TENANT)
  expect(paneOf('studio')?.hidden).toBe(false)
  expect(paneOf('second')?.hidden).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'second' }))
  expect(paneOf('second')?.hidden).toBe(false)
  expect(paneOf('studio')?.hidden).toBe(true)
  expect(screen.queryByTestId('another')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'general' }))
  await openFromList(fake, 'coding', 'ses_b')
  expect(screen.queryByTestId('studio')).toBeNull()
  expect(paneOf('another')?.hidden).toBe(false)
  expect(screen.getByTestId('another').textContent).toBe('ses_b|' + TENANT)
})

it('窄屏等人打开，收起后变宽、卸下再装都不代人展开', async () => {
  const room = stubRoom(700, boxes)
  const { root } = await opened()
  const feature = await contribute(root, 'scoped', ctx => keyed(ctx, 'coding'))
  expect(control().getAttribute('aria-expanded')).toBe('false')
  expect(panel()).toBeNull()
  fireEvent.click(control())
  expect(screen.getByTestId('studio').textContent).toContain('ses_a')
  fireEvent.keyDown(control(), { key: 'Escape' })
  act(() => room.resize(1440))
  expect(folded()).toBe(true)
  await act(async () => {
    await feature.dispose()
  })
  expect(screen.queryByTestId('studio')).toBeNull()
  await contribute(root, 'again', ctx => keyed(ctx, 'coding'))
  expect(folded()).toBe(true)
})

it('宽屏专属页签晚到不覆盖手选；人收起后不因重新匹配展开', async () => {
  const room = stubRoom(1440, boxes)
  const { root } = await opened()
  await contribute(root, 'ordinary', ctx => sessionSide.contribute(ctx.shell, side('general', 0)))
  fireEvent.click(control())
  const feature = await contribute(root, 'extra', ctx => keyed(ctx, 'coding'))
  expect(paneOf('general')?.hidden).toBe(false)
  expect(paneOf('studio')?.hidden).toBe(true)
  fireEvent.click(iconButton(document.body, '收起侧边区', 'fold'))
  await act(async () => {
    await feature.dispose()
  })
  await contribute(root, 'another', ctx => keyed(ctx, 'coding'))
  act(() => room.resize(800))
  act(() => room.resize(1440))
  expect(folded()).toBe(true)
  expect(paneOf('general')?.hidden).toBe(false)
})

it('专属项撤下仍保留人选的通用页签；无标签时展示贡献名', async () => {
  stubRoom(1440)
  const { root } = await opened()
  await contribute(root, 'normal', ctx => sessionSide.contribute(ctx.shell, side('notes', 1)))
  const feature = await contribute(root, 'workspace', ctx => {
    ctx.shell.contribute('attached', {
      id: 'workspace',
      order: 1,
      anchor: 'session.agent-side:coding',
      render: () => '工作区',
    })
  })
  expect(tabs()).toEqual(['workspace', 'notes'])
  fireEvent.click(screen.getByRole('button', { name: 'notes' }))
  await act(async () => {
    await feature.dispose()
  })
  expect(panel()?.dataset['open']).toBe('true')
  expect(paneOf('notes')?.hidden).toBe(false)
})

it('插件的专属位置从声明键得出，拒绝空键和矛盾的位置', async () => {
  const { shell } = await opened([])
  const form = shell.guestForm('session.agent-side')
  const item = { id: 'mine', order: 1, render: () => '我' }
  expect(form?.form(item, { key: 'coding' })).toMatchObject({
    anchor: 'session.agent-side:coding',
    id: 'mine',
  })
  if (!form) throw new Error('缺少专属页签的形状检查')
  expect(JSON.stringify(form.takes)).toContain('definition')
  const [manifest, file, factory, render] = form.example.split('\n')
  expect(JSON.parse(manifest!)).toMatchObject({
    point: 'session.agent-side',
    key: 'coding',
    module: 'notes.js',
    export: 'notes',
  })
  expect(file).toBe('notes.js:')
  expect(factory).toContain('export const notes')
  expect(render).toContain('subject')
  for (const bad of [
    null,
    'tab',
    Object.assign(() => null, item),
    { ...item, id: '' },
    { ...item, id: 5 },
    { ...item, order: '1' },
    { ...item, order: Infinity },
    { ...item, label: null },
    { ...item, label: 4 },
    { ...item, render: 'render' },
  ]) {
    expect(() => form.form(bad, { key: 'coding' })).toThrow(/agent tab/)
  }
  for (const key of ['coding', 'story-board', 'domain.agent']) {
    const anchor = 'session.agent-side:' + key
    const tab = { ...item, label: '笔记', anchor }
    expect(form.form(tab, { key })).toEqual(tab)
    expect(() => form.form(tab, { key: key + '-other' })).toThrow(/definition/)
  }
  expect(() => form.form(item, { key: '' })).toThrow(/definition/)
  expect(() =>
    form?.form({ ...item, anchor: 'session.agent-side:other' }, { key: 'coding' }),
  ).toThrow()
})

it('新建会话等定义到达再匹配，手选的普通页签保持挂载和焦点', async () => {
  stubRoom(1440)
  const fake = createFakeClient()
  const { root } = await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([]))
  await settle()
  await contribute(root, 'notebook', ctx => {
    sessionSide.contribute(ctx.shell, {
      id: 'general',
      order: 1,
      render: () => <input aria-label="笔记" />,
    })
    keyed(ctx, 'coding')
  })
  fireEvent.click(screen.getByRole('button', { name: '新建会话' }))
  ;(await fake.next('create-session')).answer({
    outcome: 'succeeded',
    body: { session: 'ses_a', recovered: false },
  })
  await settle()
  const pageOfSessions = await fake.next('list-sessions')
  expect(screen.queryByTestId('studio')).toBeNull()
  fireEvent.click(control())
  const note = screen.getByLabelText('笔记')
  note.focus()
  fireEvent.change(note, { target: { value: '草稿' } })
  pageOfSessions.answer(listPage([listed('ses_a', '甲')]))
  await settle()
  expect(paneOf('studio')?.hidden).toBe(true)
  expect(screen.getByLabelText('笔记')).toBe(note)
  expect(document.activeElement).toBe(note)
  expect((note as HTMLInputElement).value).toBe('草稿')
})

it('未报告时没有入口；窄屏二次点击收起后加宽不展开，上一会话的报告不串入', () => {
  const room = stubRoom(700)
  const page = document.createElement('div')
  page.className = 'omne-session-page'
  document.body.append(page)
  const { result, rerender } = renderHook((subject: string) => useSideFrame(page, subject), {
    container: page,
    initialProps: 'first',
  })
  const frame = () => result.current
  expect(frame()).toMatchObject({ present: false, shown: false })
  act(() => frame().hold(true, true))
  act(() => frame().toggle(true))
  expect(frame()).toMatchObject({ present: true, shown: true, openedByKeyboard: true })
  act(() => frame().toggle(true))
  act(() => room.resize(1440))
  expect(frame()).toMatchObject({ wide: true, shown: false })
  rerender('second')
  expect(frame()).toMatchObject({ present: false, shown: false, openedByKeyboard: false })
  act(() => frame().hold(true))
  expect(frame()).toMatchObject({ present: true, shown: false })
  act(() => frame().hold(true, true))
  expect(frame().shown).toBe(true)
})

it('对每种宽度和匹配变化的短序列，人的收起只在本会话有效', () => {
  const room = stubRoom(1440)
  const page = document.createElement('div')
  page.className = 'omne-session-page'
  document.body.append(page)
  const actions = ['wide', 'narrow', 'add', 'remove', 'fold', 'switch'] as const
  function Scene({ subject, match }: { subject: string; match: boolean }) {
    const frame = useSideFrame(page, subject)
    const general = { id: 'notes', label: '笔记', node: '普通' }
    const studio = { id: 'scoped', label: '工作区', node: subject }
    return (
      <SideFrameContext.Provider value={frame}>
        <button
          type="button"
          data-toggle=""
          aria-expanded={frame.shown}
          onClick={() => frame.toggle(false)}
        />
        <SidePanel
          entries={match ? [studio, general] : [general]}
          preferred={match ? studio.id : undefined}
        />
      </SideFrameContext.Provider>
    )
  }
  const view = render(<Scene subject="start" match />)
  const button = view.container.querySelector('button[data-toggle]')!
  try {
    for (const a of actions)
      for (const b of actions)
        for (const c of actions) {
          const trace = [a, b, c]
          let subject = trace.join('/')
          let wide = true
          let match = true
          let closed = false
          act(() => room.resize(1440))
          view.rerender(<Scene subject={subject} match={match} />)
          for (const action of trace) {
            switch (action) {
              case 'wide':
              case 'narrow':
                wide = action === 'wide'
                act(() => room.resize(wide ? 1440 : 700))
                break
              case 'add':
              case 'remove':
                match = action === 'add'
                break
              case 'fold':
                if (wide && match && !closed) {
                  fireEvent.click(button)
                  closed = true
                }
                break
              case 'switch':
                subject += '-next'
                closed = false
                break
            }
            view.rerender(<Scene subject={subject} match={match} />)
            expect(button.getAttribute('aria-expanded'), subject + ' @ ' + action).toBe(
              String(wide && match && !closed),
            )
          }
        }
  } finally {
    page.remove()
  }
})

it('别的界面模块点名一个会话与一个页签：那个会话打开后侧边区展开并停在那个页签；收起之后再点名一次照样展开', async () => {
  stubRoom(1440)
  const { root, fake, shell } = await opened([
    ['ses_a', '甲'],
    ['ses_b', '乙'],
  ])
  await contribute(root, 'two', ctx => {
    sessionSide.contribute(ctx.shell, side('first', 1))
    sessionSide.contribute(ctx.shell, side('named', 2))
  })
  const opener = providedOn(shell, sessionSideOpenerKey)!
  act(() => opener.open('ses_b', 'named'))
  await settle()
  expect(shell.navigated.at(-1)).toBe('conversation')
  expect(shell.subjects.at(-1)).toBe(conversationTarget('ses_b').subject)
  expect(folded()).toBe(true)
  await openFromList(fake, '乙', 'ses_b')
  expect(folded()).toBe(false)
  expect(paneOf('named')?.hidden).toBe(false)
  expect(screen.getByTestId('named').textContent).toContain('ses_b')
  fireEvent.click(iconButton(document.body, '收起侧边区', 'fold'))
  expect(folded()).toBe(true)
  act(() => opener.open('ses_b', 'named'))
  await settle()
  expect(folded()).toBe(false)
  expect(paneOf('named')?.hidden).toBe(false)
})

it('铺满的一项占满侧边区，缺省更宽；别的项照旧', async () => {
  stubRoom(1440)
  const { root } = await opened()
  await contribute(root, 'two', ctx => {
    sessionSide.contribute(ctx.shell, side('plain', 1))
    sessionSide.contribute(ctx.shell, { ...side('whole', 2), fills: true })
  })
  fireEvent.click(control())
  const share = () => screen.getByRole('separator').getAttribute('aria-valuenow')
  expect(paneOf('plain')?.hasAttribute('data-fills')).toBe(false)
  expect(share()).toBe('28')
  fireEvent.click(screen.getByRole('button', { name: 'whole' }))
  expect(paneOf('whole')?.dataset['fills']).toBe('true')
  expect(share()).toBe('50')
})
