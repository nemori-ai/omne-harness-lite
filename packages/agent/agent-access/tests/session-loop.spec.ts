import { describe, expect, it } from 'vitest'
import { createAgentContribution, type LoopStandingFrame } from '@omne-harness/agent-access'
import { laterStanding } from '../src/observe-loop.ts'
import { LOOPS, SESSION, loopWorld, openOf, stands } from './fixtures/loops.ts'
import { TENANT } from './fixtures/world.ts'

type World = ReturnType<typeof loopWorld>
const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const CHANGED = { kind: 'changed' }

function contributionOf(w: World) {
  return createAgentContribution({
    principals: w.principals,
    definitions: w.definitions,
    loops: w.loops,
  })
}
const ask = (w: World) =>
  contributionOf(w).operations['read-session-loop'](
    { principal: {}, messageId: 'm-1', signal: new AbortController().signal } as never,
    openOf(),
  )
function watch(w: World, signal = new AbortController().signal) {
  const context = { principal: {}, messageId: 'm-1', revision: 2, signal } as never
  return contributionOf(w).observations['observe-session-loop'](context, openOf())
}
async function watching(w: World, signal?: AbortSignal) {
  const opened = await watch(w, signal)
  if (opened.outcome !== 'succeeded') throw new Error(`the observation ${opened.outcome}`)
  return opened.frames
}

describe('read-session-loop, in the fixed order of an access handler (C402)', () => {
  it.each(['driven', 'undriven', 'idle'] as const)(
    'asks the loops as the principal the login was let act as, for the tenant and the session, and gives the %s loop they read',
    async kind => {
      const w = loopWorld()
      w.state.read = { kind: 'read', loop: LOOPS[kind] }
      expect(await ask(w)).toEqual({ outcome: 'succeeded', body: LOOPS[kind] })
      expect(w.actedFor).toEqual([TENANT])
      expect(w.asked).toEqual([
        { principal: w.principal, tenant: openOf().tenant, session: SESSION },
      ])
    },
  )

  it.each([
    ['denied', { outcome: 'denied' }],
    ['basis-unavailable', { outcome: 'basis-unavailable' }],
    ['throws', { outcome: 'basis-unavailable' }],
  ] as const)(
    'a login that %s is answered so, and the loops are not asked',
    async (login, answer) => {
      const w = loopWorld()
      w.state.login = login
      expect(await ask(w)).toEqual(answer)
      expect(w.asked).toEqual([])
    },
  )

  it('throws on a tenant that the identity parser did not make, before anything is asked', async () => {
    const w = loopWorld()
    const forged = { ...openOf(), tenant: { organization: 'org_x', account: 'acc_x' } }
    const call = { principal: {}, messageId: 'm-1', signal: new AbortController().signal }
    const read = contributionOf(w).operations['read-session-loop']
    await expect(read(call as never, forged as never)).rejects.toThrow('not a minted TenantId')
    expect([w.actedFor, w.asked]).toEqual([[], []])
  })

  it('without the loops the answer is basis-unavailable', async () => {
    const w = loopWorld()
    w.state.present = false
    expect(await ask(w)).toEqual({ outcome: 'basis-unavailable' })
  })

  it.each([
    [
      'a session of another tenant or none',
      { kind: 'absent' } as const,
      { outcome: 'not-found', body: {} },
    ],
    [
      'a read that cannot be made',
      { kind: 'unavailable' } as const,
      { outcome: 'basis-unavailable' },
    ],
    ['a throw', 'throws' as const, { outcome: 'basis-unavailable' }],
  ])('%s answers %j', async (_case, read, answer) => {
    const w = loopWorld()
    w.state.read = read
    expect(await ask(w)).toEqual(answer)
  })
})

describe('observe-session-loop: opening (C402)', () => {
  it.each([
    ['denied', 'denied'],
    ['basis-unavailable', 'basis-unavailable'],
    ['throws', 'basis-unavailable'],
  ] as const)('a login that %s is answered %s, and nothing is watched', async (login, outcome) => {
    const w = loopWorld()
    w.state.login = login
    expect(await watch(w)).toEqual({ outcome })
    expect(w.asked).toEqual([])
  })

  it.each([
    ['absent', 'denied'],
    ['unavailable', 'basis-unavailable'],
    ['throws', 'basis-unavailable'],
  ] as const)('a watch that answers %s opens nothing: %s', async (watched, outcome) => {
    const w = loopWorld()
    w.state.watch = watched
    expect(await watch(w)).toEqual({ outcome })
  })

  it('without the loops it is basis-unavailable; with them it watches as the principal, for the tenant and the session', async () => {
    const w = loopWorld()
    w.state.present = false
    expect(await watch(w)).toEqual({ outcome: 'basis-unavailable' })
    w.state.present = true
    await watching(w)
    expect(w.asked).toEqual([{ principal: w.principal, tenant: openOf().tenant, session: SESSION }])
  })

  it('a watch that came after the subscriber left is stopped at once', async () => {
    const w = loopWorld()
    const gone = new AbortController()
    gone.abort()
    const frames = await watching(w, gone.signal)
    expect(w.stopped()).toBe(1)
    expect(await frames.next()).toEqual({ done: true, value: 'unavailable' })
  })
})

describe('observe-session-loop: frames (C401, AG-56)', () => {
  it('says the basis changed on opening and at each change, and shows each standing after it', async () => {
    const w = loopWorld()
    const frames = await watching(w)
    expect((await frames.next()).value).toEqual(CHANGED)
    w.listener().stands(stands('exec-1', 1))
    expect((await frames.next()).value).toEqual(stands('exec-1', 1))
    const later = frames.next()
    w.listener().stands(stands('exec-1', 2, 'take'))
    expect((await later).value).toEqual(stands('exec-1', 2, 'take'))
    w.listener().stands(stands('exec-1', 3))
    w.listener().changed()
    expect((await frames.next()).value).toEqual(CHANGED)
    expect((await frames.next()).value).toEqual(stands('exec-1', 3))
  })

  it('wakes a subscriber that waits when the basis changes and nothing else comes', async () => {
    const w = loopWorld()
    const frames = await watching(w)
    await frames.next()
    const next = frames.next()
    await settle()
    w.listener().changed()
    expect((await next).value).toEqual(CHANGED)
  })

  it('shows only the last of the standings that came between two frames', async () => {
    const w = loopWorld()
    const frames = await watching(w)
    await frames.next()
    for (const revision of [1, 2, 3]) w.listener().stands(stands('exec-1', revision))
    expect((await frames.next()).value).toEqual(stands('exec-1', 3))
  })

  it('shows no standing of an execution at a revision that is not later than the one shown; another execution counts from its own', async () => {
    const w = loopWorld()
    const frames = await watching(w)
    await frames.next()
    w.listener().stands(stands('exec-1', 10))
    expect((await frames.next()).value).toEqual(stands('exec-1', 10))
    const next = frames.next()
    w.listener().stands(stands('exec-1', 10, 'take'))
    await settle()
    w.listener().stands(stands('exec-1', 9, 'take'))
    await settle()
    w.listener().stands(stands('exec-2', 2))
    expect((await next).value).toEqual(stands('exec-2', 2))
  })

  it('compares revisions as numbers, not as text', async () => {
    const w = loopWorld()
    const frames = await watching(w)
    await frames.next()
    w.listener().stands(stands('exec-1', 9))
    await frames.next()
    w.listener().stands(stands('exec-1', 10))
    expect((await frames.next()).value).toEqual(stands('exec-1', 10))
  })

  // Every run of pushes up to five long, over two executions and four revisions, through the gate of the handler.
  function* runs(length: number): Generator<LoopStandingFrame[]> {
    if (length === 0) return yield []
    for (const shorter of runs(length - 1)) {
      yield shorter
      if (shorter.length === length - 1)
        for (const execution of [1, 2])
          for (const revision of [0, 1, 2, 3])
            yield [...shorter, stands(`exec-${execution}`, revision)]
    }
  }
  const rising = (frames: readonly LoopStandingFrame[]) =>
    frames.every((frame, at) => {
      const before = frames[at - 1]
      if (before === undefined || before.execution !== frame.execution) return true
      return BigInt(frame.revision) > BigInt(before.revision)
    })
  function passed(pushed: readonly LoopStandingFrame[], gate: typeof laterStanding) {
    const seen: LoopStandingFrame[] = []
    for (const frame of pushed) if (gate(seen.at(-1) ?? null, frame)) seen.push(frame)
    return seen
  }

  it('within one execution the revisions of the frames shown only rise, whatever is pushed; a frame that is later is never held back (AG-56)', () => {
    let checked = 0
    for (const pushed of runs(5)) {
      const seen = passed(pushed, laterStanding)
      expect(rising(seen)).toBe(true)
      const last = pushed.at(-1)
      const before = passed(pushed.slice(0, -1), laterStanding)
      if (last !== undefined && rising([...before, last])) expect(seen.at(-1)).toBe(last)
      checked += 1
    }
    expect(checked).toBeGreaterThan(30_000)
  })

  it('negative control: frames passed on as pushed do not only rise', () => {
    const back = [stands('exec-1', 5), stands('exec-1', 4)]
    expect(rising(passed(back, () => true))).toBe(false)
    expect(passed(back, laterStanding)).toEqual([back[0]])
  })
})

describe('observe-session-loop: how it ends', () => {
  it('ends unavailable when the watch closes, and stops watching once', async () => {
    const w = loopWorld()
    const frames = await watching(w)
    await frames.next()
    const next = frames.next()
    w.listener().closed()
    expect(await next).toEqual({ done: true, value: 'unavailable' })
    expect(w.stopped()).toBe(1)
  })

  it('ends unavailable when the subscriber leaves, and stops watching once', async () => {
    const w = loopWorld()
    const leaving = new AbortController()
    const frames = await watching(w, leaving.signal)
    await frames.next()
    const next = frames.next()
    leaving.abort()
    expect(await next).toEqual({ done: true, value: 'unavailable' })
    expect(w.stopped()).toBe(1)
  })

  it.each([
    ['denied', 'denied'],
    ['basis-unavailable', 'unavailable'],
    ['throws', 'unavailable'],
  ] as const)(
    'asks the login again before every frame: one that %s by then ends the observation %s',
    async (login, end) => {
      const w = loopWorld()
      const frames = await watching(w)
      await frames.next()
      w.state.login = login
      w.listener().stands(stands('exec-1', 1))
      expect(await frames.next()).toEqual({ done: true, value: end })
      expect(w.stopped()).toBe(1)
      expect(w.actedFor).toHaveLength(3)
    },
  )
})
