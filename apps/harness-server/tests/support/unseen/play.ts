import { handsOff, type SessionId } from '@omne-harness/session-contract'
import { sessionWorld, type Fault, type SessionWorld } from './sessions.ts'

/** What one asks of a domain, as a number of a step decides it. */
export type Asked = Readonly<{ at: SessionId; pick: number; step: number }>
export type Act = Readonly<{
  /** The agent of the work acts in a Run of it; anybody else, at any moment. */
  by: 'agent' | 'other'
  does(asked: Asked): Promise<unknown>
}>
export type Domain = Readonly<{
  work: SessionId
  acts: Readonly<Record<string, Act>>
  /** The domain goes on with what it owes. */
  goesOn(): Promise<void>
  /** What is kept when everything came to rest, and what was done on it. */
  kept(): unknown
}>
export type MakesDomain = (sessions: SessionWorld) => Promise<Domain>

/** How far a handoff has come when somebody acts. `between`: the Run that handed off ended, and the next did not begin. */
export type Phase = 'first' | 'closing' | 'between' | 'next'
const HANDOFFS = ['none', 'none', 'none', 'closing', 'between', 'next'] as const
export type Step = Readonly<{
  act: string
  pick: number
  loses: boolean
  handoff: (typeof HANDOFFS)[number]
  settles: boolean
}>

function random(seed: number) {
  let state = (seed * 7919 + 17) >>> 0
  return (below: number): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor((state / 2 ** 32) * below)
  }
}

export function stepsOf(seed: number, acts: readonly string[], length: number): readonly Step[] {
  const next = random(seed)
  return Array.from({ length }, () => ({
    act: acts[next(acts.length)] ?? '',
    pick: next(1000),
    loses: next(5) === 0,
    handoff: HANDOFFS[next(HANDOFFS.length)] ?? 'none',
    settles: next(3) > 0,
  }))
}

const ASKS_AGAIN = 2
/** An answer that says only "not now": whoever asked asks again. */
const NOT_NOW = new Set(['basis-unavailable', 'unavailable', 'unknown'])
const isNotNow = (told: unknown): boolean =>
  typeof told === 'object' && told !== null && 'kind' in told && NOT_NOW.has(String(told.kind))

/** An answer to a repeat says that it is one; how often one has to ask is not compared. */
const withoutRepeats = (told: unknown): unknown =>
  typeof told === 'object' && told !== null ? { ...told, recalled: undefined } : told

export type Told = readonly [act: string, answer?: unknown]
export type Played = Readonly<{
  told: readonly Told[]
  kept: unknown
  delivered: readonly string[]
  covered: ReadonlySet<`${string}/${Phase}`>
  handoffs: number
}>

/** What was sent before a handoff and after it may arrive in another order; each arrives once. */
const inNoOrder = (delivered: unknown): readonly string[] =>
  (delivered as readonly unknown[]).map(each => JSON.stringify(each)).toSorted()

/** In steps: whatever a domain puts off is due by then. */
const LONG_AFTER = 1000

async function phaseOf(sessions: SessionWorld, work: SessionId): Promise<Phase> {
  const now = await sessions.read({ session: work })
  if (now === 'none') throw new Error('the work is gone')
  if (handsOff(now)) return 'closing'
  if (now.run.kind !== 'active' && now.goingOn !== undefined) return 'between'
  return now.segment === undefined ? 'first' : 'next'
}

/** Plays the steps against a domain, with the handoffs among them or without. */
export async function play(
  make: MakesDomain,
  steps: readonly Step[],
  handsOn: boolean,
  fault: Fault | null = null,
): Promise<Played> {
  const sessions = sessionWorld(fault)
  const domain = await make(sessions)
  const { work, acts } = domain
  const told: Told[] = []
  const covered = new Set<`${string}/${Phase}`>()
  let handoffs = 0

  for (const [step, { act: name, pick, loses, handoff, settles }] of steps.entries()) {
    sessions.state.step = step
    // Where a handoff may be, the Run is between two steps of its own: with or without one it took up what waits.
    if (handoff !== 'none') await sessions.goesOn(work)
    if (handsOn && handoff !== 'none' && (await sessions.handsOn(work))) {
      handoffs += 1
      if (handoff !== 'closing') await sessions.changesOver(work)
      if (handoff === 'next') await sessions.goesOn(work)
    }
    const act = acts[name]
    if (act === undefined) throw new Error(`no act ${name}`)
    if (act.by === 'agent') await sessions.goesOn(work)
    covered.add(`${name}/${await phaseOf(sessions, work)}`)
    const asked = { at: sessions.nameOf(work), pick, step }
    sessions.state.losesNextAnswer = loses
    let answer = await act.does(asked)
    for (let again = 0; again < ASKS_AGAIN && isNotNow(answer); again += 1)
      answer = await act.does(asked)
    // An act that never answers is told by its name alone; null is an answer: there was nothing to do it on.
    told.push(
      answer === undefined
        ? [name]
        : [name, sessions.inTermsOfTheWork(work, withoutRepeats(answer))],
    )
    if (settles) await domain.goesOn()
  }
  sessions.state.losesNextAnswer = false
  for (let round = 1; round <= 3; round += 1) {
    sessions.state.step = LONG_AFTER * round
    await sessions.goesOn(work)
    await domain.goesOn()
  }
  return {
    told,
    covered,
    handoffs,
    kept: sessions.inTermsOfTheWork(work, domain.kept()),
    delivered: inNoOrder(sessions.inTermsOfTheWork(work, sessions.delivered)),
  }
}
