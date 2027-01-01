import type { AgentInstanceId } from '@omne-harness/agent-contract'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentHostStopResult } from '../src/host-plugin.ts'
import { ASK_AGAIN_MS } from '../src/stop-asks.ts'
import {
  IDLE_MS,
  caller,
  occupied,
  ok,
  openWorld,
  slotOf,
  turns,
  type QuiesceScript,
  type World,
  type WorldOptions,
} from './host-support.ts'

const opened: World[] = []
afterEach(async () => {
  for (const world of opened.splice(0)) await world.dispose()
})

async function world(options: WorldOptions = { factory: 'duties' }): Promise<World> {
  const made = await openWorld(options)
  opened.push(made)
  return made
}

const open = () => stopping(new AbortController())
const stopping = ({ signal }: AbortController, left = 60_000) => ({ signal, left: () => left })

async function retiredOf(host: World, instance: AgentInstanceId): Promise<string | undefined> {
  for (let turn = 0; turn < 50; turn += 1) {
    const found = host.retired.find(entry => entry.instance === instance)
    if (found !== undefined) return found.reason
    await turns(1)
  }
  return undefined
}

const always = (script: QuiesceScript) => Array<QuiesceScript>(100).fill(script)

/** Lets time pass on the clock of the host until the stop answers, and says how much of it did. */
async function stoppedIn(host: World, stopped: Promise<AgentHostStopResult>) {
  let answer: AgentHostStopResult | undefined
  void stopped.then(given => (answer = given))
  await turns(2)
  const { clock } = host.controls
  const from = Date.parse(clock.now())
  const passed = () => Date.parse(clock.now()) - from
  while (answer === undefined && passed() < 10_000) {
    const due = clock.pending().map(instant => Date.parse(instant) - from - passed())
    host.advance(due.length === 0 ? 1000 : Math.min(...due))
    await turns(2)
  }
  if (answer === undefined) throw new Error('the stop gave no answer')
  return { answer, waited: passed() }
}

function unsettledOf(answer: AgentHostStopResult) {
  return answer.kind === 'settled' ? [] : answer.instances
}

describe('the ordered stop of the agent-host plugin', () => {
  it('answers settled with no instance, and refuses every later acquire', async () => {
    const host = await world()
    expect(await host.plugin.quiesceAll(open())).toEqual({ kind: 'settled' })
    const later = await host.provision.acquire(slotOf('a'))
    expect(later).toMatchObject({
      failure: { kind: 'unavailable', owner: 'agent-host', diagnostic: expect.any(String) },
    })
    expect(host.handles.size).toBe(0)
  })

  it('answers settled with no host body running: there is nothing to stop', async () => {
    const host = await world({ factory: 'duties', omit: 'agentClock' })
    expect(await host.plugin.quiesceAll(open())).toEqual({ kind: 'settled' })
  })

  it('quiesces an idle and an occupied instance, and both drain and unload', async () => {
    const host = await world()
    const idle = ok(await host.provision.acquire(slotOf('a'))).instance
    const busy = ok(await host.provision.acquire(slotOf('b'))).instance
    host.handles.get(busy)?.report({ state: occupied(busy) })
    const answer = await host.plugin.quiesceAll(open())
    expect(answer).toEqual({ kind: 'settled' })
    expect([...host.quiesced].sort()).toEqual([idle, busy].sort())
    expect(await retiredOf(host, idle)).toBe('withdrawn')
    expect(await retiredOf(host, busy)).toBe('withdrawn')
    expect(await host.directory.resolve({ ...caller('a'), instance: idle })).toHaveProperty(
      'failure',
    )
  })

  it('unloads the contribution fiber of a drained instance', async () => {
    const host = await world()
    const { instance } = ok(await host.provision.acquire(slotOf('a')))
    host.quiesceAnswers.push('drained-kept')
    expect(await host.plugin.quiesceAll(open())).toEqual({ kind: 'settled' })
    expect(host.retired).toEqual([
      expect.objectContaining({ instance, reason: 'contributor-removed' }),
    ])
  })

  it('answers incomplete and names the instance whose quiesce stays unresolved; the other drains without waiting for it', async () => {
    const host = await world()
    const left = ok(await host.provision.acquire(slotOf('a'))).instance
    const drained = ok(await host.provision.acquire(slotOf('b'))).instance
    host.quiesceAnswers.push('unresolved', 'drained', ...always('unresolved'))
    const stopped = host.plugin.quiesceAll(open())
    expect(await retiredOf(host, drained)).toBe('withdrawn')
    const { answer } = await stoppedIn(host, stopped)
    expect(answer.kind).toBe('incomplete')
    expect(unsettledOf(answer)).toEqual([
      { instance: left, reason: expect.stringContaining('unresolved') },
    ])
    expect(answer.kind === 'incomplete' && answer.detail).toContain(left)
    ok(await host.directory.resolve({ ...caller('a'), instance: left }))
    expect(host.retired.some(entry => entry.instance === left)).toBe(false)
  })

  it('answers settled with the plain factory: the idle instance drains and is withdrawn', async () => {
    const host = await world({ factory: 'plain' })
    const { instance } = ok(await host.provision.acquire(slotOf('a')))
    expect(await host.plugin.quiesceAll(open())).toEqual({ kind: 'settled' })
    expect(await retiredOf(host, instance)).toBe('withdrawn')
    expect(await host.directory.resolve({ ...caller('a'), instance })).toHaveProperty('failure')
  })

  it('answers incomplete for a quiesce that throws each time', async () => {
    const host = await world()
    const { instance } = ok(await host.provision.acquire(slotOf('a')))
    host.quiesceAnswers.push(...always('throw'))
    const { answer } = await stoppedIn(host, host.plugin.quiesceAll(open()))
    expect(unsettledOf(answer)).toEqual([
      { instance, reason: expect.stringContaining('the runtime broke during quiesce') },
    ])
  })

  it('answers incomplete at the deadline when a quiesce gives no answer', async () => {
    const host = await world()
    const hung = ok(await host.provision.acquire(slotOf('a'))).instance
    const drained = ok(await host.provision.acquire(slotOf('b'))).instance
    host.quiesceAnswers.push('hang', 'drained')
    const deadline = new AbortController()
    const stopped = host.plugin.quiesceAll(stopping(deadline))
    await turns()
    deadline.abort()
    const answer = await stopped
    expect(unsettledOf(answer)).toEqual([
      { instance: hung, reason: expect.stringContaining('deadline') },
    ])
    expect(await retiredOf(host, drained)).toBe('withdrawn')
  })

  it('refuses acquire while the stop waits on a quiesce, and builds nothing', async () => {
    const host = await world()
    const { instance } = ok(await host.provision.acquire(slotOf('a')))
    host.quiesceAnswers.push('hang')
    const deadline = new AbortController()
    const stopped = host.plugin.quiesceAll(stopping(deadline))
    const during = await host.provision.acquire(slotOf('a'))
    const other = await host.provision.acquire(slotOf('b'))
    expect(during).toMatchObject({ failure: { kind: 'unavailable', owner: 'agent-host' } })
    expect(other).toMatchObject({ failure: { kind: 'unavailable', owner: 'agent-host' } })
    expect([...host.handles.keys()]).toEqual([instance])
    deadline.abort()
    expect(unsettledOf(await stopped)).toEqual([{ instance, reason: expect.any(String) }])
  })

  it('keeps admission closed after the stop: no acquire of a published instance, no reclaim', async () => {
    const host = await world()
    const { instance } = ok(await host.provision.acquire(slotOf('a')))
    host.quiesceAnswers.push(...always('unresolved'))
    const { answer } = await stoppedIn(host, host.plugin.quiesceAll(open()))
    expect(answer.kind).toBe('incomplete')
    const asked = host.quiesced.length
    ok(await host.directory.resolve({ ...caller('a'), instance }))
    expect(await host.provision.acquire(slotOf('a'))).toMatchObject({
      failure: { kind: 'unavailable', owner: 'agent-host' },
    })
    host.advance(IDLE_MS + 1)
    await turns()
    expect(host.quiesced).toHaveLength(asked)
  })
})

describe('the ordered stop asks an instance again', () => {
  async function one(...scripts: QuiesceScript[]) {
    const host = await world()
    const { instance } = ok(await host.provision.acquire(slotOf('a')))
    host.quiesceAnswers.push(...scripts)
    return { host, instance }
  }

  it.each(['unresolved', 'throw'] as const)(
    'settles when the first answer is %s and the second drained',
    async first => {
      const { host, instance } = await one(first, 'drained')
      const { answer, waited } = await stoppedIn(host, host.plugin.quiesceAll(open()))
      expect(answer).toEqual({ kind: 'settled' })
      expect(host.quiesced).toEqual([instance, instance])
      expect(waited).toBeLessThanOrEqual(50)
      expect(host.controls.clock.pending()).toEqual([])
      expect(await retiredOf(host, instance)).toBe('withdrawn')
    },
  )

  it.each([
    ['its own bound, where much time is left', 60_000, ASK_AGAIN_MS],
    ['half of the time left, where little is', 400, 200],
    ['none at all, where none is left', 0, 0],
  ])('for at most %s', async (_name, left, bound) => {
    const { host, instance } = await one(...always('unresolved'))
    const input = stopping(new AbortController(), left)
    const { answer, waited } = await stoppedIn(host, host.plugin.quiesceAll(input))
    expect(unsettledOf(answer)).toEqual([
      {
        instance,
        reason: `quiesce left 0 execution(s) unresolved; asked ${String(host.quiesced.length)} time(s)`,
      },
    ])
    expect(waited).toBe(bound)
    expect(host.quiesced.length).toBeLessThanOrEqual(10)
  })

  it('does not ask again after a refusal that stays', async () => {
    const { host, instance } = await one()
    host.refuseNext('quiesce')
    const answer = await host.plugin.quiesceAll(open())
    expect(unsettledOf(answer)).toEqual([
      { instance, reason: 'quiesce failed with denied; asked 1 time(s)' },
    ])
  })

  it('answers within the bound when a later quiesce gives no answer, with the last reason it heard', async () => {
    const { host, instance } = await one('unresolved', 'hang')
    const { answer, waited } = await stoppedIn(host, host.plugin.quiesceAll(open()))
    expect(unsettledOf(answer)).toEqual([
      {
        instance,
        reason:
          'quiesce left 0 execution(s) unresolved; asked 2 time(s), the last without an answer',
      },
    ])
    expect(waited).toBeLessThanOrEqual(ASK_AGAIN_MS)
  })

  it('stops asking at the signal', async () => {
    const { host, instance } = await one(...always('unresolved'))
    const deadline = new AbortController()
    const stopped = host.plugin.quiesceAll(stopping(deadline))
    await turns()
    deadline.abort()
    expect(unsettledOf(await stopped)).toEqual([
      { instance, reason: expect.stringContaining('asked 1 time(s)') },
    ])
    expect(host.controls.clock.pending()).toEqual([])
    host.advance(ASK_AGAIN_MS)
    await turns()
    expect(host.quiesced).toEqual([instance])
  })

  it('answers at once when the clock gives no reading', async () => {
    let broken = false
    const host = await world({
      factory: 'duties',
      clock: port => ({
        ...port,
        now: () =>
          broken
            ? Promise.resolve({
                failure: { kind: 'unavailable', owner: 'clock', diagnostic: 'no reading' },
              })
            : port.now(),
      }),
    })
    const { instance } = ok(await host.provision.acquire(slotOf('a')))
    host.quiesceAnswers.push('unresolved')
    await turns()
    broken = true
    expect(unsettledOf(await host.plugin.quiesceAll(open()))).toEqual([
      { instance, reason: expect.stringContaining('asked 1 time(s)') },
    ])
  })

  it('joins the quiesce an idle time began, and asks again when that one does not drain', async () => {
    const { host, instance } = await one('unresolved', 'drained')
    await turns()
    host.advance(IDLE_MS + 1)
    while (host.quiesced.length === 0) await Promise.resolve()
    const stopped = host.plugin.quiesceAll(open())
    expect(host.quiesced).toEqual([instance])
    expect((await stoppedIn(host, stopped)).answer).toEqual({ kind: 'settled' })
    expect(host.quiesced).toEqual([instance, instance])
  })

  it('waits for the instance an idle time is unloading, whose runtime is already let go', async () => {
    const host = await world()
    const unloading = Promise.withResolvers<void>()
    const unloaded = Promise.withResolvers<void>()
    const authority = host.root.get('agentPublicationAuthority')!
    const check = authority.check.bind(authority)
    Object.assign(authority, {
      check(...[request, contribution]: Parameters<typeof check>) {
        contribution.effect(() => () => {
          unloading.resolve()
          return unloaded.promise
        })
        return check(request, contribution)
      },
    })
    ok(await host.provision.acquire(slotOf('a')))
    host.quiesceAnswers.push('drained-kept')
    await turns()
    host.advance(IDLE_MS + 1)
    await unloading.promise
    let answer: AgentHostStopResult | undefined
    const stopped = host.plugin.quiesceAll(open()).then(given => (answer = given))
    await turns()
    const before = answer
    unloaded.resolve()
    expect(before).toBeUndefined()
    expect(await stopped).toEqual({ kind: 'settled' })
  })
})
