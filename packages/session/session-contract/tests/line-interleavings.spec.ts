// @module-tag slow
import { expect, it } from 'vitest'
import {
  judgeRunStart,
  sendAlongLine,
  type InputId,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { inputId, ordinaryInput, succeeded } from '@omne-harness/session-contract/testing'
import {
  begin,
  continuation,
  createOf,
  end,
  handIn,
  handOff,
  inputOf,
  settle,
  take,
  taskOf,
  world,
  type Scene,
  type Sender,
} from './line-scene.ts'

const ORIGIN = 'session-1' as SessionId
const SEGMENTS = 3
const STEPS = 45
const SEEDS = 24

function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

const RETRY = { failure: { kind: 'unavailable', owner: 'test', diagnostic: 'the answer was lost' } }
type Sent = { sender: Sender; name: string; to: SessionId; known: boolean }

/** A line driven at random: sends whose answers get lost, handoffs, ends of Runs, creations, forwards and settlements. */
async function line(seed: number) {
  const next = random(seed)
  const pick = <T>(items: readonly T[]): T | undefined => items[Math.floor(next() * items.length)]
  const w = world()
  const sessions: SessionId[] = [ORIGIN]
  const made = new Set<string>([ORIGIN])
  const sequence = new Map<string, number>()
  const names = new Map<InputId, string>()
  const processed: string[] = []
  const sends: Sent[] = []
  const startedFromSystem: string[] = []

  const read = (session: SessionId): Promise<WorkSnapshot> => w.at(session).read()
  const seq = (session: string): string => {
    const at = (sequence.get(session) ?? 0) + 1
    sequence.set(session, at)
    return String(at)
  }
  async function run(s: Scene): Promise<void> {
    const before = await s.read()
    const eligible = judgeRunStart(before, 'interactive')
    if (eligible.kind !== 'eligible') return
    await s.start(`start-${s.base.session}-${before.revision}`)
    sequence.delete(s.base.session)
    for (const input of eligible.initial) await handIn(s, input)
    await take(s, seq(s.base.session), eligible.initial)
    for (const input of eligible.initial) {
      const name = names.get(input)
      if (name === undefined) throw new Error(`an input nobody sent: ${input}`)
      processed.push(name)
      if (before.continuedBy !== undefined && !name.startsWith('person'))
        startedFromSystem.push(name)
    }
  }
  async function send(sent: Sent, loses: boolean): Promise<void> {
    const deliver = async (session: SessionId) => {
      if (!made.has(session)) return { failure: { kind: 'denied', action: 'accept' } } as const
      const answer = await w.send(session, sent.sender, sent.name)
      if ('ok' in answer) names.set(inputOf(w.at(session), sent.name), sent.name)
      return loses && 'ok' in answer ? (RETRY as { failure: never }) : answer
    }
    const answer = await sendAlongLine(sent.to, deliver)
    if ('ok' in answer) sent.known = true
  }
  async function create(session: SessionId): Promise<void> {
    const at = sessions.indexOf(session)
    const origin = await read(sessions[at - 1]!)
    if (made.has(session) || origin.continuedBy !== session) return
    const baton = `baton-${String(at)}`
    names.set(inputId(baton), baton)
    succeeded(
      await createOf(w.at(session), continuation(origin, { initial: ordinaryInput(baton) })),
      'create',
    )
    made.add(session)
  }
  async function drive(session: SessionId, loses: boolean): Promise<void> {
    const snapshot = await read(session)
    if (snapshot.handedOffRun !== undefined || snapshot.tasks.length === 0) return
    const task = taskOf(snapshot)
    if (!made.has(task.successor)) return
    for (const input of task.forwarded) {
      const sender: Sender = names.get(input)?.startsWith('person') === true ? 'person' : 'system'
      const answer = await sendAlongLine(task.successor, async to =>
        made.has(to)
          ? w.forward(to, sender, input)
          : { failure: { kind: 'denied', action: 'accept' } },
      )
      if ('failure' in answer) return
      if (loses) return
    }
    succeeded(await settle(w.at(session), task), 'settle')
  }
  async function handOn(session: SessionId): Promise<void> {
    const snapshot = await read(session)
    if (snapshot.run.kind !== 'active') return
    const again = snapshot.continuedBy !== undefined
    if (!again && sessions.length === SEGMENTS) return
    const answer = await handOff(w.at(session), `handoff-${session}-${snapshot.revision}`)
    expect('ok' in answer).toBe(!again)
    if (!again) sessions.push(taskOf(await read(session)).successor)
  }
  const finish = async (session: SessionId): Promise<void> => {
    if ((await read(session)).run.kind === 'active')
      await end(w.at(session), seq(session), 'completed')
  }

  names.set(inputId('first'), 'person-first')
  await begin(w.first)
  await handIn(w.first, inputId('first'))
  await take(w.first, seq(ORIGIN), [inputId('first')])
  processed.push('person-first')
  sends.push({ sender: 'person', name: 'person-first', to: ORIGIN, known: true })

  const acts: readonly ((session: SessionId) => Promise<unknown>)[] = [
    async () => {
      const sender = pick(['system', 'plugin'] as const)!
      const sent: Sent = {
        sender,
        name: `${sender}-${String(sends.length)}`,
        to: ORIGIN,
        known: false,
      }
      sends.push(sent)
      await send(sent, next() < 0.4)
    },
    async session => {
      const name = `person-${String(sends.length)}`
      const sent: Sent = { sender: 'person', name, to: session, known: false }
      sends.push(sent)
      await send(sent, next() < 0.4)
    },
    async () => {
      const sent = pick(sends.filter(item => !item.known))
      if (sent !== undefined) await send(sent, false)
    },
    handOn,
    finish,
    session => run(w.at(session)),
    () => create(sessions.at(-1)!),
    session => drive(session, next() < 0.4),
  ]
  for (let step = 0; step < STEPS; step += 1) {
    const session = pick(sessions.filter(item => made.has(item)))!
    await pick(acts)!(session)
  }

  await create(sessions.at(-1)!)
  for (const sent of sends) if (!sent.known) await send(sent, false)
  for (let round = 0; round < SEGMENTS + 1; round += 1)
    for (const session of sessions) {
      await finish(session)
      await drive(session, false)
      await run(w.at(session))
      await finish(session)
    }
  return { w, sessions, sends, processed, startedFromSystem, read }
}

it(
  'every input is processed in exactly one session of the line, however sends, handoffs, ends and settlements interleave',
  { timeout: 120_000 },
  async () => {
    const lengths = new Set<number>()
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const { sessions, sends, processed, startedFromSystem, read } = await line(seed)
      const batons = sessions.slice(1).map((_, at) => `baton-${String(at + 1)}`)
      expect([...processed].sort(), `seed ${String(seed)}`).toEqual(
        [...sends.map(sent => sent.name), ...batons].sort(),
      )
      expect(startedFromSystem, `seed ${String(seed)}`).toEqual([])
      const snapshots = await Promise.all(sessions.map(read))
      expect(snapshots.filter(item => item.continuedBy === undefined)).toHaveLength(1)
      expect(snapshots.flatMap(item => [...item.pending, ...item.tasks])).toEqual([])
      lengths.add(sessions.length)
    }
    expect(lengths).toContain(SEGMENTS)
  },
)
