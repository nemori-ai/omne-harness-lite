import { createHash } from 'node:crypto'
import { lineNamed } from './store-conformance.ts'
import type {
  CallContext,
  DispatchId,
  GraphFact,
  Instant,
  ModelSelection,
  SessionRef,
  TenantId,
  WaitAnswer,
} from '@omne-harness/dispatch-contract'
import type {
  AgentDefinitions,
  AuthorityAction,
  AuthorityAnswer,
  Clock,
  ContextCopies,
  ContextMoment,
  DispatchAuthority,
  LoopFitAnswer,
  ModelAsked,
  ModelChoices,
  ModelFitAnswer,
  WorkflowHeld,
} from '../ports.ts'
import type {
  CancelAnswer,
  CreateAnswer,
  PlaceAnswer,
  DispatchSessions,
  InputFate,
  InputToSend,
  SendAnswer,
  SessionRow,
  SessionToCreate,
} from '../session-port.ts'
import type { ReportWaits, WaitOutcome } from '../wait-port.ts'

export const tenantOf = (name: string) => `tenant-${name}` as TenantId
export const sessionNamed = (name: string) => `session-${name}` as SessionRef

/** A clock a test moves by hand. Every reading is one millisecond later than the one before. */
export function fakeClock(start = Date.parse('2026-11-20T00:00:00.000Z')): Clock {
  let now = start
  return { now: () => new Date(now++).toISOString() as Instant }
}

export type FakeAuthority = DispatchAuthority &
  Readonly<{
    asked: readonly Readonly<{ ctx: CallContext; action: AuthorityAction }>[]
    answer(action: AuthorityAction, answer: AuthorityAnswer | 'throws'): void
  }>

export function fakeAuthority(): FakeAuthority {
  const asked: { ctx: CallContext; action: AuthorityAction }[] = []
  const answers = new Map<AuthorityAction, AuthorityAnswer | 'throws'>()
  return {
    asked,
    answer: (action, answer) => void answers.set(action, answer),
    async decide(ctx, action) {
      asked.push({ ctx, action })
      const answer = answers.get(action) ?? 'permitted'
      if (answer === 'throws') throw new Error('the authority is down')
      return answer
    },
  }
}

type Sent = InputToSend & Readonly<{ tenant: TenantId }>

export type FakeSessions = DispatchSessions &
  Readonly<{
    seat(tenant: TenantId, row: Partial<SessionRow> & Pick<SessionRow, 'session'>): void
    archive(tenant: TenantId, session: SessionRef): void
    remove(tenant: TenantId, session: SessionRef): void
    handOff(tenant: TenantId, from: SessionRef, to: SessionRef, created?: boolean): void
    created: readonly Readonly<{ tenant: TenantId; creation: SessionToCreate }>[]
    sent: readonly Sent[]
    cancelled: readonly SessionRef[]
    /** The next creation answers this instead of creating. `unknown-created` creates and answers unknown. */
    createNext(answer: 'failed' | 'unknown' | 'unknown-created'): void
    /** Creations asked from now on answer only once this is called; it says how many were asked. */
    holdCreations(): () => number
    /** The next send answers this; `unknown-sent` also puts the input in the session. `readable(false, only)` fails one kind of read. */
    sendNext(answer: 'unknown' | 'unknown-sent' | 'refused'): void
    counts(): Readonly<{ sends: number }>
    /** Where the starting input of a created session is. */
    fate(session: SessionRef, fate: InputFate): void
    cancelAnswers(answer: CancelAnswer['kind']): void
    readable(on: boolean, only?: 'rows' | 'models' | 'places'): void
    choose(tenant: TenantId, session: SessionRef, selection: ModelSelection | null): void
    work(tenant: TenantId, session: SessionRef, answer: PlaceAnswer): void
  }>

const key = (tenant: TenantId, session: SessionRef) => JSON.stringify([tenant, session])

export function fakeSessions(): FakeSessions {
  const rows = new Map<string, SessionRow>()
  const nexts = new Map<string, SessionRef>()
  const lines = new Map<string, SessionRow['line']>()
  const inputs = new Map<string, Set<string>>()
  const fates = new Map<SessionRef, InputFate>()
  const created: { tenant: TenantId; creation: SessionToCreate }[] = []
  const sent: Sent[] = []
  const cancelled: SessionRef[] = []
  let nextCreate: 'failed' | 'unknown' | 'unknown-created' | null = null
  let hold: (() => Promise<void>) | null = null
  let nextSend: 'unknown' | 'unknown-sent' | 'refused' | null = null
  const counted = { sends: 0 }
  let cancelAnswer: CancelAnswer = { kind: 'stopped', nodes: { done: [], stopped: [] } }
  const models = new Map<string, ModelSelection | null>()
  const places = new Map<string, PlaceAnswer>()
  type Readable = 'rows' | 'fates' | 'models' | 'places'
  const off = new Set<Readable>()
  const read = <T>(what: Readable, value: T) =>
    off.has(what) ? ({ kind: 'unavailable' } as const) : ({ kind: 'read', value } as const)

  function seat(tenant: TenantId, row: Partial<SessionRow> & Pick<SessionRow, 'session'>): void {
    rows.set(key(tenant, row.session), {
      line: lines.get(key(tenant, row.session)) ?? lineNamed(row.session),
      room: 3,
      archived: false,
      agent: 'coding',
      permission: 'auto_permission',
      ...row,
    })
  }

  function segments(tenant: TenantId, session: SessionRef): readonly [SessionRef, ...SessionRef[]] {
    const next = nexts.get(key(tenant, session))
    return next === undefined ? [session] : [session, ...segments(tenant, next)]
  }

  function make(tenant: TenantId, creation: SessionToCreate): void {
    const known = created.some(item => item.creation.session === creation.session)
    if (known) return
    created.push({ tenant, creation })
    seat(tenant, {
      session: creation.session,
      agent: creation.dispatch.agent,
      permission: creation.permission,
    })
    fates.set(creation.session, { kind: 'running' })
  }

  return {
    seat,
    archive: (tenant, session) => {
      const row = rows.get(key(tenant, session))
      if (row !== undefined) rows.set(key(tenant, session), { ...row, archived: true })
    },
    handOff(tenant, from, to, there = true) {
      nexts.set(key(tenant, from), to)
      lines.set(key(tenant, to), lines.get(key(tenant, from)) ?? lineNamed(from))
      if (there) seat(tenant, { session: to })
    },
    remove: (tenant, session) => void rows.delete(key(tenant, session)),
    created,
    sent,
    cancelled,
    createNext: answer => void (nextCreate = answer),
    sendNext: answer => void (nextSend = answer),
    counts: () => ({ ...counted }),
    fate: (session, fate) => void fates.set(session, fate),
    cancelAnswers: kind =>
      void (cancelAnswer =
        kind === 'stopped' ? { kind, nodes: { done: [], stopped: [] } } : { kind }),
    choose: (tenant, session, selection) => void models.set(key(tenant, session), selection),
    work: (tenant, session, answer) => void places.set(key(tenant, session), answer),
    readable(on, only) {
      for (const what of only === undefined ? (['rows', 'fates'] as const) : [only])
        if (on) off.delete(what)
        else off.add(what)
    },
    sessionOf: (tenant, dispatch: DispatchId) =>
      createHash('sha256')
        .update(JSON.stringify([tenant, dispatch]))
        .digest('hex') as SessionRef,
    row: async (tenant, session) => read('rows', rows.get(key(tenant, session)) ?? null),
    async headRow(tenant, session) {
      const head = segments(tenant, session).at(-1)!
      const row = rows.get(key(tenant, head)) ?? null
      if (row === null && head !== session) return { kind: 'unavailable' }
      return read('rows', row)
    },
    modelOf: async (tenant, session) => read('models', models.get(key(tenant, session)) ?? null),
    placeOf: async (tenant, session) =>
      read(
        'places',
        places.get(key(tenant, session)) ?? { kind: 'usable', place: `place-of-${session}` },
      ),
    holdCreations() {
      const held = Promise.withResolvers<void>()
      let asked = 0
      hold = () => ((asked += 1), held.promise)
      return () => {
        hold = null
        held.resolve()
        return asked
      }
    },
    async create(tenant, creation): Promise<CreateAnswer> {
      await hold?.()
      const answer = nextCreate
      nextCreate = null
      if (answer === 'failed') return { kind: 'failed', detail: 'the session could not be created' }
      if (answer === 'unknown') return { kind: 'unknown' }
      make(tenant, creation)
      return answer === 'unknown-created' ? { kind: 'unknown' } : { kind: 'created' }
    },
    startFate: async (_tenant, { session }) =>
      read('fates', fates.get(session) ?? { kind: 'absent' }),
    async send(tenant, input): Promise<SendAnswer> {
      counted.sends += 1
      const along = segments(tenant, input.to)
      const holding = (to: SessionRef) => inputs.get(key(tenant, to))?.has(input.input)
      const to = along.find(holding) ?? along.at(-1)!
      const row = rows.get(key(tenant, to))
      if (row === undefined)
        return to === input.to
          ? { kind: 'refused', reason: 'no-such-session' }
          : { kind: 'unknown' }
      if (row.archived) return { kind: 'refused', reason: 'archived' }
      const answer = nextSend
      nextSend = null
      if (answer === 'unknown') return { kind: 'unknown' }
      if (answer === 'refused') return { kind: 'refused', reason: 'archived' }
      const held = inputs.get(key(tenant, to)) ?? new Set()
      inputs.set(key(tenant, to), held)
      if (!held.has(input.input)) sent.push({ ...input, to, tenant })
      held.add(input.input)
      return answer === 'unknown-sent' ? { kind: 'unknown' } : { kind: 'sent', to }
    },
    async cancelStart(_tenant, { session }) {
      cancelled.push(session)
      return cancelAnswer
    },
  }
}

export type FakeWaits = ReportWaits &
  Readonly<{
    /** What the wait of a call is: open until a test closes it or an outcome is handed to it. */
    close(call: string): void
    unreadable(on: boolean): void
    answers: ReadonlyMap<string, WaitOutcome>
    handed: readonly Readonly<{ call: string; outcome: WaitOutcome }>[]
  }>

/** The wait of each dispatching call, with the one commit of Tool that decides open against closed. */
export function fakeWaits(): FakeWaits {
  const closed = new Set<string>()
  const answers = new Map<string, WaitOutcome>()
  const handed: { call: string; outcome: WaitOutcome }[] = []
  let broken = false
  return {
    close: call => void closed.add(call),
    unreadable: on => void (broken = on),
    answers,
    handed,
    async hand(_tenant, dispatch, outcome): Promise<WaitAnswer> {
      handed.push({ call: dispatch.call, outcome })
      if (broken) return 'unreadable'
      const answered = answers.get(dispatch.call)
      if (answered !== undefined) return answered.id === outcome.id ? 'delivered' : 'closed'
      if (closed.has(dispatch.call)) return 'closed'
      answers.set(dispatch.call, outcome)
      return 'delivered'
    },
  }
}

export const FAKE_LOOP_BASIS = Object.freeze({
  owner: 'fake-loops',
  record: 'loop',
  revision: '1',
  digest: 'sha256:loop',
})

export function fakeDefinitions(
  known: Readonly<Record<string, 'master' | 'non-master'>> = {
    coding: 'master',
    helper: 'non-master',
  },
): AgentDefinitions &
  Readonly<{
    readable(on: boolean): void
    loop(next: LoopFitAnswer | 'unreadable'): void
    fitAsked: readonly unknown[]
    graph(next: GraphFact | 'unreadable'): void
    graphAsked: readonly unknown[]
    workflow(name: string, next: WorkflowHeld | 'unreadable'): void
    workflowAsked: readonly unknown[]
  }> {
  let canRead = true
  let fit: LoopFitAnswer | 'unreadable' = { kind: 'fits', basis: FAKE_LOOP_BASIS }
  let graphFit: GraphFact | 'unreadable' = { kind: 'fits', layers: 1 }
  const fitAsked: unknown[] = []
  const graphAsked: unknown[] = []
  const workflows = new Map<string, WorkflowHeld | 'unreadable'>()
  const workflowAsked: unknown[] = []
  return {
    workflow: (name, next) => void workflows.set(name, next),
    workflowAsked,
    workflowOf: async (tenant, name) => {
      workflowAsked.push([tenant, name])
      const held = workflows.get(name) ?? null
      return held === 'unreadable' ? { kind: 'unavailable' } : { kind: 'read', value: held }
    },
    readable: on => void (canRead = on),
    loop: next => void (fit = next),
    fitAsked,
    graph: next => void (graphFit = next),
    graphAsked,
    graphFit: async (tenant, asked, dispatcher) => {
      graphAsked.push([tenant, asked, dispatcher])
      return graphFit === 'unreadable' ? { kind: 'unavailable' } : { kind: 'read', value: graphFit }
    },
    loopFit: async (tenant, asked, dispatcher) => {
      fitAsked.push([tenant, asked, dispatcher])
      return fit === 'unreadable' ? { kind: 'unavailable' } : { kind: 'read', value: fit }
    },
    typeOf: async (_tenant, name) =>
      canRead ? { kind: 'read', value: known[name] ?? null } : { kind: 'unavailable' },
  }
}

type CopyAnswer = ContextMoment | 'unreadable'

export function fakeCopies(): ContextCopies &
  Readonly<{ answer(next: CopyAnswer): void; asked: readonly (readonly (string | null)[])[] }> {
  let next: CopyAnswer = { kind: 'moment', moment: 'moment-1' }
  const asked: (string | null)[][] = []
  return {
    asked,
    answer: given => void (next = given),
    moment: async (tenant, dispatcher, asking) => {
      asked.push([tenant, dispatcher, asking])
      return next === 'unreadable' ? { kind: 'unavailable' } : { kind: 'read', value: next }
    },
  }
}

export const FAKE_MODEL_BASIS = Object.freeze({
  owner: 'fake-models',
  record: 'model',
  revision: '1',
  digest: 'sha256:model',
})

export function fakeModels(defaultRoute = 'default-model'): ModelChoices &
  Readonly<{
    asked: readonly Readonly<{ ctx: CallContext; asked: ModelAsked }>[]
    answer(next: ModelFitAnswer | 'unreadable' | null): void
  }> {
  const asked: { ctx: CallContext; asked: ModelAsked }[] = []
  let next: ModelFitAnswer | 'unreadable' | null = null
  return {
    asked,
    answer: given => void (next = given),
    async check(ctx, question) {
      asked.push({ ctx, asked: question })
      if (next === 'unreadable') return { kind: 'unavailable' }
      const name = question.route ?? defaultRoute
      return { kind: 'read', value: next ?? { kind: 'fits', name, basis: FAKE_MODEL_BASIS } }
    },
  }
}
