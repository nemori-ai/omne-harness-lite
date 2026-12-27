// @vitest-environment happy-dom
import type { ComputerSight, ComputerWindowView } from '@omne-harness/computer-protocol'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Looks } from '@omne-harness/ui-kit'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { SessionDesktop, windowsHeard } from '../src/index.ts'
import {
  fakeClient,
  mine,
  picture,
  SESSION,
  stubDecoder,
  TENANT,
  view,
  type Answer,
} from './fixtures/client.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'

const settle = () =>
  act(async () => {
    for (let quiet = 0; quiet < 12; quiet += 1) await new Promise(resolve => setTimeout(resolve, 0))
  })
let focused = true
beforeAll(stubAnimation)
beforeEach(() => {
  focused = true
  stubDecoder()
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300)
  Object.assign(HTMLElement.prototype, { scrollIntoView: () => undefined })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function shown(windows: readonly ComputerWindowView[], more: object = {}) {
  const fake = fakeClient(windows)
  const listed = (next: readonly ComputerWindowView[], also: object = {}): Answer => ({
    outcome: 'succeeded',
    body: { locked: false, windows: next, unplaced: 0, ...also },
  })
  fake.script['list-windows'] = listed(windows, more)
  const looks = new Looks()
  const heard = windowsHeard(fake.client, TENANT)
  render(
    <SessionDesktop {...{ client: fake.client, tenant: TENANT, heard, session: SESSION, looks }} />,
  )
  await settle()
  const list = async (next: readonly ComputerWindowView[], also: object = {}) => {
    fake.script['list-windows'] = listed(next, also)
    fake.changes[0]?.push({ kind: 'changed' })
    await settle()
  }
  const see = async (...sights: ComputerSight[]) => {
    fake.sights.at(-1)?.push(...sights)
    await settle()
  }
  return { ...fake, looks, list, see }
}
const text = () => document.body.textContent
const words = () =>
  [...document.querySelectorAll('[data-omne-part="computer.session.hold"] > button')]
    .map(each => each.textContent)
    .filter(word => word !== '')
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
}
const selected = () => screen.getByRole('tab', { selected: true }).textContent
const stage = () => document.querySelector('.omne-live-stage')
const at = (window: string) => ({ tenant: TENANT, window })

it('says that the agent is at nothing here, and asks for no picture', async () => {
  const { sights, list } = await shown([], { unplaced: 2 })
  expect(text()).toContain('agent 还没有用这台机器上的应用')
  expect(text()).toContain('另有 2 扇窗')
  expect(sights).toEqual([])
  await list([view('w1')])
  expect(selected()).toContain('Plan w1')
  expect(sights.map(({ open }) => open)).toEqual([{ ...at('w1'), pixels: 400 }])
})

it('shows the window as it comes, in its own proportions, and leaves it when it is out of sight', async () => {
  const { sights, see } = await shown([view('w1')])
  await see(
    { kind: 'held', hold: { holder: 'agent', locked: false } },
    { kind: 'face', title: 'Plan 2', onScreen: true },
    picture(1, 'avc1'),
  )
  expect(stage()?.getAttribute('data-link')).toBe('live')
  const canvas = screen.getByRole('img', { name: '窗口的画面：Plan 2' }) as HTMLCanvasElement
  expect([canvas.width, canvas.height]).toEqual([800, 400])
  await see({ kind: 'face', title: 'Plan 2', onScreen: false })
  expect(text()).toContain('这扇窗收起来了')
  cleanup()
  expect(sights[0]!.signal.aborted).toBe(true)
})

it.each([
  ['运费', '运费 点按'],
  ['把上个月的运费按仓库分开算出来', '把上个月的运费按仓库分开… 点按'],
  [undefined, '派出的 agent 点按'],
])('writes at the pointer which agent it is: %s', async (agent, words) => {
  const child = { session: 'f'.repeat(64), ...(agent && { agent }) }
  const { see } = await shown([view('w1', child)])
  await see(picture(1, 'avc1'), {
    kind: 'agent',
    step: 'click',
    at: { x: 2500, y: 5000 },
    end: 'done',
  })
  expect(document.querySelector('.omne-live-agent')?.textContent).toBe(words)
})

it('shows where the agent is at work on the picture, tells what was not seen to work, and forgets it when it is not the agent any more', async () => {
  const { see } = await shown([view('w1')])
  const step = { kind: 'agent', step: 'click', at: { x: 2500, y: 5000 }, end: 'done' } as const
  await see(picture(1, 'avc1'), step)
  const mark = () => document.querySelector<HTMLElement>('.omne-live-agent')
  expect([mark()?.textContent, mark()?.style.left, mark()?.style.top]).toEqual([
    'agent 点按',
    '25%',
    '50%',
  ])
  await see({ ...step, step: 'fill', end: 'sent' })
  expect([mark()?.textContent, mark()?.dataset['end']]).toEqual(['agent 填写，没看到效果', 'sent'])
  await see({ ...step, step: 'action', end: 'unknown' })
  expect(mark()?.textContent).toBe('agent 操作，不知道成没成')
  await see({ kind: 'held', hold: mine() })
  expect(mark()).toBeNull()
})

it('takes nothing on the picture but points out the button that lets the person in', async () => {
  const { see, asked } = await shown([view('w1')])
  await see(picture(1, 'avc1'))
  const canvas = screen.getByRole('img')
  fireEvent.pointerDown(canvas, { button: 0 })
  fireEvent.click(canvas)
  fireEvent.keyDown(canvas, { key: 'a' })
  await settle()
  expect(document.querySelector('[data-nudged]')?.textContent).toBe('接管')
  expect(asked('take-window')).toEqual([])
})

it('takes the hands of the person in the picture once they have the window, sends whole words, and nothing after', async () => {
  const { see, asked, script } = await shown([view('w1')])
  const canvas = screen.getByRole('img')
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 400, 200))
  Object.assign(canvas, { setPointerCapture: () => undefined })
  await see(picture(1, 'avc1'), { kind: 'held', hold: mine() })
  const keys = screen.getByRole('textbox', { name: '往窗口里打字' })
  expect(document.activeElement).toBe(keys)
  const place = { clientX: 200, clientY: 150, pointerId: 1 }
  const wheel = { ...place, deltaX: 0, deltaY: 40, deltaMode: 0 }
  fireEvent.pointerDown(canvas, { ...place, button: 0 })
  fireEvent.pointerUp(canvas, { ...place, button: 0 })
  // The DOM of the test keeps neither where a wheel turned nor what an input method says.
  fireEvent(canvas, Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), wheel))
  fireEvent.keyDown(keys, { key: 's', metaKey: true })
  const composed = (name: string, data: string) =>
    fireEvent(keys, Object.assign(new Event(name, { bubbles: true }), { data }))
  composed('compositionupdate', 'ni')
  composed('compositionend', '你')
  await settle()
  const batches = asked('use-window')
  expect(batches.map(({ window, number }) => [window, number])).toEqual([
    ['w1', 1],
    ['w1', 2],
  ])
  const at = { x: 2_500, y: 5_000 }
  expect(batches.flatMap(({ inputs }) => inputs)).toEqual([
    { act: 'down', button: 'left', clicks: 1, at },
    { act: 'up', button: 'left', clicks: 1, at },
    { act: 'wheel', down: 1_000, at },
    { act: 'key', key: 'Meta+s' },
    { act: 'text', text: '你' },
  ])
  expect([keys.style.left, keys.style.top]).toEqual(['25%', '50%'])

  script['use-window'] = { outcome: 'conflict', body: { reason: 'not-taken' } }
  fireEvent.keyDown(keys, { key: 'a' })
  await settle()
  expect(text()).toContain('窗口没收下')
  script['use-window'] = new Error('dropped')
  fireEvent.keyDown(keys, { key: 'b' })
  await settle()
  expect(text()).toContain('不知道到没到')
  script['use-window'] = { outcome: 'conflict', body: { reason: 'not-operating' } }
  fireEvent.keyDown(keys, { key: 'c' })
  await settle()
  expect(text()).not.toContain('刚才的操作')
  const before = asked('use-window').length
  await see({ kind: 'held', hold: mine({ locked: true }) })
  fireEvent.keyDown(keys, { key: 'd' })
  await settle()
  expect(asked('use-window')).toHaveLength(before)
})

it.each([
  [{ holder: 'agent' as const, locked: false }, ['接管', '熔断']],
  [{ holder: 'agent' as const, locked: true }, ['接管', '解锁']],
  [mine(), ['锁住', '交还']],
  [mine({ asked: true }), ['锁住', '做不了', '交还']],
  [mine({ asked: true, operating: false }), ['做不了', '做好了', '接管']],
  [mine({ locked: true }), ['交还', '解锁']],
])('offers what may be done with a window held as %o', async (hold, choices) => {
  const { see } = await shown([view('w1')])
  await see({ kind: 'held', hold })
  expect(words()).toEqual(choices)
})

it('takes, stops, unlocks and gives back by a button each', async () => {
  const { asked, see } = await shown([view('w1')])
  await press('接管')
  await press('熔断')
  await see({ kind: 'held', hold: mine({ asked: true }) })
  await press('做不了')
  await press('交还')
  await see({ kind: 'held', hold: mine({ locked: true }) })
  await press('解锁')
  expect([asked('take-window'), asked('lock-window'), asked('unlock-window')]).toEqual([
    [at('w1')],
    [at('w1')],
    [at('w1')],
  ])
  expect(asked('return-window')).toEqual([
    { ...at('w1'), did: 'cannot' },
    { ...at('w1'), did: 'done' },
  ])
})

it('stops a whole application from the menu beside the buttons, says so, and lets it go by the button', async () => {
  const { asked, list } = await shown([view('w1')])
  fireEvent.pointerDown(screen.getByRole('button', { name: '整个应用' }), { button: 0 })
  await settle()
  fireEvent.click(screen.getByText('熔断「Notes」的全部窗口'))
  await settle()
  await list([view('w1', { app: { run: 'notes#1', name: 'Notes', locked: true } })])
  expect(selected()).toContain('已锁住')
  expect(text()).toContain('你熔断了「Notes」，它的窗口 agent 一扇也碰不了')
  expect(words()).toEqual(['接管', '解锁'])
  await press('解锁')
  const app = { tenant: TENANT, app: 'notes#1' }
  expect([asked('lock-app'), asked('unlock-app'), asked('unlock-window')]).toEqual([
    [app],
    [app],
    [],
  ])
})

it('says where the stop on everything is taken off, for it is not here', async () => {
  await shown([view('w1')], { locked: true })
  expect(text()).toContain('到屏幕顶上的菜单栏里按「全部解锁」')
  expect(text()).not.toContain('agent 随时可以用')
  expect(words()).toEqual(['接管'])
})

it('goes where the agent goes until the person picks a window, and stays with one they took', async () => {
  const [one, two] = [view('w1', { busy: true }), view('w2')]
  const { list, looks } = await shown([one, two])
  expect(selected()).toContain('Plan w1')
  await list([view('w1'), view('w2', { busy: true })])
  expect(selected()).toContain('Plan w2')
  fireEvent.click(screen.getByRole('tab', { name: /Plan w1/u }))
  await settle()
  expect(selected()).toContain('Plan w1')
  await press('去 agent 正在用的那扇窗')
  expect(selected()).toContain('Plan w2')
  await press('接管')
  await list([view('w1', { busy: true }), view('w2', { hold: mine() })])
  expect([selected(), looks.of(SESSION)]).toEqual([expect.stringContaining('Plan w2'), 'w2'])
  await press('交还')
  expect(looks.of(SESSION)).toBeNull()
})

it('stays where the person went while they waited for the answer', async () => {
  const { client, looks } = await shown([view('w1', { busy: true }), view('w2')])
  let answers: (answer: unknown) => void = () => undefined
  const slow = () => new Promise(resolve => (answers = resolve))
  Object.assign(client, { 'lock-window': slow, 'return-window': slow })
  await press('熔断')
  fireEvent.click(screen.getByRole('tab', { name: /Plan w2/u }))
  await settle()
  answers({ outcome: 'succeeded', body: {} })
  await settle()
  expect([selected(), looks.of(SESSION)]).toEqual([expect.stringContaining('Plan w2'), 'w2'])
})

it('shows one that waits for the person first, and marks those of an agent that was sent out', async () => {
  const child = view('w3', { session: 'f'.repeat(64), busy: true })
  const named = view('w4', { session: 'e'.repeat(64), agent: '运费' })
  const { list } = await shown([child, view('w1'), named])
  const tabs = ['w3', 'w4', 'w1'].map(
    one => screen.getByRole('tab', { name: new RegExp(one, 'u') }).textContent,
  )
  expect(tabs).toEqual([
    expect.stringContaining('派出的 agent'),
    expect.stringContaining('运费'),
    expect.not.stringMatching(/运费|派出/u),
  ])
  await list([child, view('w1', { hold: mine({ asked: true, operating: false }) })])
  expect(selected()).toContain('Plan w1')
  expect(selected()).toContain('待回复')
})

it('says so when the pictures broke, the window closed, or the system lets nobody see', async () => {
  const { sights, see } = await shown([view('w1')])
  await see({ kind: 'dark' })
  expect(text()).toContain('系统还没许 omne 录屏')
  expect(words()).toEqual(['接管', '熔断'])
  expect(document.querySelector<HTMLElement>('canvas')?.hidden).toBe(true)
  sights[0]!.end({ kind: 'uncertain' })
  await settle()
  expect(text()).toContain('画面断了，正在重新连上')
  expect(text()).not.toContain('录屏')
  cleanup()
  const other = await shown([view('w1')])
  other.sights[0]!.end({ kind: 'ended', reason: 'closed' })
  await settle()
  expect(text()).toContain('这扇窗已经关了')
  expect(words()).toEqual([])
})

it('keeps what was told last, whichever answer comes in late, and goes by the list while the pictures are away', async () => {
  const { sights, see, list, client } = await shown([view('w1')])
  await see({ kind: 'held', hold: { holder: 'agent', locked: true } })
  expect(words()).toEqual(['接管', '解锁'])
  sights[0]!.end({ kind: 'uncertain' })
  await list([view('w1', { hold: mine() })])
  expect(words()).toEqual(['锁住', '交还'])

  const waiting: ((answer: unknown) => void)[] = []
  const slow = () => new Promise(resolve => waiting.push(resolve))
  Object.assign(client, { 'list-windows': slow })
  await list([])
  await list([])
  const told = (hold: object) => ({
    outcome: 'succeeded',
    body: { locked: false, windows: [view('w1', { hold })], unplaced: 0 },
  })
  waiting[1]!(told({ holder: 'agent', locked: true }))
  await settle()
  waiting[0]!(told({ holder: 'agent', locked: false }))
  await settle()
  expect(words()).toEqual(['接管', '解锁'])
})

it('says when nobody knows whether a button did anything, or why it did not', async () => {
  const { script } = await shown([view('w1')])
  script['take-window'] = new Error('dropped')
  await press('接管')
  expect(text()).toContain('不知道成没成')
  script['lock-window'] = { outcome: 'conflict', body: { reason: 'another-tenant' } }
  await press('熔断')
  expect(text()).toContain('归另一个账户')
})
