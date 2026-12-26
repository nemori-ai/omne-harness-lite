// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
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

const callPlacesCss = readFileSync(join(import.meta.dirname, '../src/view/call-places.css'), 'utf8')
/** The rule that hides the stage's rail: no card in it that is not empty. */
const RAIL_HIDDEN_RULE =
  /\.omne-call-stage-rail:not\(:has\(\.omne-call-stage-cards > :not\(:empty\)\)\) \{\s*display: none;/u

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
    Entry: () =>
      standing === 'call' || standing === 'pending' ? null : <button type="button">通话</button>,
    Status: ({ at }: CallCellProps) =>
      standing === 'notice' ? (
        <p>没接通：连不上模型供应商。</p>
      ) : (
        <span data-cell="status" data-at={at}>
          {standing === 'pending' ? '这一轮结束后接通' : '在听'}
        </span>
      ),
    Waits: () => (standing === 'pending' ? <button type="button">取消</button> : null),
    Sources: ({ at }: CallCellProps) =>
      standing === 'call' ? (
        <span data-cell="sources" data-at={at}>
          共享屏幕
        </span>
      ) : null,
    Mute: () => (standing === 'call' ? <button type="button">静音</button> : null),
    HangUp: () =>
      standing === 'call' ? (
        <button type="button" onClick={() => set('none')}>
          挂断
        </button>
      ) : null,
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

const USER_ASKS: CallSaid = {
  kind: 'said',
  key: '13',
  who: 'user',
  text: '刚才说的代号是什么？',
  atMs: 8000,
}
const AGENT_ANSWERS: CallSaid = {
  kind: 'said',
  key: '15',
  who: 'agent',
  text: '代号是海獭。',
  atMs: 11_000,
}
const SAID: readonly CallSaid[] = [USER_ASKS, AGENT_ANSWERS]

/** The names the buttons in a place are reached by, in order. */
const buttonNames = (place: Element | null | undefined) =>
  [...(place?.querySelectorAll('button') ?? [])].map(
    button => button.getAttribute('aria-label') ?? button.textContent,
  )

/** The places on their own, inside the page's column with a timeline and a composer standing in. */
function placed(
  options: {
    standing?: CallStanding
    store?: () => Storage
    said?: readonly CallSaid[]
    handed?: number
    decisions?: React.ReactNode
  } = {},
) {
  const { face, set } = fakeFace()
  if (options.standing !== undefined) set(options.standing)
  render(
    <div className="omne-session-main">
      <NativeCall
        face={face}
        place={{ tenant: TENANT, session: 'ses_a' }}
        said={options.said ?? SAID}
        handed={options.handed ?? 0}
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
  return { set }
}

const stage = () => screen.queryByRole('region', { name: '通话舞台' })
const flow = () => document.querySelector<HTMLElement>('.omne-call-flow')!
const STAGED = () => memoryStore({ [CALL_FOCUS_KEY]: 'stage' }).store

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

  it('in a call: state, sources, then 专注, mute, hang up on the right; nothing of the background or of cards, which stand above it', () => {
    placed({ standing: 'call', handed: 3, decisions: <button type="button">允许这一次</button> })
    const bar = screen.getByRole('region', { name: '通话' })
    expect([
      [...bar.children].map(node => node.getAttribute('data-cell') ?? node.className),
      bar.textContent,
      buttonNames(bar),
      bar.querySelector('[data-call-focus] svg')?.getAttribute('data-icon'),
      bar.getAttribute('data-omne-part'),
    ]).toEqual([
      ['status', 'sources', 'omne-call-bar-actions'],
      '在听共享屏幕静音挂断',
      ['专注', '静音', '挂断'],
      'expand',
      'session.call-bar',
    ])
  })

  it('pending: the bar stands with what the call waits on, without 专注, and a stage chosen before does not open', () => {
    const { set } = placed({ standing: 'pending', store: STAGED() })
    const bar = screen.getByRole('region', { name: '通话' })
    const pending = [
      buttonNames(bar.querySelector('.omne-call-bar-actions')),
      stage(),
      flow().hidden,
    ]
    act(() => set('call'))
    expect([pending, stage()?.getAttribute('data-omne-part')]).toEqual([
      [['取消'], null, false],
      'session.call-stage',
    ])
  })
})

describe('专注: the page becomes the call stage', () => {
  it('turns the column into the stage and back; the keyboard lands on 回到对话, then in the composer', () => {
    const { store, held } = memoryStore()
    placed({ standing: 'call', store })
    fireEvent.click(screen.getByRole('button', { name: '专注' }))
    const staged = [
      flow().hidden,
      stage()?.getAttribute('data-omne-part'),
      document.activeElement?.getAttribute('aria-label'),
      held[CALL_FOCUS_KEY],
    ]
    fireEvent.click(screen.getByRole('button', { name: '回到对话' }))
    expect([
      staged,
      [
        flow().hidden,
        document.querySelector('[data-omne-part="session.call-stage"]'),
        document.activeElement?.getAttribute('aria-label'),
        held[CALL_FOCUS_KEY],
      ],
    ]).toEqual([
      [true, 'session.call-stage', '回到对话', 'stage'],
      [false, null, '输入消息', 'conversation'],
    ])
  })

  it.each([
    [
      'the agent last: its words large and bare; the line before under 你',
      SAID,
      [
        ['omne-call-stage-now', null, '代号是海獭。'],
        ['omne-call-stage-before', '你', '刚才说的代号是什么？'],
      ],
    ],
    [
      'the person last: their words large under a small 你; the line before under Agent',
      [AGENT_ANSWERS, USER_ASKS],
      [
        ['omne-call-stage-now', '你', '刚才说的代号是什么？'],
        ['omne-call-stage-before', 'Agent', '代号是海獭。'],
      ],
    ],
    ['one line: no line before', [AGENT_ANSWERS], [['omne-call-stage-now', null, '代号是海獭。']]],
    ['nothing said yet: no words', [], []],
  ] as const)('%s', (_name, said, shown) => {
    placed({ standing: 'call', said, store: STAGED() })
    const words = document.querySelector('.omne-call-stage-words')!
    expect(
      [...words.children].map(node => {
        const who = node.querySelector('.omne-call-stage-who')
        return [
          node.className,
          who?.textContent ?? null,
          node.textContent?.slice(who?.textContent?.length ?? 0),
        ]
      }),
    ).toEqual(shown)
  })

  it('says how many things the call handed beside its state, has the rail of cards waiting, and the dock: mute, 回到对话, hang up', () => {
    placed({
      standing: 'call',
      handed: 2,
      store: STAGED(),
      decisions: <button type="button">允许这一次</button>,
    })
    const rail = screen.getByRole('complementary', { name: '等你决定' })
    const centre = document.querySelector('.omne-call-stage-centre')!
    const facts = centre.querySelector('.omne-call-stage-facts')!
    const dock = document.querySelector('.omne-call-stage-dock')!
    expect([
      [...centre.children].map(node => node.getAttribute('data-cell') ?? node.className),
      [...centre.querySelector('.omne-call-stage-scene')!.children].map(node => node.className),
      [...facts.children].map(node => [
        node.getAttribute('data-cell') ?? node.className,
        node.textContent,
      ]),
      facts.querySelector('.omne-call-stage-handed svg')?.getAttribute('data-icon'),
      [...rail.children].map(node => node.className),
      rail.textContent,
      buttonNames(rail.querySelector('.omne-call-stage-cards')),
      buttonNames(dock),
      dock.querySelector('[data-call-back] svg')?.getAttribute('data-icon'),
      screen.queryByRole('button', { name: '打字' }),
      [...centre.querySelectorAll('[data-at]')].map(node => node.getAttribute('data-at')),
    ]).toEqual([
      ['omne-call-stage-scene', 'sources', 'omne-call-stage-dock'],
      ['omne-figure-seat omne-call-stage-seat', 'omne-call-stage-facts', 'omne-call-stage-words'],
      [
        ['status', '在听'],
        ['omne-call-stage-handed', '交出了 2 件事'],
      ],
      'process',
      ['omne-call-stage-cards'],
      '允许这一次',
      ['允许这一次'],
      ['静音', '回到对话', '挂断'],
      'conversation',
      null,
      ['stage', 'stage'],
    ])
  })

  it('with nothing handed over the stage says nothing of it; with nothing waiting the rail holds nothing, which is what hides it', () => {
    placed({ standing: 'call', store: STAGED() })
    const rail = screen.getByRole('complementary', { name: '等你决定' })
    const cards = rail.querySelector('.omne-call-stage-cards')!
    const handed = document.querySelector('.omne-call-stage-handed')!
    expect([
      [handed.childNodes.length, handed.getAttribute('role')],
      /\.omne-call-stage-handed:empty \{\s*display: none;/u.test(callPlacesCss),
      cards.childNodes.length,
      RAIL_HIDDEN_RULE.test(callPlacesCss),
    ]).toEqual([[0, 'status'], true, 0, true])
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
    'with %i entries: 通话 stands in the composer row; the bar and the composer are one deck after the timeline; neither in the timeline',
    async entries => {
      const { set } = await openPage(entries)
      const composer = screen.getByRole('combobox', { name: '输入消息' }).closest('form')!
      const entry = screen.getByRole('button', { name: '通话' })
      const idle = [
        entry.closest('.omne-composer-actions') !== null,
        entry.closest('.omne-conversation'),
      ]
      act(() => set('call'))
      const bar = screen.getByRole('region', { name: '通话' })
      const deck = bar.parentElement!
      const timeline = document.querySelector('.omne-conversation')!
      expect([
        idle,
        bar.closest('.omne-conversation'),
        deck.className,
        [...deck.children].map(node => node === bar || node === composer),
        Boolean(timeline.compareDocumentPosition(deck) & Node.DOCUMENT_POSITION_FOLLOWING),
      ]).toEqual([[true, null], null, 'omne-call-deck', [true, true], true])
    },
  )

  it('专注 and back on the real page: the keyboard lands on 回到对话, then in the real composer', async () => {
    const { set } = await openPage()
    act(() => set('call'))
    fireEvent.click(screen.getByRole('button', { name: '专注' }))
    const staged = document.activeElement?.getAttribute('aria-label')
    fireEvent.click(screen.getByRole('button', { name: '回到对话' }))
    expect([
      staged,
      document.activeElement === screen.getByRole('combobox', { name: '输入消息' }),
    ]).toEqual(['回到对话', true])
  })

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
