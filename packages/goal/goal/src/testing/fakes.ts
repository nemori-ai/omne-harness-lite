import {
  DEFAULT_JUDGE_CONFIG,
  type AnsweredCard,
  type Attendance,
  type GoalCaller,
  type GoalLineId,
  type JudgeConfig,
  type JudgeReply,
  type ObservedCall,
} from '@omne-harness/goal-contract'
import type {
  AuthorityAnswer,
  DecisionAsk,
  GoalAction,
  GoalAuthority,
  GoalCalls,
  GoalCards,
  GoalDecisions,
  GoalExamining,
  GoalHistory,
  BatchToHand,
  HandAnswer,
  ExaminationRules,
  GoalJudging,
} from '../ports.ts'
import { callRef, callsMeant } from '../call-ref.ts'
import { headOf, type GoalLines, type WorkLine } from '../lines-port.ts'
import type { Asked, Driven, GoalSessions, SendAnswer, WakeToSend } from '../sessions-port.ts'

export type FakeAuthority = GoalAuthority &
  Readonly<{
    answer(
      next: AuthorityAnswer | ((action: GoalAction, caller: GoalCaller) => AuthorityAnswer),
    ): void
    asked: { caller: GoalCaller; session: string; action: GoalAction }[]
  }>

export function fakeAuthority(): FakeAuthority {
  let rule: (action: GoalAction, caller: GoalCaller) => AuthorityAnswer = () => 'permitted'
  const asked: FakeAuthority['asked'] = []
  return {
    asked,
    answer: next => void (rule = typeof next === 'function' ? next : () => next),
    async decide(caller, session, action) {
      asked.push({ caller, session, action })
      return rule(action, caller)
    },
  }
}

export type FakeLines = GoalLines &
  Readonly<{
    /** `from` hands its work on to `to`; `created` false: that session is recorded and not there yet. */
    handOn(from: string, to: string, created?: boolean): void
    readable(on: boolean): void
  }>

/** Sessions that are each a line of their own until one hands its work on. */
export function fakeLines(): FakeLines {
  const next = new Map<string, string>()
  const waiting = new Set<string>()
  let canRead = true
  const firstOf = (session: string): string => {
    const before = [...next].find(([, to]) => to === session)
    return before === undefined ? session : firstOf(before[0])
  }
  return {
    handOn(from, to, created = true) {
      next.set(from, to)
      if (created) waiting.delete(to)
      else waiting.add(to)
    },
    readable: on => void (canRead = on),
    async read(_tenant, session) {
      if (!canRead) return { kind: 'unavailable' }
      const first = firstOf(session)
      const segments = [first]
      for (let to = next.get(first); to !== undefined; to = next.get(to)) segments.push(to)
      const created = !waiting.has(segments.at(-1) ?? first)
      const value = { line: first as GoalLineId, segments, created } as unknown as WorkLine
      return { kind: 'read', value }
    },
  }
}

export type FakeSessions = GoalSessions &
  Readonly<{
    add(session: string, attendance: Attendance): void
    drive(session: string, driven: Driven | null): void
    ask(session: string, asked: Asked): void
    askable(on: boolean): void
    readable(on: boolean): void
    sendNext(answer: SendAnswer): void
    woken: WakeToSend[]
    run(session: string, on: boolean): void
    at(session: string, where: string): void
    beginning(session: string): void
  }>

/** Sessions with the one fact a goal stands on, and a record of every reminder handed over. */
export function fakeSessions(): FakeSessions {
  const known = new Map<string, Attendance>()
  const driven = new Map<string, Driven>()
  const said = new Map<string, Asked>()
  let canAsk = true
  const woken: WakeToSend[] = []
  let canRead = true
  let moment = 0
  let next: SendAnswer = 'sent'
  const going = new Set<string>()
  const places = new Map<string, string>()
  const fresh = new Set<string>()
  return {
    woken,
    run: (session, on) => void (on ? going.add(session) : going.delete(session)),
    at: (session, where) => void places.set(session, where),
    async running(_tenant, work) {
      return canRead && work.created
        ? { kind: 'read', value: going.has(headOf(work)) }
        : { kind: 'unavailable' }
    },
    beginning: session => void fresh.add(session),
    async begins(_tenant, work) {
      return canRead ? { kind: 'read', value: fresh.has(headOf(work)) } : { kind: 'unavailable' }
    },
    add: (session, attendance) => void known.set(session, attendance),
    drive: (session, input) =>
      void (input === null ? driven.delete(session) : driven.set(session, input)),
    readable: on => void (canRead = on),
    ask: (session, asked) => void said.set(session, asked),
    askable: on => void (canAsk = on),
    async asked(_tenant, work) {
      const value = said.get(headOf(work)) ?? null
      return canAsk ? { kind: 'read', value } : { kind: 'unavailable' }
    },
    sendNext: answer => void (next = answer),
    async facts(_tenant, work) {
      const session = headOf(work)
      if (!canRead || !work.created) return { kind: 'unavailable' }
      const attendance = known.get(session)
      if (attendance === undefined) return { kind: 'read', value: null }
      moment += 1
      const drive = driven.get(session) ?? null
      const where = places.get(session) ?? null
      return { kind: 'read', value: { attendance, moment: String(moment), drive, where } }
    },
    async wake(_tenant, wake) {
      const answer = next
      next = 'sent'
      if (answer !== 'refused') woken.push(wake)
      return answer
    },
  }
}

export const NOT_TAKEN = 'the place of the work cannot be used'

export type FakeExamining = GoalExamining &
  Readonly<{
    handNext(answer: HandAnswer['kind']): void
    made(examiner: string, request: string, refs: readonly string[]): void
    readable(on: boolean): void
    handed: BatchToHand[]
    asked: string[]
    seen: BatchToHand[]
    end(request: string): void
    cancelled: string[]
    closed: string[]
  }>

const NO_CALL = { tool: 'Shell', path: null, exit: 0, output: '', writes: false } as const

export function fakeExamining(): FakeExamining {
  const handed: BatchToHand[] = []
  const asked: string[] = []
  const seen: BatchToHand[] = []
  const over = new Set<string>()
  const cancelled: string[] = []
  const closed: string[] = []
  const rounds = new Map<string, readonly string[]>()
  let next: HandAnswer['kind'] = 'handed'
  let canRead = true
  return {
    handed,
    asked,
    seen,
    cancelled,
    closed,
    end: request => void over.add(request),
    async ended(_tenant, batch) {
      return over.has(batch.request) ? 'ended' : 'going'
    },
    async cancel(_tenant, batch) {
      cancelled.push(batch.request)
    },
    async close(_tenant, examiner) {
      closed.push(examiner)
    },
    handNext: answer => void (next = answer),
    made: (examiner, request, refs) => void rounds.set(`${examiner}|${request}`, refs),
    readable: on => void (canRead = on),
    async hand(_tenant, batch) {
      asked.push(batch.request)
      seen.push(batch)
      const answer = next
      next = 'handed'
      if (answer === 'refused') return { kind: 'refused', detail: NOT_TAKEN }
      if (answer === 'taking') return { kind: 'taking' }
      if (!handed.some(taken => taken.request === batch.request)) handed.push(batch)
      const examiner = batch.examiner ?? `examiner-of-${batch.line}`
      return answer === 'unknown' ? { kind: 'unknown' } : { kind: 'handed', examiner }
    },
    async calls(_tenant, examiner, request) {
      if (!canRead) return { kind: 'unavailable' }
      const made = rounds.get(`${examiner}|${request}`) ?? []
      const value = made.map((ref, order) => ({ ...NO_CALL, ref, order, command: `play ${ref}` }))
      return { kind: 'read', value }
    },
  }
}

export type FakeCards = GoalCards &
  Readonly<{ answer(card: AnsweredCard): void; readable(on: boolean): void }>

export function fakeCards(): FakeCards {
  const held = new Map<string, AnsweredCard>()
  let canRead = true
  return {
    answer: card => void held.set(card.card, card),
    readable: on => void (canRead = on),
    async answered(_tenant, _session, card) {
      return canRead ? { kind: 'read', value: held.get(card) ?? null } : { kind: 'unavailable' }
    },
  }
}

export type FakeCalls = GoalCalls &
  Readonly<{ made(...refs: string[]): void; readable(on: boolean): void; asked: string[][] }>

/** The tool calls a line is known to have made, and what was asked about them. */
export function fakeCalls(): FakeCalls {
  const real = new Set<string>()
  const asked: string[][] = []
  let canRead = true
  return {
    asked,
    made: (...refs) => void refs.forEach(ref => real.add(ref)),
    readable: on => void (canRead = on),
    async cited(_tenant, work, refs, since) {
      asked.push([since, ...refs])
      if (!canRead) return { kind: 'unavailable' }
      const value = refs.flatMap(given => {
        const meant = callsMeant(given, work.segments.length)
        const names = [given, ...meant.map(({ segment, id }) => callRef(segment, id))]
        const ref = names.find(name => real.has(name))
        return ref === undefined ? [] : [{ given, ref }]
      })
      return { kind: 'read', value }
    },
  }
}

export type FakeHistory = GoalHistory &
  Readonly<{
    made(...calls: ObservedCall[]): void
    say(text: string | null): void
    hearable(on: boolean): void
    readable(on: boolean): void
  }>

export function fakeHistory(): FakeHistory {
  const calls: ObservedCall[] = []
  let canRead = true
  let reply: string | null = null
  let canHear = true
  return {
    made: (...more) => void calls.push(...more),
    say: text => void (reply = text),
    hearable: on => void (canHear = on),
    readable: on => void (canRead = on),
    async calls() {
      return canRead ? { kind: 'read', value: [...calls] } : { kind: 'unavailable' }
    },
    async said() {
      return canRead && canHear ? { kind: 'read', value: reply } : { kind: 'unavailable' }
    },
  }
}

export type FakeDecisions = GoalDecisions &
  Readonly<{
    /** How each ask is answered, by its request and the identity it was asked under. */
    answer(next: (ask: DecisionAsk) => JudgeReply | Promise<JudgeReply>): void
    asked: DecisionAsk[]
  }>

/** A judge that answers as a test tells it to, and remembers every call it was asked for. */
export function fakeDecisions(): FakeDecisions {
  let rule: Parameters<FakeDecisions['answer']>[0] = () => null
  const asked: DecisionAsk[] = []
  return {
    asked,
    answer: next => void (rule = next),
    async ask(input) {
      asked.push(input)
      return rule(input)
    },
  }
}

export type FakeJudging = GoalJudging &
  Readonly<{
    set(config: Partial<JudgeConfig>): void
    rule(rules: Partial<ExaminationRules>): void
    lock(on: boolean): void
    readable(on: boolean): void
  }>

export function fakeJudging(): FakeJudging {
  let config: JudgeConfig = DEFAULT_JUDGE_CONFIG
  let rules: ExaminationRules = { maxExaminations: 3, job: 'rerun' }
  let canRead = true
  let locked = false
  return {
    set: change => void (config = { ...config, ...change }),
    rule: change => void (rules = { ...rules, ...change }),
    lock: on => void (locked = on),
    readable: on => void (canRead = on),
    async config(_tenant, _session, chosen) {
      if (!canRead) return { kind: 'unavailable' }
      const model = locked || chosen === null ? config.model : chosen
      return { kind: 'read', value: { ...config, model } }
    },
    async examination() {
      return canRead ? { kind: 'read', value: rules } : { kind: 'unavailable' }
    },
  }
}
