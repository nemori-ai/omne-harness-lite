// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { liveProtocol } from '@omne-harness/live-protocol'
import { partsOn } from '@omne-harness/shell-contract'
import { providedOn, serveProtocol } from '@omne-harness/shell-contract/testing'
import { useSyncExternalStore } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  createLiveUiModule,
  liveCallFaceKey,
  SPEECH_EVERY_MS,
  type LiveCallFace,
} from '../src/cordis.ts'
import type { CallPort } from '../src/model/call-port.ts'
import type { Source } from '../src/model/sources.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { GRACE, SESSION, TENANT_TEXT, fakeCall, flush } from './fixtures/fake-call.ts'
import { startShell as startBare } from './fixtures/reference-shell.ts'

beforeAll(stubAnimation)
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const PLACE = { tenant: TENANT_TEXT, session: SESSION }

/** The page's three places as the session page lays them out, filled by the face; the bar only while it stands. */
function Places({ face }: { readonly face: LiveCallFace }) {
  const standing = useSyncExternalStore(
    listener => face.subscribe(PLACE, listener),
    () => face.standing(PLACE),
  )
  return (
    <>
      <div data-testid="entry">
        <face.Entry {...PLACE} />
      </div>
      {standing === 'none' ? null : (
        <div data-testid="bar" data-standing={standing}>
          <face.Status {...PLACE} at="bar" />
          <face.Sources {...PLACE} at="bar" />
          <face.Waits {...PLACE} at="bar" />
          <face.Mute {...PLACE} at="bar" />
          <face.HangUp {...PLACE} at="bar" />
        </div>
      )}
    </>
  )
}

/** The module on a shell with the session module's stop action standing in, and a fake browser and client. */
async function mounted(
  options: { mic?: 'ok' | 'denied'; metered?: boolean; sources?: readonly Source[] } = {},
) {
  const call = fakeCall(options)
  const { root, shell } = await startBare()
  shell.tenant = TENANT_TEXT
  const round = { running: false, stopped: 0 }
  shell.contribute('actions', {
    id: 'session.stop',
    title: '停止这一轮',
    group: 'control',
    kind: 'control',
    order: 0,
    available: () => (round.running ? true : '没有在跑的一轮'),
    run: () => void (round.stopped += 1),
  })
  const served = await serveProtocol(root, liveProtocol, call.client)
  await root.plugin(createLiveUiModule({ browser: call.browser, clock: call.clock }))
  const face = providedOn(shell, liveCallFaceKey)
  if (face === undefined) throw new Error('no face')
  const view = render(<Places face={face} />)
  const settle = async () => {
    await act(async () => {
      await flush()
    })
  }
  return { call, root, shell, round, view, settle, served, face }
}

async function press(at: Awaited<ReturnType<typeof mounted>>) {
  fireEvent.click(screen.getByRole('button', { name: '通话' }))
  await at.settle()
  await at.settle()
}

async function answer(at: Awaited<ReturnType<typeof mounted>>, value: unknown) {
  await act(async () => {
    at.call.last('offer')!.answer(value as never)
    await flush()
  })
}

/** The names the buttons in a place are reached by, in order. */
const buttonNames = (place: HTMLElement) =>
  [...place.querySelectorAll('button')].map(
    button => button.getAttribute('aria-label') ?? button.textContent,
  )

const READY = { outcome: 'succeeded', body: { leg: 'L1', state: 'ready' } }

async function talking(at: Awaited<ReturnType<typeof mounted>>) {
  await press(at)
  await answer(at, READY)
  await act(async () => {
    at.call.watches[0]!.frame({ kind: 'answer', answer: 'v=0 answer' })
    await flush()
    at.call.soundsBack()
    await flush()
  })
}

describe('the module', () => {
  it('fills the page through the face it provides, puts nothing in any dock, and declares its six parts', async () => {
    const { shell } = await mounted()
    expect(shell.items('attached')).toEqual([])
    const read = partsOn(shell.registry())
    expect(read.kind === 'read' && read.parts.map(part => [part.name, part.within])).toEqual([
      ['live.call.busy', 'session.call-bar'],
      ['live.call.entry', 'session.composer'],
      ['live.call.mic', 'live.call.status'],
      ['live.call.sources', 'session.call-bar'],
      ['live.call.status', 'session.call-bar'],
      ['live.call.time', 'live.call.status'],
    ])
  })

  it('stands as none at idle, pending from the press until the line is up, call while it is, notice after an end that says why', async () => {
    const at = await mounted()
    const seen = [at.face.standing(PLACE)]
    await press(at)
    seen.push(at.face.standing(PLACE))
    await answer(at, READY)
    seen.push(at.face.standing(PLACE))
    await act(async () => {
      at.call.watches[0]!.frame({ kind: 'answer', answer: 'v=0 answer' })
      await flush()
    })
    seen.push(at.face.standing(PLACE))
    await act(async () => {
      at.call.watches[0]!.frame({
        kind: 'changed',
        view: { leg: 'L1', state: 'ended', reason: { kind: 'runtime-lost' } },
      })
      await flush()
    })
    seen.push(at.face.standing(PLACE))
    expect(seen).toEqual(['none', 'pending', 'pending', 'call', 'notice'])
  })

  it('reads the input sources of the session through the protocol: a server that has none shows nothing and the offer names none; listed, they stand beside 通话 and the offer names the chosen', async () => {
    const older = await mounted()
    await older.settle()
    const chooser = screen.queryByRole('button', { name: '输入来源' })
    await press(older)
    const named = 'sources' in (older.call.last('offer')!.body as object)
    cleanup()
    const at = await mounted({
      sources: [
        { source: 'desktop.screen', label: '共享屏幕', default: true, on: true },
        { source: 'desktop.camera', label: '摄像头', default: false, on: false },
      ],
    })
    await at.settle()
    const trigger = screen.getByRole('button', { name: '共享屏幕' }).textContent
    await press(at)
    expect([
      chooser,
      named,
      trigger,
      (at.call.last('offer')!.body as { sources?: unknown }).sources,
    ]).toEqual([null, false, '共享屏幕', ['desktop.screen']])
  })
})

describe('idle', () => {
  it('is one icon button named 通话 in the entry, no bar, and no words on the page', async () => {
    const { view } = await mounted()
    const entry = screen.getByTestId('entry')
    expect([
      buttonNames(entry),
      entry.querySelector('button svg')?.getAttribute('data-icon'),
      screen.queryByTestId('bar'),
      view.container.textContent,
    ]).toEqual([['通话'], 'call', null, ''])
  })

  it('the call button is a native button in the tab order: the keyboard reaches it and the hang-up after it', async () => {
    const at = await mounted()
    const call = screen.getByRole('button', { name: '通话' })
    call.focus()
    expect([document.activeElement === call, call.tagName, call.tabIndex]).toEqual([
      true,
      'BUTTON',
      0,
    ])
    await press(at)
    const hang = screen.getByRole('button', { name: '挂断' })
    hang.focus()
    expect([document.activeElement === hang, hang.tagName, hang.tabIndex]).toEqual([
      true,
      'BUTTON',
      0,
    ])
  })
})

describe('when the session cannot take a call, it says where it is stuck', () => {
  it.each([
    [
      {
        outcome: 'succeeded',
        body: {
          leg: 'L1',
          state: 'ended',
          reason: { kind: 'not-opened', cause: { by: 'session', reason: 'agent-unsupported' } },
        },
      },
      '这个会话的 agent 不支持通话。',
    ],
    [
      {
        outcome: 'succeeded',
        body: {
          leg: 'L1',
          state: 'ended',
          reason: { kind: 'not-opened', cause: { by: 'session', reason: 'session-unusable' } },
        },
      },
      '这个会话现在不能用，接不了通话。',
    ],
    [
      {
        outcome: 'succeeded',
        body: {
          leg: 'L1',
          state: 'ended',
          reason: { kind: 'not-opened', cause: { by: 'session', reason: 'no-model' } },
        },
      },
      '没有可用的通话型号。',
    ],
    [
      { outcome: 'conflict', body: { reason: 'already-in-call' } },
      '这个会话已有一通在别的设备上。',
    ],
  ])('%o', async (reply, words) => {
    const at = await mounted()
    await press(at)
    await answer(at, reply)
    expect(screen.getByText(`${words}接通前说的话没有送到。`)).toBeTruthy()
    expect(screen.getByRole('button', { name: '通话' })).toBeTruthy()
    expect(at.call.liveTracks()).toEqual([])
  })

  it('a microphone the system does not allow: says why and where to allow it', async () => {
    await mounted({ mic: 'denied' })
    fireEvent.click(screen.getByRole('button', { name: '通话' }))
    await act(flush)
    expect(
      screen.getByText('系统没有允许这个应用用麦克风。到系统设置的隐私一栏里允许它，再按通话。'),
    ).toBeTruthy()
  })
})

describe('while another round runs', () => {
  it('says the call connects when the round ends, and offers to stop the round and call', async () => {
    const at = await mounted()
    at.round.running = true
    await press(at)
    await answer(at, READY)
    const bar = screen.getByTestId('bar')
    expect([
      bar.querySelector('[data-omne-part="live.call.status"]')?.textContent,
      buttonNames(bar.querySelector('[data-omne-part="live.call.busy"]')!),
      buttonNames(bar),
    ]).toEqual(['这一轮结束后接通', ['停下这一轮并通话', '取消'], ['停下这一轮并通话', '取消']])
    fireEvent.click(screen.getByRole('button', { name: '停下这一轮并通话' }))
    expect(at.round.stopped).toEqual(1)
    expect(at.call.calls.map(call => call.operation)).toEqual(['offer'])
  })

  it('取消 beside it gives the call up: the leg is left and the microphone stops', async () => {
    const at = await mounted()
    at.round.running = true
    await press(at)
    await answer(at, READY)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await at.settle()
    const { tenant } = at.call.last('offer')!.body as { tenant: unknown }
    expect([at.call.last('leave')?.body, at.call.liveTracks(), at.face.standing(PLACE)]).toEqual([
      { tenant, session: SESSION, leg: 'L1' },
      [],
      'none',
    ])
  })

  it('offers no stop once the session took the leg: the round that runs then is the call itself', async () => {
    const at = await mounted()
    at.round.running = true
    await press(at)
    await answer(at, READY)
    expect(screen.getByText('这一轮结束后接通')).toBeTruthy()
    await act(async () => {
      at.call.watches[0]!.frame({ kind: 'changed', view: { leg: 'L1', state: 'taken' } })
      await flush()
    })
    expect([
      screen.queryByText('这一轮结束后接通'),
      screen.queryByRole('button', { name: '停下这一轮并通话' }),
      screen.getByRole('button', { name: '挂断' }).tagName,
      screen.getByTestId('bar').textContent,
      buttonNames(screen.getByTestId('bar')),
    ]).toEqual([null, null, 'BUTTON', '请说，正在接通', ['挂断']])
  })

  it('offers no stop to a call the person already speaks into: the round that starts under it is its own', async () => {
    const at = await mounted()
    await press(at)
    at.round.running = true
    await answer(at, READY)
    expect([screen.getByTestId('bar').textContent, buttonNames(screen.getByTestId('bar'))]).toEqual(
      ['请说，正在接通', ['挂断']],
    )
  })

  it('says nothing of a round when none runs', async () => {
    const at = await mounted()
    await press(at)
    await answer(at, READY)
    expect(screen.queryByText('这一轮结束后接通')).toBeNull()
  })

  it('shows the microphone open and that the person can speak before the call is up, and neither while it waits its turn', async () => {
    const at = await mounted()
    await press(at)
    expect(screen.getByTestId('bar').textContent).toContain('请说，正在接通')
    expect(screen.getAllByRole('img', { name: '麦克风开着' }).length).toBeGreaterThan(0)
    cleanup()
    const waits = await mounted()
    waits.round.running = true
    await press(waits)
    await answer(waits, READY)
    expect(screen.queryByText('请说，正在接通')).toBeNull()
    expect(screen.queryByRole('img', { name: '麦克风开着' })).toBeNull()
  })
})

describe('in a call', () => {
  it('shows the microphone on, the length going, muting, and hanging up apart from stop', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const at = await mounted()
    await talking(at)
    expect(screen.getByRole('img', { name: '麦克风开着' })).toBeTruthy()
    expect(screen.getByRole('timer', { name: '通话时长' }).textContent).toEqual('0:00')
    await at.call.clock.advance(65_000)
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.getByRole('timer', { name: '通话时长' }).textContent).toEqual('1:05')
    const mute = () => screen.getByRole('button', { name: '静音' })
    const shown = () => [
      mute().getAttribute('aria-pressed'),
      mute().querySelector('svg')?.getAttribute('data-icon'),
      screen.queryByRole('img', { name: '麦克风开着' }) !== null,
    ]
    const seen = [shown()]
    fireEvent.click(mute())
    seen.push(shown())
    const enabled = [at.call.tracks[0]!.enabled]
    fireEvent.click(mute())
    seen.push(shown())
    enabled.push(at.call.tracks[0]!.enabled)
    expect([seen, enabled]).toEqual([
      [
        ['false', 'microphone', true],
        ['true', 'muted', false],
        ['false', 'microphone', true],
      ],
      [false, true],
    ])
    const hang = screen.getByRole('button', { name: '挂断' })
    expect([
      hang.getAttribute('data-at'),
      hang.querySelector('svg')?.getAttribute('data-icon'),
    ]).toEqual(['bar', 'hang-up'])
    fireEvent.click(screen.getByRole('button', { name: '挂断' }))
    await at.settle()
    expect(at.call.last('leave')!.body).toMatchObject({ leg: 'L1' })
    expect(screen.queryByRole('img', { name: '麦克风开着' })).toBeNull()
    expect(at.round.stopped).toEqual(0)
  })
})

describe('the word for where the call stands', () => {
  it('is 通话中 where no meter reads either side, and the mark is the microphone, not the dots', async () => {
    const at = await mounted()
    await talking(at)
    const mark = screen.getByRole('img', { name: '麦克风开着' })
    expect([
      screen.getByTestId('bar').querySelector('[data-word]')?.textContent,
      mark.querySelector('svg')?.getAttribute('data-icon'),
      mark.querySelector('.omne-live-meter'),
    ]).toEqual(['通话中', 'microphone', null])
  })

  it('follows the levels: 在听 with the microphone metered, 在说 while the other side is loud, 已静音 muted', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const at = await mounted({ metered: true })
    await talking(at)
    const word = () => {
      const bar = screen.getByTestId('bar')
      const meter = bar.querySelector('.omne-live-meter')
      return [
        bar.querySelector('[data-word]')?.textContent,
        meter === null
          ? null
          : [...meter.querySelectorAll('i')].map(dot => dot.style.transform).join(' '),
      ]
    }
    const tick = async (ms: number) => {
      await at.call.clock.advance(ms)
      await act(async () => {
        vi.advanceTimersByTime(ms)
      })
    }
    const seen = [word()]
    at.call.levels.local = 0.0625
    await tick(150)
    seen.push(word())
    at.call.levels.local = 0
    at.call.levels.remote = 0.25
    await tick(150)
    seen.push(word())
    at.call.levels.remote = 0
    await tick(300)
    seen.push(word())
    await tick(300)
    seen.push(word())
    fireEvent.click(screen.getByRole('button', { name: '静音' }))
    seen.push(word())
    expect(seen).toEqual([
      ['通话中', null],
      ['在听', 'scaleY(2.10) scaleY(3.00) scaleY(2.50)'],
      ['在说', 'scaleY(3.20) scaleY(5.00) scaleY(4.00)'],
      ['在说', 'scaleY(1.00) scaleY(1.00) scaleY(1.00)'],
      ['在听', 'scaleY(1.00) scaleY(1.00) scaleY(1.00)'],
      ['已静音', null],
    ])
    expect(at.call.log.filter(line => line.startsWith('meter'))).toEqual([
      'meter local',
      'meter remote',
    ])
  })
})

describe('the port the module lends to plugins', () => {
  it('stands on plugin.ports as call: idle, then the session, when it came up and who speaks, idle again on hanging up; with the protocol gone it still stands and says idle', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const at = await mounted({ metered: true })
    expect(at.shell.lentPortNames()).toEqual(['call'])
    const lent = at.shell.lentPort('call')!
    expect(Object.keys(lent.methods).toSorted()).toEqual(['now', 'read', 'subscribe'])
    const port = lent.make() as CallPort
    port.subscribe(() => {})
    const beat = async () => {
      await at.call.clock.advance(SPEECH_EVERY_MS)
      await act(async () => {
        vi.advanceTimersByTime(SPEECH_EVERY_MS)
      })
    }
    await beat()
    const seen: unknown[] = [port.read()]
    await talking(at)
    const since = at.call.clock.now()
    at.call.levels.local = 0.0625
    await beat()
    seen.push(port.read())
    fireEvent.click(screen.getByRole('button', { name: '挂断' }))
    await at.settle()
    await beat()
    seen.push(port.read())
    expect(seen).toEqual([
      { kind: 'idle' },
      {
        kind: 'in-call',
        session: SESSION,
        since,
        spans: [{ side: 'person', from: since + SPEECH_EVERY_MS, to: null }],
      },
      { kind: 'idle' },
    ])
    expect(port.now()).toBe(at.call.clock.now())
    await act(async () => {
      await at.served.dispose()
      await flush()
    })
    const after = at.shell.lentPort('call')!.make() as CallPort
    await beat()
    expect([at.shell.lentPortNames(), port.read(), after.read()]).toEqual([
      ['call'],
      { kind: 'idle' },
      { kind: 'idle' },
    ])
  })
})

describe('ends that are not normal say why, back at idle', () => {
  it.each([
    ...(
      [
        ['refused', '没接通：模型供应商拒绝了这通通话。'],
        ['content', '没接通：模型供应商不收这通通话带去的内容。'],
        ['credential', '没接通：模型供应商不认现在用的密钥。'],
        ['quota', '没接通：模型供应商那边的额度用完了。'],
        ['throttled', '没接通：打得太频繁，过一会儿再按。'],
        ['model', '没接通：这个通话型号现在用不了。'],
        ['upstream', '没接通：模型供应商那边出了故障。'],
        ['unreachable', '没接通：连不上模型供应商。'],
        ['unknown', '没接通：不知道模型供应商那一头开没开成。'],
      ] as const
    ).map(
      ([cause, words]) =>
        [
          `not connected: ${cause}`,
          {
            kind: 'not-opened',
            cause:
              cause === 'unreachable' || cause === 'unknown' || cause === 'refused'
                ? { by: 'upstream', cause }
                : { by: 'upstream', cause: 'refused', why: cause },
          },
          words,
        ] as const,
    ),
    ['the call failed', { kind: 'call-closed', outcome: 'failed' }, '通话断了：模型那一头出了错。'],
    ['the server lost it', { kind: 'runtime-lost' }, '通话断了：服务端的这一头没了。'],
  ])('%s', async (_name, reason, words) => {
    const at = await mounted()
    await talking(at)
    await act(async () => {
      at.call.watches[0]!.frame({ kind: 'changed', view: { leg: 'L1', state: 'ended', reason } })
      await flush()
    })
    expect(screen.getByText(words)).toBeTruthy()
    expect(screen.queryByRole('img', { name: '麦克风开着' })).toBeNull()
    expect(screen.getByRole('button', { name: '通话' })).toBeTruthy()
  })

  it('the server out of reach past the grace', async () => {
    const at = await mounted()
    await talking(at)
    await act(async () => {
      at.call.watches[0]!.end({ kind: 'uncertain' })
      await flush()
      await at.call.clock.advance(GRACE)
    })
    expect(screen.getByText('通话断了：超过 10 秒连不上服务端。')).toBeTruthy()
    expect(screen.queryByRole('img', { name: '麦克风开着' })).toBeNull()
  })

  it('a normal end says nothing', async () => {
    const at = await mounted()
    await talking(at)
    await act(async () => {
      at.call.watches[0]!.frame({
        kind: 'changed',
        view: { leg: 'L1', state: 'ended', reason: { kind: 'call-closed', outcome: 'completed' } },
      })
      await flush()
    })
    expect([
      at.view.container.textContent,
      buttonNames(at.view.container),
      at.face.standing(PLACE),
    ]).toEqual(['', ['通话'], 'none'])
  })
})

describe('the protocol going away', () => {
  it('unloads the module: the device hangs up and the microphone stops; the server ends the leg on its side', async () => {
    const at = await mounted()
    await talking(at)
    expect(at.call.liveTracks()).toHaveLength(1)
    await act(async () => {
      await at.served.dispose()
      await flush()
    })
    expect(at.call.liveTracks()).toEqual([])
    expect(at.call.log.slice(-2)).toEqual(['close', 'unhear'])
  })
})
