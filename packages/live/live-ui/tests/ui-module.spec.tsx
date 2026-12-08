// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { liveProtocol } from '@omne-harness/live-protocol'
import { definePoint, partsOn } from '@omne-harness/shell-contract'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createLiveUiModule } from '../src/cordis.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { GRACE, SESSION, TENANT_TEXT, fakeCall, flush } from './fixtures/fake-call.ts'
import { startShell as startBare } from './fixtures/reference-shell.ts'

const DOCK = 'session.dock'
const dock = definePoint<{ readonly session: string }>({
  title: 'test',
  name: DOCK,
  subject: { encode: value => value.session, decode: text => ({ session: text }) },
})

beforeAll(stubAnimation)
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** The module on a shell with the dock and the session module's stop action standing in, and a fake browser and client. */
async function mounted(options: { mic?: 'ok' | 'denied' } = {}) {
  const call = fakeCall(options)
  const { root, shell } = await startBare()
  dock.declare(shell)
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
  await root.plugin(
    createLiveUiModule({ sessionDock: dock, browser: call.browser, clock: call.clock }),
  )
  const view = render(<>{shell.attached(DOCK, SESSION)}</>)
  const settle = async () => {
    await act(async () => {
      await flush()
    })
  }
  return { call, root, shell, round, view, settle, served }
}

async function press(at: Awaited<ReturnType<typeof mounted>>) {
  fireEvent.click(screen.getByRole('button', { name: '通话' }))
  await at.settle()
  at.call.peers.at(-1)?.gathered()
  await at.settle()
}

async function answer(at: Awaited<ReturnType<typeof mounted>>, value: unknown) {
  await act(async () => {
    at.call.last('offer')!.answer(value as never)
    await flush()
  })
}

const READY = { outcome: 'succeeded', body: { leg: 'L1', state: 'ready' } }

async function talking(at: Awaited<ReturnType<typeof mounted>>) {
  await press(at)
  await answer(at, READY)
  await act(async () => {
    at.call.watches[0]!.frame({ kind: 'answer', answer: 'v=0 answer' })
    await flush()
  })
}

describe('the module', () => {
  it('puts one item in the dock and declares its five parts', async () => {
    const { shell } = await mounted()
    expect(shell.items('attached').map(item => [item.id, item.anchor])).toEqual([
      ['live-call', DOCK],
    ])
    const read = partsOn(shell.registry())
    expect(read.kind === 'read' && read.parts.map(part => [part.name, part.within])).toEqual([
      ['live.call', 'session.transcript'],
      ['live.call.busy', 'live.call'],
      ['live.call.mic', 'live.call'],
      ['live.call.press', 'live.call'],
      ['live.call.time', 'live.call'],
    ])
  })
})

describe('idle', () => {
  it('is one button, and no words', async () => {
    const { view } = await mounted()
    expect(screen.getByRole('button', { name: '通话' })).toBeTruthy()
    expect(view.container.textContent).toEqual('')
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
          reason: { kind: 'not-opened', cause: { by: 'session', reason: 'not-allowed' } },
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
          reason: { kind: 'not-opened', cause: { by: 'session', reason: 'unfit' } },
        },
      },
      '这个会话现在接不了通话：没有可用的通话型号，或这个会话的 agent 缺通话要的东西。',
    ],
    [
      { outcome: 'conflict', body: { reason: 'already-in-call' } },
      '这个会话已有一通在别的设备上。',
    ],
  ])('%o', async (reply, words) => {
    const at = await mounted()
    await press(at)
    await answer(at, reply)
    expect(screen.getByText(words)).toBeTruthy()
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
    expect(screen.getByText('这一轮结束后接通')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '停下这一轮并通话' }))
    expect(at.round.stopped).toEqual(1)
    expect(at.call.calls.map(call => call.operation)).toEqual(['offer'])
  })

  it('says nothing of a round when none runs', async () => {
    const at = await mounted()
    await press(at)
    await answer(at, READY)
    expect(screen.queryByText('这一轮结束后接通')).toBeNull()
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
    fireEvent.click(screen.getByRole('switch', { name: '静音' }))
    expect(at.call.tracks[0]!.enabled).toEqual(false)
    expect(screen.getByRole('img', { name: '麦克风开着' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '挂断' }))
    await at.settle()
    expect(at.call.last('leave')!.body).toMatchObject({ leg: 'L1' })
    expect(screen.queryByRole('img', { name: '麦克风开着' })).toBeNull()
    expect(at.round.stopped).toEqual(0)
  })
})

describe('ends that are not normal say why, back at idle', () => {
  it.each([
    [
      'not connected',
      { kind: 'not-opened', cause: { by: 'upstream', cause: 'refused' } },
      '没接通：模型供应商拒绝了这通通话。',
    ],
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
    expect(at.view.container.textContent).toEqual('')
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
    expect(at.call.log.slice(-1)).toEqual(['close'])
  })
})
