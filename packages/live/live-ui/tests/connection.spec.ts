import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { GRACE, SESSION, fakeCall, flush } from './fixtures/fake-call.ts'

const READY = (leg: string) => ({ outcome: 'succeeded', body: { leg, state: 'ready' } })

/** Presses call, lets the offer be made and given, and answers it with a ready leg that is then watched. */
async function awaitingCall(call = fakeCall()) {
  call.device.press()
  await flush()
  call.peers[0]!.gathered()
  await flush()
  call.last('offer')!.answer(READY('L1'))
  await flush()
  return call
}

async function inCall(call = fakeCall()) {
  await awaitingCall(call)
  call.watches[0]!.frame({ kind: 'changed', view: { leg: 'L1', state: 'ready' } })
  call.watches[0]!.frame({ kind: 'answer', answer: 'v=0 answer' })
  await flush()
  return call
}

describe('from pressing call to giving the offer', () => {
  it('gives what was gathered when the candidates are not all in by the bound', async () => {
    const call = fakeCall()
    call.device.press()
    await flush()
    await call.clock.advance(5_000)
    expect(call.log.at(-1)).toEqual('call offer')
  })

  it('asks the microphone, builds the connection with its track, makes the offer, waits for the candidates, then gives it', async () => {
    const call = fakeCall()
    call.device.press()
    await flush()
    expect(call.log).toEqual([
      'microphone',
      'peer',
      'add-track',
      'data-channel oai-events',
      'create-offer',
      'set-local',
    ])
    call.peers[0]!.gathered()
    await flush()
    expect(call.log.slice(6)).toEqual(['call offer'])
    expect(call.last('offer')!.body).toMatchObject({
      session: SESSION,
      request: 'press-1',
      offer: 'v=0 offer with candidates',
    })
    expect(call.device.read().state).toEqual({ phase: 'awaiting', request: 'press-1', leg: null })
  })

  it.each([
    ['denied', 'mic-denied'],
    ['none', 'no-microphone'],
  ] as const)('a microphone %s: back to idle with %s, no offer given', async (mic, kind) => {
    const call = fakeCall({ mic })
    call.device.press()
    await flush()
    expect(call.device.read()).toEqual({
      state: { phase: 'idle' },
      notice: { kind },
      muted: false,
      legTaken: false,
    })
    expect(call.log).toEqual(['microphone'])
  })

  it('an offer not made in time: back to idle saying so, the track stopped, no offer given', async () => {
    const call = fakeCall({ offerHangs: true })
    call.device.press()
    await flush()
    await call.clock.advance(9_999)
    expect(call.device.read().state.phase).toEqual('preparing')
    await call.clock.advance(1)
    expect(call.device.read().notice).toEqual({ kind: 'offer-timeout' })
    expect(call.liveTracks()).toEqual([])
    expect(call.log.filter(each => each.startsWith('call'))).toEqual([])
  })
})

describe('the answer and the end', () => {
  it('applies the answer once; the same answer again is not applied again', async () => {
    const call = await inCall()
    expect(call.device.read().state).toMatchObject({
      phase: 'in-call',
      leg: 'L1',
      answer: 'v=0 answer',
    })
    call.watches[0]!.frame({ kind: 'answer', answer: 'v=0 answer' })
    await flush()
    expect(call.log.filter(each => each.startsWith('set-remote'))).toEqual([
      'set-remote v=0 answer',
    ])
  })

  it('seeing the leg end stops the track and closes the connection', async () => {
    const call = await inCall()
    const reason = { kind: 'call-closed', outcome: 'completed' }
    call.watches[0]!.frame({ kind: 'changed', view: { leg: 'L1', state: 'ended', reason } })
    await flush()
    expect(call.device.read()).toEqual({
      state: { phase: 'idle' },
      notice: null,
      muted: false,
      legTaken: false,
    })
    expect(call.liveTracks()).toEqual([])
    expect(call.log).toContain('close')
    expect(call.last('leave')).toBeUndefined()
  })

  it('hanging up tells Live the device leaves, and closes', async () => {
    const call = await inCall()
    call.device.hangUp()
    await flush()
    expect(call.last('leave')!.body).toMatchObject({ session: SESSION, leg: 'L1' })
    expect(call.liveTracks()).toEqual([])
    expect(call.log).toContain('close')
  })

  it('a leg the server no longer has ends the call as lost', async () => {
    const call = await inCall()
    call.watches[0]!.end({ kind: 'refused', outcome: 'invalid' })
    await flush()
    expect(call.device.read().notice).toEqual({ kind: 'ended', reason: { kind: 'runtime-lost' } })
    expect(call.liveTracks()).toEqual([])
  })

  it('muting silences the track on this device only', async () => {
    const call = await inCall()
    call.device.mute(true)
    expect([call.tracks[0]!.enabled, call.device.read().muted]).toEqual([false, true])
    expect(call.calls.map(each => each.operation)).toEqual(['offer'])
  })
})

describe('the grace', () => {
  it('a watch that breaks and does not come back: past the grace the device closes, stops the microphone and says the call broke', async () => {
    const call = await inCall()
    call.watches[0]!.end({ kind: 'uncertain' })
    await flush()
    await call.clock.advance(GRACE - 1)
    expect(call.device.read().state.phase).toEqual('in-call')
    expect(call.liveTracks()).toHaveLength(1)
    await call.clock.advance(1)
    expect(call.device.read()).toEqual({
      state: { phase: 'idle' },
      notice: { kind: 'unreachable' },
      muted: false,
      legTaken: false,
    })
    expect(call.liveTracks()).toEqual([])
    expect(call.log).toContain('close')
  })

  it('a watch that comes back within the grace: the call goes on', async () => {
    const call = await inCall()
    call.watches[0]!.end({ kind: 'uncertain' })
    await flush()
    await call.clock.advance(1_000)
    expect(call.watches).toHaveLength(2)
    call.watches[1]!.frame({ kind: 'changed', view: { leg: 'L1', state: 'connected' } })
    await flush()
    await call.clock.advance(GRACE * 2)
    expect(call.device.read().state.phase).toEqual('in-call')
    expect(call.liveTracks()).toHaveLength(1)
  })

  it('an offer whose answer nobody knows is asked after; past the grace without an answer the device gives up', async () => {
    const call = fakeCall()
    call.device.press()
    await flush()
    call.peers[0]!.gathered()
    await flush()
    call.last('offer')!.answer({ outcome: 'uncertain' })
    await flush()
    await call.clock.advance(1_000)
    expect(call.last('recognize')!.body).toMatchObject({ request: 'press-1' })
    await call.clock.advance(GRACE)
    expect(call.device.read().notice).toEqual({ kind: 'unreachable' })
    expect(call.liveTracks()).toEqual([])
  })
})

describe('late answers of a press already hung up', () => {
  it('a microphone that comes after hanging up is stopped at once', async () => {
    const call = fakeCall({ mic: 'held' })
    call.device.press()
    await flush()
    call.device.hangUp()
    call.held[0]!.resolve({ getTracks: () => [] })
    await flush()
    expect(call.liveTracks()).toEqual([])
    expect(call.peers).toEqual([])
  })

  it('a leg that comes after hanging up is left at once', async () => {
    const call = fakeCall()
    call.device.press()
    await flush()
    call.peers[0]!.gathered()
    await flush()
    call.device.hangUp()
    call.last('offer')!.answer(READY('L9'))
    await flush()
    expect(call.last('leave')!.body).toMatchObject({ leg: 'L9' })
    expect(call.watches).toEqual([])
  })
})

/** One thing that can happen to a device, from the person, the server, the connection or the clock. */
type Step =
  | Readonly<{
      t: 'press' | 'hang-up' | 'gathered' | 'media-fail' | 'answer' | 'drop' | 'refuse-watch'
    }>
  | Readonly<{ t: 'reply'; with: 'ready' | 'ended' | 'conflict' | 'uncertain' | 'denied' }>
  | Readonly<{ t: 'end-leg'; outcome: 'completed' | 'failed' }>
  | Readonly<{ t: 'wait'; ms: number }>
  | Readonly<{ t: 'mic'; to: 'ok' | 'denied' }>

const STEPS: fc.Arbitrary<Step> = fc.oneof(
  fc.constantFrom<Step>(
    { t: 'press' },
    { t: 'hang-up' },
    { t: 'gathered' },
    { t: 'media-fail' },
    { t: 'answer' },
    { t: 'drop' },
    { t: 'refuse-watch' },
  ),
  fc
    .constantFrom('ready', 'ended', 'conflict', 'uncertain', 'denied')
    .map(answer => ({ t: 'reply', with: answer }) as const),
  fc.constantFrom('completed', 'failed').map(outcome => ({ t: 'end-leg', outcome }) as const),
  fc.integer({ min: 0, max: 15_000 }).map(ms => ({ t: 'wait', ms }) as const),
  fc.constantFrom('ok', 'denied').map(to => ({ t: 'mic', to }) as const),
)

const ANSWERS = {
  ready: READY('L1'),
  ended: { outcome: 'succeeded', body: { leg: 'L1', state: 'ended', reason: { kind: 'expired' } } },
  conflict: { outcome: 'conflict', body: { reason: 'already-in-call' } },
  uncertain: { outcome: 'uncertain' },
  denied: { outcome: 'denied' },
} as const

async function play(call: ReturnType<typeof fakeCall>, each: Step): Promise<void> {
  const watch = call.watches.at(-1)
  const pending = call.calls.filter(c => c.operation !== 'leave').at(-1)
  switch (each.t) {
    case 'press':
      call.device.press()
      break
    case 'hang-up':
      call.device.hangUp()
      break
    case 'gathered':
      call.peers.at(-1)?.gathered()
      break
    case 'media-fail':
      call.peers.at(-1)?.fail()
      break
    case 'answer':
      watch?.frame({ kind: 'answer', answer: 'v=0 answer' })
      break
    case 'drop':
      watch?.end({ kind: 'uncertain' })
      break
    case 'refuse-watch':
      watch?.end({ kind: 'refused', outcome: 'invalid' })
      break
    case 'reply':
      pending?.answer(ANSWERS[each.with])
      break
    case 'end-leg':
      watch?.frame({
        kind: 'changed',
        view: { leg: 'L1', state: 'ended', reason: { kind: 'call-closed', outcome: each.outcome } },
      })
      break
    case 'wait':
      await call.clock.advance(each.ms)
      break
    case 'mic':
      call.state.mic = each.to
      break
  }
  await flush()
}

describe('LV-4 on the table with the connection under it', () => {
  it('after any run of events, the device is idle exactly when no microphone track is live', async () => {
    let distinct = new Set<string>()
    await fc.assert(
      fc.asyncProperty(fc.array(STEPS, { maxLength: 30 }), async steps => {
        distinct.add(JSON.stringify(steps))
        const call = fakeCall()
        for (const each of steps) {
          await play(call, each)
          const idle = call.device.read().state.phase === 'idle'
          const settledPreparing =
            call.device.read().state.phase === 'preparing' && call.tracks.length === 0
          if (settledPreparing) continue
          expect([each, idle]).toEqual([each, call.liveTracks().length === 0])
        }
      }),
      { numRuns: 300 },
    )
    process.stdout.write(`LV-4 property: ${String(distinct.size)} distinct runs\n`)
    distinct = new Set()
  })
})
