// @vitest-environment happy-dom
import type { Context } from '@deepseek-ai/cordis'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sessionSide } from '../src/cordis.ts'
import {
  BackgroundCallsStore,
  type BackgroundCallItem,
  type BackgroundCallsView,
} from '../src/model/background-calls.ts'
import type { SessionResource, SessionResources } from '../src/model/session-resources.ts'
import {
  BackgroundHint,
  BackgroundPane,
  SideWithBackground,
  type PlaceTab,
} from '../src/view/background-pane.tsx'
import './fixtures/dom.ts'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'
import { assistantEntry, listed, listPage, page } from './fixtures/frames.ts'
import { iconButton } from './fixtures/icon-button.ts'
import { stubRoom } from './fixtures/room.ts'
import { mountModule } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const item = (id: string, extra: Partial<BackgroundCallItem> = {}): BackgroundCallItem =>
  ({
    id,
    producer: { kind: 'tool', call: `ref-${id}` },
    label: { intent: '构建前端产物', tool: 'Shell', command: 'execute', preview: 'pnpm build' },
    source: 'threshold',
    status: 'running',
    stop: null,
    lastLine: 'step 3/7',
    ...extra,
  }) as BackgroundCallItem

function storeWith(
  view: BackgroundCallsView,
  answer: Promise<string | null> = Promise.resolve(null),
) {
  const stop = vi.fn(() => answer)
  const store = {
    read: () => view,
    subscribe: () => () => {},
    stop,
  } as unknown as BackgroundCallsStore
  return { store, stop }
}

const rowOf = (id: string) => document.querySelector<HTMLElement>(`[data-call="${id}"]`)!
const triggerOf = (id: string) =>
  rowOf(id).querySelector<HTMLElement>('[data-slot="collapsible-trigger"]')!
const detailOf = (id: string) => rowOf(id).querySelector<HTMLElement>('[data-expand-content]')!
const stopping = (id: string) =>
  triggerOf(id).querySelector('[role="status"][aria-label="正在停"] [data-loading-indicator]') !==
  null

function pane(calls: readonly BackgroundCallItem[], answer?: Promise<string | null>) {
  const made = storeWith({ kind: 'listed', calls }, answer)
  const detail = vi.fn((call: string) => <i data-testid={`detail-${call}`} />)
  render(<BackgroundPane store={made.store} tenant="t" session="s" detail={detail} />)
  return { ...made, detail }
}

describe('a call in 后台 is one process row (C26)', () => {
  it('the row is the intent; running, what the list holds, says no word; no number anywhere', () => {
    pane([item('b1')])
    const trigger = triggerOf('b1')
    expect(trigger.querySelector('.omne-background-call-intent')?.textContent).toBe('构建前端产物')
    expect(trigger.querySelector('[data-state-word]')).toBeNull()
    expect(rowOf('b1').textContent).not.toContain('b1')
  })

  it('a call with no intent is named by what it runs, never by a placeholder', () => {
    const label = { intent: null, tool: 'Shell', command: 'execute', preview: 'pnpm build' }
    pane([item('b1', { label } as Partial<BackgroundCallItem>)])
    expect(triggerOf('b1').querySelector('.omne-background-call-intent')?.textContent).toBe(
      'Shell execute',
    )
    expect(rowOf('b1').querySelector('.omne-background-call-action')).toBeNull()
    expect(rowOf('b1').textContent).not.toContain('没有写意图')
  })

  it('each other state Tool reports is one word (queued, ended, not known); stopping is the activity mark', () => {
    const states = ['queued', 'running', 'ended-pending', 'stopping', 'unknown'] as const
    pane(states.map((status, index) => item(`b${index + 1}`, { status })))
    const words = states.map((_, index) =>
      triggerOf(`b${index + 1}`).querySelector('[data-state-word]'),
    )
    expect(
      words.map(word => [word?.textContent ?? null, word?.getAttribute('data-fact') ?? null]),
    ).toEqual([
      ['排队中', 'accepted'],
      [null, null],
      ['已结束', 'released'],
      [null, null],
      ['结果不明', 'unknown'],
    ])
    expect(stopping('b4')).toBe(true)
  })

  it("it unfolds in place: the action, the command and its preview on a code surface, then the detail; the last line is the output's own", () => {
    const { detail } = pane([item('b1')])
    expect(triggerOf('b1').getAttribute('aria-expanded')).toBe('false')
    expect(detailOf('b1').getAttribute('aria-hidden')).toBe('true')
    fireEvent.click(triggerOf('b1'))
    expect(triggerOf('b1').getAttribute('aria-expanded')).toBe('true')
    const shown = detailOf('b1')
    expect(shown.getAttribute('aria-hidden')).toBeNull()
    const parts = [...shown.querySelector('.omne-background-call-detail')!.children]
    expect(parts.map(part => part.className || part.tagName)).toEqual([
      'omne-background-call-action',
      'code-surface',
      'I',
    ])
    expect(parts[0]?.textContent).toBe('Shell')
    expect(parts[1]?.querySelector('.code-surface-name')?.textContent).toBe('execute')
    expect(parts[1]?.querySelector('pre')?.textContent).toBe('pnpm build')
    expect(shown.textContent).not.toContain('step 3/7')
    expect(detail).toHaveBeenCalledWith('ref-b1')
    expect(screen.getByTestId('detail-ref-b1')).toBeTruthy()
  })

  it('with nothing to preview there is no empty surface: the command stays with the tool', () => {
    const label = (command: string | null, preview: string) =>
      ({ intent: '读', tool: 'Files', command, preview }) as BackgroundCallItem['label']
    pane([
      item('b1', { label: label('read', '') }),
      item('b2', { label: label(null, '') }),
      item('b3', { label: label(null, 'a.txt') }),
    ])
    const action = (id: string) =>
      rowOf(id).querySelector('.omne-background-call-action')?.textContent
    expect([action('b1'), action('b2'), action('b3')]).toEqual(['Files read', 'Files', 'Files'])
    expect(rowOf('b1').querySelector('.code-surface')).toBeNull()
    expect(rowOf('b2').querySelector('.code-surface')).toBeNull()
    expect(rowOf('b3').querySelector('.code-surface-name')?.textContent).toBe('预览')
  })

  it('a stop not yet proven is the activity mark on the row, named 正在停; who stopped it is said only when it was not the person', () => {
    const stop = (progress: 'requested' | 'accepted' | 'proven') =>
      ({ initiator: 'user', reason: '不需要了', progress }) as BackgroundCallItem['stop']
    pane([
      item('b1', { stop: stop('requested') }),
      item('b2', { status: 'stopping', stop: stop('accepted') }),
      item('b3', { status: 'stopping', stop: stop('proven') }),
      item('b4', { stop: { initiator: 'agent', reason: null, progress: 'requested' } }),
      item('b5'),
    ])
    expect(['b1', 'b2', 'b3', 'b4', 'b5'].map(stopping)).toEqual([true, true, true, true, false])
    expect(triggerOf('b1').querySelector('[data-state-word]')).toBeNull()
    const told = (id: string) => rowOf(id).querySelector('.omne-background-call-last')?.textContent
    expect([told('b1'), told('b4')]).toEqual([undefined, 'Agent 要停下它'])
    expect(document.body.textContent).not.toMatch(/已请求|已受理|已证实/u)
    expect(document.querySelector('[role="progressbar"], progress, meter')).toBeNull()
  })

  it('停止 is the one action at the row end, only while no stop is asked and the call has not ended', () => {
    pane([
      item('b1'),
      item('b2', { stop: { initiator: 'user', reason: null, progress: 'requested' } }),
      item('b3', { status: 'ended-pending' }),
    ])
    const actions = (id: string) =>
      within(rowOf(id).querySelector<HTMLElement>('.omne-background-call-row')!)
        .getAllByRole('button')
        .map(button => button.getAttribute('aria-label') ?? button.textContent)
    expect(actions('b1')).toEqual(['构建前端产物', '停止'])
    expect(iconButton(rowOf('b1'), '停止', 'stop').getAttribute('data-size')).toBe('icon-compact')
    expect(actions('b2')).toHaveLength(1)
    expect(actions('b3')).toHaveLength(1)
  })

  it('pressed, 停止 itself shows the wait; the result is written under that row, neutral', async () => {
    let answer: (text: string) => void = () => {}
    const { stop } = pane(
      [item('b1'), item('b2')],
      new Promise<string>(resolve => (answer = resolve)),
    )
    const button = iconButton(rowOf('b1'), '停止', 'stop')
    fireEvent.click(button)
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(iconButton(rowOf('b1'), '停止', 'activity')).toBe(button)
    expect(button.querySelector('[data-icon="stop"]')).toBeNull()
    fireEvent.click(button)
    expect(stop).toHaveBeenCalledTimes(1)
    expect(stop).toHaveBeenCalledWith('t', 's', expect.objectContaining({ id: 'b1' }))
    await act(async () => answer('停止没有送达：没有权限，或登录已失效。'))
    expect(button.getAttribute('aria-busy')).toBeNull()
    expect(iconButton(rowOf('b1'), '停止', 'stop')).toBe(button)
    const said = rowOf('b1').querySelector('.omne-background-call-said')
    expect(said?.textContent).toBe('停止没有送达：没有权限，或登录已失效。')
    expect(said?.previousElementSibling?.className).toBe('omne-background-call-row')
    expect(said?.closest('[data-tone]')).toBeNull()
    expect(rowOf('b2').querySelector('.omne-background-call-said')).toBeNull()
  })
})

describe('what a stop that did not land says (C26)', () => {
  it('in words: a refusal gives its reason, a result nobody knows is said as such, no outcome code', async () => {
    const said: (string | null)[] = []
    for (const outcome of ['denied', 'unknown', 'basis-unavailable']) {
      const client = {
        'list-background-calls': async () => ({ outcome: 'succeeded', body: { calls: [] } }),
        'stop-call': async () => ({ outcome }),
      }
      const store = new BackgroundCallsStore(client as never, 60_000)
      said.push(await store.stop(TENANT, 'ses_a', item('b1')))
    }
    expect(said).toEqual([
      '停止没有送达：没有权限，或登录已失效。',
      '不知道停没停下，可以再停一次。',
      '停止没有送达：服务端暂时不能处理，稍后再试。',
    ])
  })
})

describe('the 后台 pane while it reads, when it is empty or cannot read (C26)', () => {
  it('reading is the activity mark with its words; empty is the shared empty state', () => {
    render(
      <BackgroundPane
        store={storeWith({ kind: 'unread' }).store}
        tenant="t"
        session="s"
        detail={() => null}
      />,
    )
    const reading = screen.getByRole('status', { name: '正在读后台调用…' })
    expect(reading.querySelector('[data-loading-indicator]')).not.toBeNull()
    cleanup()
    pane([])
    expect(document.querySelector('.empty-state')?.textContent).toBe('没有在后台的调用。')
  })

  it('a list it cannot read is a sentence; the outcome stays in 详情, a refusal is neutral', () => {
    const tones: (string | null)[] = []
    for (const reason of ['basis-unavailable', 'denied']) {
      const away = storeWith({ kind: 'unreadable', reason }).store
      render(<BackgroundPane store={away} tenant="t" session="s" detail={() => null} />)
      const notice = screen.getByText('后台调用现在读不到。').closest('[data-inline-notice]')
      expect(notice?.querySelector('code')?.textContent).toBe(reason)
      expect(screen.queryByText(new RegExp(`读不到：${reason}`))).toBeNull()
      tones.push(notice?.getAttribute('data-tone') ?? null)
      cleanup()
    }
    expect(tones).toEqual(['caution', 'neutral'])
  })
})

describe('the hint above the composer (C26)', () => {
  it('a line of receipt weight, 后台有 n 项在跑, that can be pressed; nothing without calls', () => {
    const two = storeWith({ kind: 'listed', calls: [item('b1'), item('b2')] }).store
    render(<BackgroundHint store={two} tenant="t" session="s" />)
    const hint = screen.getByRole('button', { name: '后台有 2 项在跑' })
    expect(hint.classList.contains('omne-background-hint')).toBe(true)
    cleanup()
    const none = storeWith({ kind: 'listed', calls: [] }).store
    const { container } = render(<BackgroundHint store={none} tenant="t" session="s" />)
    expect(container.textContent).toBe('')
  })
})

describe('the 后台 item of the side area (C26)', () => {
  it('appears after the other entries while calls run in the background, and not otherwise', () => {
    const others = [{ id: 'notes', label: '笔记', node: <p>notes</p> }]
    const running = storeWith({ kind: 'listed', calls: [item('b1'), item('b2')] }).store
    render(
      <SideWithBackground
        entries={others}
        store={running}
        tenant="t"
        session="s"
        detail={() => null}
      />,
    )
    const tab = screen.getByRole('button', { name: /^后台/ })
    expect(tab.closest('[data-slot="segmented"]')).not.toBeNull()
    expect(tab.querySelector('.omne-session-side-label')?.textContent).toBe('后台')
    expect(tab.querySelector('.omne-session-side-number')?.textContent).toBe('2')
    expect(screen.getByRole('button', { name: '笔记' }).textContent).toBe('笔记')
    cleanup()
    render(
      <SideWithBackground
        entries={[]}
        store={running}
        tenant="t"
        session="s"
        detail={() => null}
      />,
    )
    const title = document.querySelector('.omne-session-side-title')
    expect(title?.tagName).toBe('H3')
    expect(title?.querySelector('.omne-session-side-label')?.textContent).toBe('后台')
    expect(title?.querySelector('.omne-session-side-number')?.textContent).toBe('2')
    cleanup()
    const idle = storeWith({ kind: 'listed', calls: [] }).store
    const { container } = render(
      <SideWithBackground entries={[]} store={idle} tenant="t" session="s" detail={() => null} />,
    )
    expect(container.textContent).toBe('')
  })
})

it('a tab its owner says is empty for this session is not shown, and comes when it no longer is', () => {
  const idle = storeWith({ kind: 'listed', calls: [] }).store
  const listeners = new Set<() => void>()
  let isHidden = true
  const standing = {
    get: () => ({
      subscribe: (_tenant: string, _session: string, listener: () => void) => {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
      isHidden: (_tenant: string, session: string, tab: string) =>
        isHidden && session === 's' && tab === 'notes',
    }),
    subscribe: () => () => undefined,
  }
  const held = standing.get()
  const others = [
    { id: 'notes', label: '笔记', node: <p>notes</p> },
    { id: 'files', label: '文件', node: <p>files</p> },
  ]
  const { unmount } = render(
    <SideWithBackground
      entries={others}
      store={idle}
      standing={{ ...standing, get: () => held }}
      tenant="t"
      session="s"
      detail={() => null}
    />,
  )
  expect(screen.queryByText('notes')).toBeNull()
  expect(screen.getByText('files')).toBeTruthy()
  isHidden = false
  act(() => {
    for (const listener of listeners) listener()
  })
  expect(screen.getByRole('button', { name: '笔记' })).toBeTruthy()
  unmount()
  expect(listeners.size).toBe(0)
})

describe('when the last call in the background ends (C26)', () => {
  it('后台 stays for this session and says it is empty; another session has none', () => {
    const others = [{ id: 'notes', label: '笔记', node: <p>notes</p> }]
    const running = storeWith({ kind: 'listed', calls: [item('b1')] }).store
    const idle = storeWith({ kind: 'listed', calls: [] }).store
    const side = (store: BackgroundCallsStore, session: string) => (
      <SideWithBackground
        entries={others}
        store={store}
        tenant="t"
        session={session}
        detail={() => null}
      />
    )
    const view = render(side(running, 's'))
    fireEvent.click(screen.getByRole('button', { name: /^后台/ }))
    view.rerender(side(idle, 's'))
    const tab = screen.getByRole('button', { name: /^后台/ })
    expect(tab.querySelector('.omne-session-side-number')).toBeNull()
    expect(screen.getByText('没有在后台的调用。')).toBeTruthy()
    view.rerender(side(idle, 'other'))
    expect(screen.queryByRole('button', { name: /^后台/ })).toBeNull()
  })

  it('a call whose output no domain draws keeps its last line', () => {
    const made = storeWith({ kind: 'listed', calls: [item('b1')] })
    render(<BackgroundPane store={made.store} tenant="t" session="s" detail={() => []} />)
    expect(rowOf('b1').querySelector('.omne-background-call-last')?.textContent).toBe('step 3/7')
  })
})

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

/** The conversation page with one session open, two calls in its background and a 笔记 entry beside 后台. */
async function openedWithCalls() {
  const fake = createFakeClient()
  const client = {
    ...fake.client,
    'list-background-calls': async () => ({
      outcome: 'succeeded',
      body: { calls: [item('b1'), item('b2')] },
    }),
  } as unknown as FakeClient['client']
  const { root } = await mountModule(client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page([assistantEntry('1', '1', '好的')], '1'),
  })
  await settle()
  const fiber = root.plugin({
    name: 'notes',
    inject: ['shell'],
    apply: (ctx: Context) =>
      sessionSide.contribute(ctx.shell, {
        id: 'notes',
        order: 0,
        label: '笔记',
        render: () => <p data-testid="notes">notes</p>,
      }),
  })
  await act(async () => {
    await fiber
  })
  await settle()
}

const side = () => document.querySelector<HTMLElement>('.omne-session-side')
const hint = () => screen.getByRole('button', { name: '后台有 2 项在跑' })
const chosenPane = () =>
  side()?.querySelector<HTMLElement>('[data-side-pane]:not([hidden])')?.dataset['sidePane']

const BOXES = new Map([
  ['.omne-session-bar', { left: 240, top: 0, width: 900, height: 64 }],
  ['[data-figure-seat="header"]', { left: 674, top: 16, width: 32, height: 32 }],
])

describe('pressing the hint opens the side area on 后台 (C26)', () => {
  it('docked and folded, with another tab chosen: the side area unfolds with 后台 chosen', async () => {
    stubRoom(1440)
    await openedWithCalls()
    expect(side()?.dataset['presentation']).toBe('docked')
    fireEvent.click(screen.getByRole('button', { name: 'Agent' }))
    fireEvent.click(screen.getByRole('button', { name: '笔记' }))
    fireEvent.click(screen.getByRole('button', { name: '收起侧边区' }))
    expect(side()?.dataset['open']).toBe('false')
    expect(chosenPane()).toBe('notes')
    fireEvent.click(hint(), { detail: 1 })
    expect(side()?.dataset['open']).toBe('true')
    expect(chosenPane()).toBe('background-calls')
    expect(hint().getAttribute('aria-controls')).toBe(side()?.id)
  })

  it('narrow: the light ink bubble opens on 后台, and the tab stays chosen when it docks again', async () => {
    const room = stubRoom(800, BOXES)
    await openedWithCalls()
    expect(side()).toBeNull()
    fireEvent.click(hint(), { detail: 1 })
    expect(side()?.dataset['presentation']).toBe('bubble')
    expect(chosenPane()).toBe('background-calls')
    act(() => room.resize(1440))
    expect(side()?.dataset['presentation']).toBe('docked')
    expect(chosenPane()).toBe('background-calls')
  })

  it('pressed from the keyboard, the bubble takes the focus; from the pointer, it does not', async () => {
    stubRoom(800, BOXES)
    await openedWithCalls()
    const frame = async () =>
      act(async () => {
        await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)))
      })
    fireEvent.click(hint(), { detail: 1 })
    await frame()
    expect(side()?.contains(document.activeElement)).toBe(false)
    fireEvent.keyDown(side()!, { key: 'Escape' })
    fireEvent.click(hint(), { detail: 0 })
    await frame()
    expect(document.activeElement).toBe(side()?.querySelector('[data-initial-focus]'))
  })
})

describe('where the side area opens for the place a session works in', () => {
  const files = { id: 'files', label: '文件', node: <p>files</p> }
  const own = { id: 'studio', label: '画室', node: <p>studio</p> }
  const notes = { id: 'notes', label: '笔记', node: <p>notes</p> }
  function placeOf(kind: SessionResource['kind']) {
    let now = { kind } as SessionResource
    const listeners = new Set<() => void>()
    const resources: SessionResources = {
      read: () => now,
      subscribe: (_tenant, _session, listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      choose: () => '不在这里',
    }
    const become = (next: SessionResource['kind']) =>
      act(() => {
        now = { kind: next } as SessionResource
        for (const listener of listeners) listener()
      })
    return { place: { id: 'files', resources }, become }
  }
  const side = (place: PlaceTab, matched: readonly (typeof own)[] = []) => (
    <SideWithBackground
      entries={[notes, files]}
      matched={matched}
      store={storeWith({ kind: 'listed', calls: [item('b1')] }).store}
      place={place}
      tenant="t"
      session="s"
      detail={() => null}
    />
  )
  const tabs = () => [...document.querySelectorAll('[data-segment]')].map(tab => tab.textContent)
  const standing = () =>
    document.querySelector('[data-side-pane]:not([hidden])')?.getAttribute('data-side-pane')

  it('on its files while it has a workspace: neither a call under way nor a tab of its agent takes that place', () => {
    render(side(placeOf('attached').place, [own]))
    expect(tabs()).toEqual(['文件', '画室', '笔记', '后台1'])
    expect(standing()).toBe('files')
  })

  it('without a workspace: on the tab of its agent, else on what is under way', () => {
    render(side(placeOf('none').place, [own]))
    expect(standing()).toBe('studio')
    cleanup()
    render(side(placeOf('emptied').place))
    expect(standing()).toBe('background-calls')
  })

  it.each(['unread', 'none', 'emptied', 'unreadable'] as const)(
    'a workspace that comes while the area is open has its files in front, after %s; a choice of the person stays',
    before => {
      const late = placeOf(before)
      render(side(late.place))
      expect(standing()).toBe('background-calls')
      late.become('attached')
      expect(standing()).toBe('files')
      late.become('none')
      expect(standing()).toBe('files')
      cleanup()
      const chosen = placeOf(before)
      render(side(chosen.place))
      fireEvent.click(screen.getByRole('button', { name: '笔记' }))
      chosen.become('attached')
      expect(standing()).toBe('notes')
    },
  )
})
