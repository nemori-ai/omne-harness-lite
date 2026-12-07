// The handoff of a call between a session and an execution slot, driven through random schedules of loss,
// duplication, reordering and crashes of either side; the properties are those of the CallHandoff model.
import { describe, expect, it } from 'vitest'
import {
  SessionCalls,
  SlotCalls,
  type Accepted as AcceptedOf,
  type CallId,
  type HandoffMessage as MessageOf,
  type Intent as IntentOf,
  type SessionCallStore as SessionStoreOf,
  type SlotCallStore as SlotStoreOf,
} from '../src/call-handoff.ts'

type Request = number | null
type Accepted = AcceptedOf<string>
type HandoffMessage = MessageOf<Request, string>
type Intent = IntentOf<Request, string>
type SessionCallStore = SessionStoreOf<Request, string>
type SlotCallStore = SlotStoreOf<string>

function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

class Crashed extends Error {}

type Pending = Readonly<{
  resolve(value: string): void
  reject(error: Error): void
  holder: number
}>

/** Both owners, their domains, the messages between them, and what really happened. */
class World {
  readonly intents = new Map<CallId, Intent>()
  readonly accepted = new Map<CallId, Accepted>()
  net: HandoffMessage[] = []
  session: SessionCalls<Request, string> | null = null
  slot: SlotCalls<Request, string> | null = null
  sessionHolder = 0
  slotHolder = 0
  crashSessionAtCommit = false
  readonly pending = new Map<CallId, Pending>()
  readonly executions = new Map<CallId, number>()
  readonly consumptions = new Map<CallId, number>()
  readonly intentCommits = new Map<string, number>()
  readonly cancelSeen = new Set<CallId>()
  readonly lateExec = new Set<CallId>()
  readonly ranBeforeAccept = new Set<CallId>()
  readonly trace: string[] = []

  constructor() {
    this.startSession()
    this.startSlot()
  }

  #sessionStore(holder: number): SessionCallStore {
    return {
      read: () => Promise.resolve([...this.intents.values()]),
      commit: changed => {
        if (holder !== this.sessionHolder) return Promise.reject(new Crashed())
        if (this.crashSessionAtCommit) {
          this.crashSession()
          return Promise.reject(new Crashed())
        }
        const added = new Set<string>()
        for (const intent of changed) {
          if (!this.intents.has(intent.call)) added.add(intent.step)
          if (intent.state === 'consumed')
            this.consumptions.set(intent.call, (this.consumptions.get(intent.call) ?? 0) + 1)
          // A store gives no order: this one gives the calls in the order they last changed.
          this.intents.delete(intent.call)
          this.intents.set(intent.call, intent)
        }
        for (const step of added)
          this.intentCommits.set(step, (this.intentCommits.get(step) ?? 0) + 1)
        return Promise.resolve()
      },
    }
  }

  #slotStore(holder: number): SlotCallStore {
    return {
      get: call => Promise.resolve(this.accepted.get(call)),
      all: () => Promise.resolve([...this.accepted.values()]),
      // A record is kept only once the write answered: a holder that fell in between left nothing.
      put: async record => {
        await new Promise(resolve => setImmediate(resolve))
        if (holder !== this.slotHolder) throw new Crashed()
        this.accepted.set(record.call, record)
      },
    }
  }

  startSession(): void {
    const holder = this.sessionHolder
    this.session = new SessionCalls<Request, string>(this.#sessionStore(holder), message => {
      if (holder === this.sessionHolder) this.net.push(message)
    })
  }

  crashSession(): void {
    this.crashSessionAtCommit = false
    this.sessionHolder += 1
    this.session = null
  }

  async startSlot(): Promise<void> {
    const holder = this.slotHolder
    const slot = new SlotCalls<Request, string>(
      this.#slotStore(holder),
      message => {
        if (holder === this.slotHolder) this.net.push(message)
      },
      (call, _request, stop) => {
        if (this.accepted.get(call)?.state !== 'accepted') this.ranBeforeAccept.add(call)
        this.executions.set(call, (this.executions.get(call) ?? 0) + 1)
        if (this.cancelSeen.has(call)) this.lateExec.add(call)
        return new Promise<string>((resolve, reject) => {
          this.pending.set(call, { resolve, reject, holder })
          stop.addEventListener('abort', () => {
            if (this.pending.get(call)?.holder === holder) this.pending.delete(call)
            reject(new Error('stopped'))
          })
        })
      },
    )
    await slot.recover()
    this.slot = slot
  }

  crashSlot(): void {
    this.slotHolder += 1
    this.slot = null
    this.pending.clear()
  }

  /** Hands one message in flight to its receiver; a receiver that is down never gets it. */
  async deliver(index: number, keep: boolean): Promise<void> {
    const message = this.net[index] as HandoffMessage
    if (!keep) this.net.splice(index, 1)
    if (message.t === 'result') return this.session?.receive(message).catch(() => undefined)
    const slot = this.slot
    if (slot === null) return
    await slot.receive(message).catch(() => undefined)
    if (message.t === 'cancel' && slot === this.slot) this.cancelSeen.add(message.call)
  }

  async finish(call: CallId, done: boolean): Promise<void> {
    const waiting = this.pending.get(call)
    if (waiting === undefined) return
    this.pending.delete(call)
    if (done) waiting.resolve(`result of ${call}`)
    else waiting.reject(new Error('failed'))
    await settle()
  }

  /** What must hold after every event, whatever the schedule. */
  async check(): Promise<void> {
    for (const [call, record] of this.accepted) {
      const intent = this.intents.get(call)
      if (record.state !== 'cancelled' && intent === undefined)
        throw new Error(`IntentBeforeAccept: ${call} is ${record.state} with no intent`)
    }
    for (const [call, intent] of this.intents) {
      if (intent.state !== 'consumed') continue
      const record = this.accepted.get(call)
      if (record?.outcome === undefined || record.state === 'cancelled')
        throw new Error(
          `ConsumeIsOutcome: ${call} consumed, the slot holds ${String(record?.state)}`,
        )
      expect(intent.outcome).toEqual(record.outcome)
    }
    for (const [call, count] of this.executions)
      if (count > 1) throw new Error(`ExecuteOnce: ${call} ran ${String(count)} times`)
    for (const [call, count] of this.consumptions)
      if (count > 1) throw new Error(`ConsumedOnce: ${call} consumed ${String(count)} times`)
    for (const [step, count] of this.intentCommits)
      if (count > 1) throw new Error(`OneIntentCommit: ${step} took ${String(count)} commits`)
    if (this.lateExec.size > 0) throw new Error(`NoLateExec: ${[...this.lateExec].join(' ')}`)
    if (this.ranBeforeAccept.size > 0)
      throw new Error(`AcceptBeforeEffect: ${[...this.ranBeforeAccept].join(' ')}`)
    for (const call of this.pending.keys())
      if (this.accepted.get(call)?.state === 'cancelled')
        throw new Error(`CancelStops: ${call} is cancelled and still runs`)
    if (this.session === null) return
    for (const step of new Set([...this.intents.values()].map(intent => intent.step))) {
      const fed = await this.session.fed(step)
      if (fed === null) continue
      const consumed = [...this.intents.values()]
        .filter(intent => intent.step === step && intent.state === 'consumed')
        .map(intent => intent.position)
        .sort((a, b) => a - b)
      if (JSON.stringify(fed.map(item => item.position)) !== JSON.stringify(consumed))
        throw new Error(`FedByPosition: ${step} fed ${JSON.stringify(fed.map(i => i.position))}`)
    }
  }
}

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 8; turn += 1) await new Promise(resolve => setImmediate(resolve))
}

type Reached = {
  unknown: number
  consumedUnknown: number
  tombstone: number
  stoppedAfterRun: number
  consumedAfterCrashes: number
  fedAfterPartialCrash: number
  fedOutOfArrival: number
  duplicates: number
}

const EVENTS = 70

/** One random schedule, then a fair ending; throws at the first property that does not hold. */
async function trial(seed: number, reached: Reached): Promise<string> {
  const next = random(seed)
  const world = new World()
  await settle()
  let steps = 0
  let faults = 0
  let sessionCrashes = 0
  let slotCrashes = 0
  const arrival: CallId[] = []
  const pick = (count: number): number => Math.floor(next() * count)
  for (let event = 0; event < EVENTS; event += 1) {
    const roll = next()
    const { session, slot } = world
    if (roll < 0.1 && session !== null && steps < 4) {
      steps += 1
      const calls = Array.from({ length: 1 + pick(3) }, () => ({ slot: 'local-2', request: seed }))
      world.trace.push(`intend step-${String(steps)} x${String(calls.length)}`)
      await session.intend(`step-${String(steps)}`, calls).catch(() => undefined)
    } else if (roll < 0.25 && session !== null) {
      world.trace.push('offer')
      await session.offer()
    } else if (roll < 0.55 && world.net.length > 0) {
      const index = pick(world.net.length)
      const keep = next() < 0.25
      if (keep) reached.duplicates += 1
      const message = world.net[index] as HandoffMessage
      world.trace.push(`deliver ${message.t} ${message.call}${keep ? ' (kept)' : ''}`)
      const before = world.intents.get(message.call)?.state
      await world.deliver(index, keep)
      if (before === 'intended' && world.intents.get(message.call)?.state === 'consumed')
        arrival.push(message.call)
    } else if (roll < 0.6 && world.net.length > 0 && faults < 6) {
      faults += 1
      world.trace.push('lose')
      world.net.splice(pick(world.net.length), 1)
    } else if (roll < 0.75 && world.pending.size > 0) {
      const call = [...world.pending.keys()][pick(world.pending.size)] as CallId
      const done = next() < 0.8
      world.trace.push(`${done ? 'complete' : 'fail'} ${call}`)
      await world.finish(call, done)
    } else if (roll < 0.8 && session !== null && steps > 0) {
      const step = `step-${String(1 + pick(steps))}`
      world.trace.push(`cancel ${step}`)
      await session.cancel(step).catch(() => undefined)
    } else if (roll < 0.84 && session !== null && sessionCrashes < 2) {
      sessionCrashes += 1
      if (next() < 0.5) {
        world.trace.push('session crashes at its next commit')
        world.crashSessionAtCommit = true
      } else {
        world.trace.push('session crashes')
        world.crashSession()
      }
    } else if (roll < 0.88 && session === null) {
      world.trace.push('session restarts')
      world.startSession()
    } else if (roll < 0.92 && slot !== null && slotCrashes < 2) {
      slotCrashes += 1
      world.trace.push('slot crashes')
      world.crashSlot()
    } else if (roll < 0.96 && slot === null) {
      world.trace.push('slot restarts')
      await world.startSlot()
    } else if (slot !== null) {
      world.trace.push('redeliver')
      await slot.redeliver()
    }
    await settle()
    await world.check()
  }
  world.crashSessionAtCommit = false
  if (world.session === null) world.startSession()
  if (world.slot === null) await world.startSlot()
  for (let round = 0; round < 6; round += 1) {
    await world.session?.offer()
    await world.session?.tellCancelled()
    while (world.net.length > 0) await world.deliver(0, false)
    for (const call of Array.from(world.pending.keys())) await world.finish(call, true)
    await world.slot?.redeliver()
    while (world.net.length > 0) await world.deliver(0, false)
    await settle()
    await world.check()
  }
  for (const [call, intent] of world.intents) {
    if (intent.state === 'intended') throw new Error(`IntendedResolves: ${call} is still open`)
    const record = world.accepted.get(call)
    if (intent.state === 'cancelled' && (record === undefined || record.state === 'accepted'))
      throw new Error(`CancelCloses: ${call} cancelled, the slot holds ${String(record?.state)}`)
    if (record?.state === 'unknown') reached.unknown += 1
    if (record?.state === 'unknown' && intent.state === 'consumed') reached.consumedUnknown += 1
    if (record?.state === 'cancelled' && !world.executions.has(call)) reached.tombstone += 1
    if (record?.state === 'cancelled' && world.executions.has(call)) reached.stoppedAfterRun += 1
    if (intent.state === 'consumed' && sessionCrashes > 0 && slotCrashes > 0)
      reached.consumedAfterCrashes += 1
  }
  const byStep = new Map<string, CallId[]>()
  for (const call of arrival) {
    const step = (world.intents.get(call) as Intent).step
    byStep.set(step, [...(byStep.get(step) ?? []), call])
  }
  for (const calls of byStep.values()) {
    const positions = calls.map(call => (world.intents.get(call) as Intent).position)
    if (positions.some((position, index) => index > 0 && position < (positions[index - 1] ?? 0)))
      reached.fedOutOfArrival += 1
    if (positions.length > 1 && sessionCrashes > 0) reached.fedAfterPartialCrash += 1
  }
  return world.trace.join('\n')
}

const TRIALS = 600

describe('the handoff of a call between a session and an execution slot', () => {
  it('keeps the properties of the model under loss, duplication, reordering and crashes of either side', async () => {
    const reached: Reached = {
      unknown: 0,
      consumedUnknown: 0,
      tombstone: 0,
      stoppedAfterRun: 0,
      consumedAfterCrashes: 0,
      fedAfterPartialCrash: 0,
      fedOutOfArrival: 0,
      duplicates: 0,
    }
    const schedules = new Set<string>()
    for (let seed = 1; seed <= TRIALS; seed += 1) {
      try {
        schedules.add(await trial(seed, reached))
      } catch (error) {
        throw new Error(
          `seed ${String(seed)}: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
    console.info(
      `call handoff: ${String(schedules.size)} distinct schedules of ${String(TRIALS)}; reached ${JSON.stringify(reached)}`,
    )
    expect(schedules.size).toBeGreaterThan(TRIALS * 0.95)
    for (const [what, count] of Object.entries(reached))
      expect(count, `no schedule reached ${what}`).toBeGreaterThan(0)
  }, 60_000)

  it('runs a call once when its offer and its cancel are handled at the same moment over a slow store', async () => {
    for (const cancelFirst of [true, false]) {
      const kept = new Map<CallId, Accepted>()
      const slow = <T>(value: T): Promise<T> =>
        new Promise(resolve => setImmediate(() => resolve(value)))
      const ran: string[] = []
      const seen: string[] = []
      const slot = new SlotCalls<Request, string>(
        {
          get: call => slow(kept.get(call)),
          all: () => slow([...kept.values()]),
          put: record => slow(void kept.set(record.call, record)),
        },
        () => undefined,
        (call, _request, stop) => {
          ran.push(seen.includes(call) ? 'after its cancel' : 'before its cancel')
          return new Promise((_resolve, reject) =>
            stop.addEventListener('abort', () => reject(new Error('stopped'))),
          )
        },
      )
      const offer = { t: 'offer', call: 'step-1/0', slot: 'local-2', request: null } as const
      const cancel = { t: 'cancel', call: 'step-1/0', slot: 'local-2' } as const
      const cancelled = (): Promise<void> =>
        slot.receive(cancel).then(() => void seen.push(cancel.call))
      await Promise.all(
        cancelFirst
          ? [cancelled(), slot.receive(offer), slot.receive(offer)]
          : [slot.receive(offer), slot.receive(offer), cancelled()],
      )
      await settle()
      expect(ran).toEqual(cancelFirst ? [] : ['before its cancel'])
      expect(kept.get('step-1/0')?.state).toBe('cancelled')
    }
  })

  it('records the calls of a step once: a second plan of the same step changes nothing and commits nothing', async () => {
    const world = new World()
    await settle()
    const first = await world.session?.intend('step-1', [
      { slot: 'local-2', request: 1 },
      { slot: 'local-3', request: 2 },
    ])
    const again = await world.session?.intend('step-1', [{ slot: 'local-9', request: 9 }])
    expect(again).toEqual(first)
    expect(first).toEqual(['step-1/0', 'step-1/1'])
    expect(world.intentCommits.get('step-1')).toBe(1)
    expect([...world.intents.values()].map(intent => intent.slot)).toEqual(['local-2', 'local-3'])
    await world.session?.offer()
    expect(
      world.net.map(message => [message.t, message.call, 'slot' in message && message.slot]),
    ).toEqual([
      ['offer', 'step-1/0', 'local-2'],
      ['offer', 'step-1/1', 'local-3'],
    ])
  })
})
