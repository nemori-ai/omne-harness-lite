// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SESSION_DOCK } from '../src/cordis.ts'
import {
  CALL_FOCUS_KEY,
  type CallCellProps,
  type CallPlace,
  type CallStanding,
  type SessionCallFace,
} from '../src/model/call-face.ts'
import type { CallSaid } from '../src/model/live-call.ts'
import { NativeCall } from '../src/view/call-places.tsx'
import { createFakeClient } from './fixtures/fake-client.ts'
import { assistantEntry, listed, listPage, page } from './fixtures/frames.ts'
import { mountModule, providerOf, TAKEN, type TestShell } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** A face of calls as the domain of calls would fill it, with the standing the case sets. */
function fakeFace() {
  let standing: CallStanding = 'none'
  const listeners = new Set<() => void>()
  const set = (next: CallStanding) => {
    standing = next
    for (const listener of listeners) listener()
  }
  const places: CallPlace[] = []
  const face: SessionCallFace = {
    subscribe: (place, listener) => {
      places.push(place)
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    standing: () => standing,
    Entry: () => (standing === 'call' ? null : <button type="button">通话</button>),
    Status: ({ at }: CallCellProps) =>
      standing === 'notice' ? <p>没接通：连不上模型供应商。</p> : <span data-at={at}>在听</span>,
    Sources: () => null,
    Mute: () => <button type="button">静音</button>,
    HangUp: () => (
      <button type="button" onClick={() => set('none')}>
        挂断
      </button>
    ),
  }
  return { face, set, places }
}

function memoryStore(held: Record<string, string> = {}) {
  const store = {
    getItem: (key: string) => held[key] ?? null,
    setItem: (key: string, value: string) => void (held[key] = value),
  } as unknown as Storage
  return { store: () => store, held }
}

const SAID: readonly CallSaid[] = [
  { kind: 'said', key: '13', who: 'user', text: '刚才说的代号是什么？', atMs: 8000 },
  { kind: 'said', key: '15', who: 'agent', text: '代号是海獭。', atMs: 11_000 },
]

/** The places on their own, inside the page's column with a timeline and a composer standing in. */
function placed(
  options: {
    standing?: CallStanding
    store?: () => Storage
    waiting?: number
    decisions?: React.ReactNode
  } = {},
) {
  const { face, set } = fakeFace()
  if (options.standing !== undefined) set(options.standing)
  const handed = vi.fn((own: string | null, at: 'bar' | 'stage') => (
    <span data-handed={at}>{own}</span>
  ))
  render(
    <div className="omne-session-main">
      <NativeCall
        face={face}
        place={{ tenant: TENANT, session: 'ses_a' }}
        open="call-1"
        said={SAID}
        waiting={options.waiting ?? 0}
        handed={handed}
        decisions={options.decisions ?? null}
        store={options.store ?? memoryStore().store}
      >
        {({ bar, entry }) => (
          <>
            <div className="omne-conversation">时间线</div>
            {bar}
            <form className="omne-composer">
              <textarea aria-label="输入消息" data-omne-part="session.composer.input" />
              {entry}
            </form>
          </>
        )}
      </NativeCall>
    </div>,
  )
  return { set, handed }
}

const stage = () => screen.queryByRole('region', { name: '通话舞台' })
const flow = () => document.querySelector<HTMLElement>('.omne-call-flow')!

describe('the call bar', () => {
  it('is not there while there is no call; a word on the last call stands where the bar would', () => {
    const { set } = placed()
    const none = document.querySelector('[data-omne-part="session.call-bar"]')
    act(() => set('notice'))
    const said = document.querySelector('[data-omne-part="session.call-bar"]')
    expect([none, said?.textContent, said?.tagName]).toEqual([
      null,
      '没接通：连不上模型供应商。',
      'DIV',
    ])
  })

  it('in a call: state, what the background does, how many wait, 专注, mute, hang up, in this order', () => {
    placed({ standing: 'call', waiting: 2 })
    const bar = screen.getByRole('region', { name: '通话' })
    expect([...bar.querySelectorAll('span[data-at], [data-handed], [role="status"], button')].map(
      node => node.textContent,
    )).toEqual(['在听', 'call-1', '2 件事在等你决定', '专注', '静音', '挂断'])
    expect(bar.getAttribute('data-omne-part')).toEqual('session.call-bar')
  })

  it('says nothing of waiting while nothing waits, and keeps the place to read it out once it does', () => {
    placed({ standing: 'call' })
    const live = screen.getByRole('region', { name: '通话' }).querySelector('[role="status"]')
    expect([live?.textContent, live?.className]).toEqual(['', 'omne-call-waiting'])
  })
})

describe('专注: the column becomes the call stage', () => {
  it('turns the column into the stage and back; the keyboard lands on the way back, then on 专注', () => {
    const { store, held } = memoryStore()
    placed({ standing: 'call', store })
    fireEvent.click(screen.getByRole('button', { name: '专注' }))
    const staged = [
      flow().hidden,
      stage()?.getAttribute('data-omne-part'),
      document.activeElement?.textContent,
      held[CALL_FOCUS_KEY],
    ]
    fireEvent.click(screen.getByRole('button', { name: '回到对话' }))
    expect([
      staged,
      [flow().hidden, document.querySelector('[data-omne-part="session.call-stage"]'), document.activeElement?.textContent, held[CALL_FOCUS_KEY]],
    ]).toEqual([
      [true, 'session.call-stage', '回到对话', 'stage'],
      [false, null, '专注', 'conversation'],
    ])
  })

  it('shows what is said now large and the line before it smaller, with who said it', () => {
    placed({ standing: 'call', store: memoryStore({ [CALL_FOCUS_KEY]: 'stage' }).store })
    const words = document.querySelector('.omne-call-stage-words')!
    expect([...words.children].map(node => [node.className, node.textContent])).toEqual([
      ['omne-call-stage-now', '代号是海獭。'],
      ['omne-call-stage-before', '你：刚才说的代号是什么？'],
    ])
  })

  it('has the rail of what the call handed over and the cards waiting, and the row of controls in order', () => {
    placed({
      standing: 'call',
      waiting: 1,
      store: memoryStore({ [CALL_FOCUS_KEY]: 'stage' }).store,
      decisions: <button type="button">允许这一次</button>,
    })
    const rail = screen.getByRole('complementary', { name: '这通电话里的事' })
    const dock = document.querySelector('.omne-call-stage-dock')!
    expect([
      [...rail.querySelectorAll('h3')].map(node => node.textContent),
      rail.querySelector('[data-handed]')?.getAttribute('data-handed'),
      within(rail).getByRole('button').textContent,
      [...dock.querySelectorAll('button')].map(node => node.textContent),
    ]).toEqual([
      ['这通电话里交出的事', '等你决定'],
      'stage',
      '允许这一次',
      ['静音', '打字', '回到对话', '挂断'],
    ])
  })

  it('打字 goes back to the conversation with the caret in the composer', () => {
    placed({ standing: 'call', store: memoryStore({ [CALL_FOCUS_KEY]: 'stage' }).store })
    fireEvent.click(screen.getByRole('button', { name: '打字' }))
    expect([flow().hidden, document.activeElement?.getAttribute('aria-label')]).toEqual([
      false,
      '输入消息',
    ])
  })

  it('a hang-up on the stage goes back to the conversation; the next call opens on the stage, as chosen', () => {
    const { store } = memoryStore()
    const { set } = placed({ standing: 'call', store })
    fireEvent.click(screen.getByRole('button', { name: '专注' }))
    fireEvent.click(within(stage()!).getByRole('button', { name: '挂断' }))
    const after = [flow().hidden, stage(), document.activeElement?.getAttribute('aria-label')]
    act(() => set('call'))
    expect([after, stage()?.getAttribute('data-omne-part')]).toEqual([
      [false, null, '输入消息'],
      'session.call-stage',
    ])
  })

  it('a store that throws on read and on write: the page draws, in the conversation, and 专注 still works', () => {
    const broken = () => {
      throw new Error('no storage')
    }
    placed({ standing: 'call', store: broken as () => Storage })
    const before = [flow().hidden, stage()]
    fireEvent.click(screen.getByRole('button', { name: '专注' }))
    expect([before, stage()?.getAttribute('data-omne-part')]).toEqual([
      [false, null],
      'session.call-stage',
    ])
  })
})

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

async function openPage(entries = 1) {
  const fake = createFakeClient()
  const mounted = await mountModule(fake.client, TENANT)
  const called = fakeFace()
  providerOf(mounted.root, TAKEN.callFace).attach(called.face)
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  const said = Array.from({ length: entries }, (_, n) =>
    assistantEntry(String(n + 1), String(n + 1), `第 ${String(n + 1)} 段`),
  )
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page(said, String(entries)),
  })
  await settle()
  return { ...called, shell: mounted.shell, fake }
}

function attachCard(shell: TestShell, pressed: (session: string) => void): void {
  shell.contribute('attached', {
    id: 'cards',
    order: 0,
    anchor: SESSION_DOCK,
    render: ({ subject }) => (
      <button type="button" onClick={() => pressed(subject)}>
        允许这一次
      </button>
    ),
  })
}

describe('on the page of a session', () => {
  it.each([1, 60])(
    'with %i entries: 通话 stands in the composer row, the bar between the timeline and the composer, neither in the timeline',
    async entries => {
      const { set } = await openPage(entries)
      const composer = screen.getByRole('textbox', { name: '输入消息' }).closest('form')!
      const entry = screen.getByRole('button', { name: '通话' })
      const idle = [
        entry.closest('.omne-composer-actions') !== null,
        entry.closest('.omne-conversation'),
      ]
      act(() => set('call'))
      const bar = screen.getByRole('region', { name: '通话' })
      expect([
        idle,
        bar.closest('.omne-conversation'),
        bar.nextElementSibling === composer,
        bar.previousElementSibling?.classList.contains('omne-conversation'),
      ]).toEqual([[true, null], null, true, true])
    },
  )

  it('the dock at the end of the timeline holds nothing of the call', async () => {
    const { set } = await openPage()
    act(() => set('call'))
    const dock = document.querySelector('.omne-session-dock')
    expect(dock === null ? '' : dock.textContent).not.toMatch(/通话|挂断|静音|专注/u)
  })

  it('a card pressed on the stage is the same card of the dock pressed in the timeline: one entry, one call', async () => {
    const pressed = vi.fn()
    const fake = createFakeClient()
    const mounted = await mountModule(fake.client, TENANT)
    attachCard(mounted.shell, pressed)
    const called = fakeFace()
    providerOf(mounted.root, TAKEN.callFace).attach(called.face)
    ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: '甲' }))
    await settle()
    ;(await fake.next('read-history')).answer({
      outcome: 'succeeded',
      body: page([assistantEntry('1', '1', '在的')], '1'),
    })
    await settle()
    act(() => called.set('call'))
    fireEvent.click(screen.getByRole('button', { name: '允许这一次' }))
    fireEvent.click(screen.getByRole('button', { name: '专注' }))
    fireEvent.click(within(stage()!).getByRole('button', { name: '允许这一次' }))
    expect(pressed.mock.calls).toEqual([['ses_a'], ['ses_a']])
  })
})
