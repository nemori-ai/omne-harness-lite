import type { SessionId } from '@omne-harness/session-contract'
import { sessionWorld, type Fault, type SessionWorld } from './sessions.ts'

/** What one asks of a domain, as a number of a step decides it. `at` names any session of the work that was made: nobody is shown one that is only recorded. */
export type Asked = Readonly<{ at: SessionId; pick: number; step: number }>
export type Act = Readonly<{
  /** The agent of the work acts where the work is; anybody else names any session of it, at any moment. */
  by: 'agent' | 'other'
  does(asked: Asked): Promise<unknown>
}>
export type Domain = Readonly<{
  work: SessionId
  acts: Readonly<Record<string, Act>>
  /** What an agent of a session the work has left tries; it must be told no. Absent: the domain has no such rule of its own. */
  strays?(asked: Asked): Promise<unknown>
  /** The domain goes on with what it owes. */
  goesOn(): Promise<void>
  /** What is kept when everything came to rest, and what was done on it. */
  kept(): unknown
}>
export type MakesDomain = (sessions: SessionWorld, fault: Fault | null) => Domain

const HANDOFFS = ['none', 'none', 'none', 'at-once', 'later', 'twice'] as const
export type Phase = 'first' | 'on-the-way' | 'next'
type Step = Readonly<{
  act: string
  pick: number
  segment: number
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
    segment: next(1000),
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
  typeof told === 'object' && told !== null ? { ...told, recalled: undefined } : (told ?? null)

export type Played = Readonly<{
  told: readonly unknown[]
  kept: unknown
  delivered: readonly string[]
  strays: readonly unknown[]
  covered: ReadonlySet<`${string}/${Phase}`>
  handoffs: number
}>

/** What was sent before a handoff and after it may arrive in another order; each arrives once. */
const inNoOrder = (delivered: unknown): readonly string[] =>
  (delivered as readonly unknown[]).map(each => JSON.stringify(each)).toSorted()

/** In steps: whatever a domain puts off is due by then. */
const LONG_AFTER = 1000

/** Plays the steps against a domain, with the handoffs among them or without. */
export async function play(
  make: MakesDomain,
  steps: readonly Step[],
  handsOn: boolean,
  fault: Fault | null = null,
): Promise<Played> {
  const sessions = sessionWorld(fault)
  const domain = make(sessions, fault)
  const { work, acts } = domain
  const told: unknown[] = []
  const strays: unknown[] = []
  const covered = new Set<`${string}/${Phase}`>()
  let handoffs = 0

  for (const [step, { act: name, pick, segment, loses, handoff, settles }] of steps.entries()) {
    sessions.state.step = step
    if (handsOn && handoff !== 'none' && sessions.handsOn(work)) {
      handoffs += 1
      if (handoff !== 'later') sessions.arrives(work)
      if (handoff === 'twice' && sessions.handsOn(work)) handoffs += 1
    }
    const act = acts[name]
    if (act === undefined) throw new Error(`no act ${name}`)
    if (act.by === 'agent' && sessions.isOnTheWay(work)) sessions.arrives(work)
    const all = sessions.segmentsOf(work).filter(id => sessions.seat(id).created)
    const at = act.by === 'agent' ? sessions.headOf(work).id : (all[segment % all.length] ?? work)
    const phase: Phase = sessions.isOnTheWay(work)
      ? 'on-the-way'
      : all.length > 1
        ? 'next'
        : 'first'
    covered.add(`${name}/${phase}`)
    if (domain.strays !== undefined && all.length > 1 && act.by === 'agent')
      strays.push(await domain.strays({ at: all[segment % (all.length - 1)] ?? work, pick, step }))
    sessions.state.losesNextAnswer = loses
    let answer = await act.does({ at, pick, step })
    for (let again = 0; again < ASKS_AGAIN && isNotNow(answer); again += 1) {
      if (sessions.isOnTheWay(work)) sessions.arrives(work)
      answer = await act.does({ at, pick, step })
    }
    told.push([name, sessions.inTermsOfTheWork(work, withoutRepeats(answer))])
    if (settles) await domain.goesOn()
  }
  sessions.state.losesNextAnswer = false
  for (let round = 1; round <= 3; round += 1) {
    sessions.state.step = LONG_AFTER * round
    sessions.arrives(work)
    await domain.goesOn()
  }
  return {
    told,
    strays,
    covered,
    handoffs,
    kept: sessions.inTermsOfTheWork(work, domain.kept()),
    delivered: inNoOrder(sessions.inTermsOfTheWork(work, sessions.delivered)),
  }
}
