import type {
  Actor,
  Asker,
  AttachDone,
  AttachedPlace,
  Created,
  Drb,
  DrbId,
  DrbServices,
  DrbView,
  ImpactView,
  Json,
  MemberView,
  NamedChange,
  Outcome as DrbOutcome,
  PortRead,
  RecordRead,
} from '@omne-harness/drb-contract'
import { pageOf, selectedDrb, titleOf } from '@omne-harness/drb-contract'
import type { DrbCallSource } from './port.ts'
import type { ArgumentsOf, DrbCommandName } from './protocol.ts'
import { completed, reading, refusedText, unavailable, writing, type Answer } from './results.ts'

/** One call as DRB sees it: who asks, who acts and in which session, and the services. */
export type Ready = Readonly<{
  services: DrbServices
  source: DrbCallSource
  asker: Asker
  by: Actor
  session: string
}>

export type Handler<K extends DrbCommandName> = (
  ready: Ready,
  params: ArgumentsOf<K>['params'],
) => Promise<Answer>

/** Drops the fields the model left out: the services take an absent field, never an undefined one. */
function present<T extends object>(value: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, each]) => each !== undefined)) as never
}

const shownRead = <T>(read: PortRead<T>) =>
  read.kind === 'read' ? read.value : { unavailable: read.reason }

const NONE_SELECTED =
  'this session uses no DRB: give drb, find one and use it, or attach something with create'

/** The DRB a command is about: the one it names, else the one the session of this call uses now. */
async function target(
  ready: Ready,
  command: DrbCommandName,
  named: DrbId | undefined,
): Promise<DrbId | null | Answer> {
  if (named !== undefined) return named
  const read = await (async () => ready.source.selected())().catch(() => undefined)
  if (read === undefined)
    return unavailable(command, 'the selection of this session cannot be read')
  if (read.kind === 'unavailable') return unavailable(command, read.reason)
  return selectedDrb(read.value)
}

const isAnswer = (value: unknown): value is Answer =>
  typeof value === 'object' && value !== null && ('ok' in value || 'failure' in value)

/** The DRB a command acts on: when neither the call nor the session names one, the call fails and says how to get one. */
async function acting(
  ready: Ready,
  command: DrbCommandName,
  named: DrbId | undefined,
): Promise<DrbId | Answer> {
  const found = await target(ready, command, named)
  if (found !== null) return found
  return { failure: { kind: 'invalid', reason: NONE_SELECTED } }
}

const memberOf = (view: MemberView) => ({
  member: view.member.id,
  role: view.member.role,
  ref: view.member.ref,
  found: view.resolved,
  availability: view.availability,
  operations: view.operations,
  changes: view.changes,
})

const headOf = (drb: Drb) => ({
  drb: drb.id,
  title: titleOf(drb.definition),
  ...(drb.definition.onlyFor === undefined ? {} : { onlyFor: drb.definition.onlyFor }),
  purpose: drb.definition.purpose,
  scope: drb.definition.scope,
  revision: drb.definition.revision,
})

const shownEntry = ({ fate, ...entry }: RecordRead) => (fate === null ? entry : { ...entry, fate })

function viewOf(view: DrbView) {
  const { drb } = view
  return {
    ...headOf(drb),
    state: view.standing,
    sleep: drb.definition.sleep,
    createdBy: drb.createdBy,
    derivedFrom: drb.derivedFrom,
    members:
      view.members === null
        ? drb.definition.members.map(({ id, role, ref }) => ({ member: id, role, ref }))
        : view.members.map(memberOf),
    aggregate: view.aggregate,
    users: shownRead(view.users),
    subscribers: shownRead(view.subscribers),
    ...(view.follows.length === 0 ? {} : { follows: view.follows }),
    recorded: view.recorded,
    recent: view.recent.map(shownEntry),
    handoffs: view.handoffs.map(shownEntry),
    pending: view.pending,
  }
}

const placeOf = ({ role, brought, readonly, gave }: AttachedPlace, at: number) => ({
  name: role.name,
  ...(at === 0 ? { main: true } : {}),
  ...(readonly ? { readonly } : {}),
  ...(brought === null ? {} : { in: brought.drb }),
  ...(gave.state === 'given'
    ? { directory: gave.roots[0]?.directory ?? null }
    : { [gave.state]: 'reason' in gave ? gave.reason : true }),
})

const show: Handler<'show'> = async (ready, params) => {
  const found = await target(ready, 'show', params.drb)
  if (isAnswer(found)) return found
  if (found === null) {
    const read = await ready.services.attached
      .read(ready.asker, ready.session)
      .catch(() => ({ kind: 'unknown' }) as const)
    const attached = read.kind === 'done' ? read.value.places.map(placeOf) : []
    const now = attached.length === 0 ? {} : { attached }
    return completed('show', { drb: null, ...now, next: NONE_SELECTED })
  }
  return reading('show', () => ready.services.manage.show(ready.asker, found), viewOf)
}

const doOperation: Handler<'do'> = async (ready, params) => {
  const drb = await acting(ready, 'do', params.drb)
  if (isAnswer(drb)) return drb
  const input = {
    drb,
    operation: params.operation,
    input: (params.input ?? {}) as Json,
    request: params.request ?? null,
  }
  return writing(
    'do',
    () => ready.services.operate.do(ready.asker, ready.by, input, ready.source.calling),
    done => done,
  )
}

const find: Handler<'find'> = (ready, params) => {
  const limit = params.limit ?? 20
  const query = {
    state: params.state ?? 'open',
    text: params.text ?? '',
    limit: limit + 1,
    ...(params.unnamed === true ? { unnamed: true as const } : {}),
  }
  return reading(
    'find',
    () => ready.services.manage.list(ready.asker, query),
    found => {
      const { items, more } = pageOf(found.drbs, limit)
      const drbs = items.map(drb => ({ ...headOf(drb), state: drb.life.state }))
      return found.unnamed === 0 ? { drbs, more } : { drbs, more, unnamed: found.unnamed }
    },
  )
}

const createdOf = (created: Created) => ({
  ...headOf(created.drb),
  recalled: created.recalled,
  members: created.members.map(memberOf),
})

const FROM_NEXT_STEP =
  'What was attached is in reach from your next step. Skills and tools it brings can be found from the next run on, not in this one.'

/** The answer of a use that followed a create: a failure is told as it is, the DRB stays made. */
function useAnswerOf(outcome: DrbOutcome<null>): unknown {
  if (outcome.kind === 'done') return true
  if (outcome.kind === 'refused') return refusedText(outcome.refusal)
  if (outcome.kind === 'basis-unavailable') return `cannot be answered now: ${outcome.reason}`
  return 'it is not known whether this session uses it; show without drb tells'
}

/** What a change of what is attached came to, with what is attached since. */
async function attachedAfter(ready: Ready, { changed, along, unfinished }: AttachDone) {
  const read = await ready.services.attached
    .read(ready.asker, ready.session)
    .catch(() => ({ kind: 'unknown' }) as const)
  const now = read.kind === 'done' ? read.value : undefined
  return {
    changed,
    ...(now?.seen.kind === 'drb' ? { drb: now.seen.drb, revision: now.seen.revision } : {}),
    attached: now?.places.map(placeOf) ?? 'cannot be read now; your next step is told',
    ...(along.length === 0 ? {} : { alsoChangedFor: along }),
    ...(unfinished.length === 0 ? {} : { unfinished }),
    ...(changed ? { note: FROM_NEXT_STEP } : {}),
  }
}

async function attaching(
  ready: Ready,
  command: DrbCommandName,
  call: () => Promise<DrbOutcome<AttachDone>>,
): Promise<Answer> {
  let after: unknown
  return writing(
    command,
    async () => {
      const outcome = await call()
      if (outcome.kind === 'done') after = await attachedAfter(ready, outcome.value)
      return outcome
    },
    () => after,
  )
}

const invalid = (reason: string): Answer => ({ failure: { kind: 'invalid', reason } })
const UNTITLED = 'give a title, or use=true to attach these to this session without one'
const NO_SLEEP = 'what is made without a title follows this session: leave sleep out'

type Making = Readonly<{ title?: string | undefined; sleep?: unknown; use?: boolean | undefined }>
/** Why something without a title cannot be made; null when it can be, and for something with one. */
function untitledProblem({ title, sleep, use }: Making): Answer | null {
  if (title !== undefined) return null
  if (use !== true) return invalid(UNTITLED)
  return sleep === undefined ? null : invalid(NO_SLEEP)
}

/** Makes a DRB, and has this session use it when it is asked to. */
async function making(
  ready: Ready,
  command: 'create' | 'derive',
  used: boolean,
  call: () => Promise<DrbOutcome<Created>>,
): Promise<Answer> {
  let made: Created | undefined
  const answer = await writing(
    command,
    async () => {
      const outcome = await call()
      if (outcome.kind === 'done') made = outcome.value
      return outcome
    },
    createdOf,
  )
  if (made === undefined || !used) return answer
  const { asker, by, session, source, services } = ready
  const id = made.drb.id
  const taken = await (async () => services.use.use(asker, by, session, id, source.call))().catch(
    () => ({ kind: 'unknown' }) as const,
  )
  const note = taken.kind === 'done' ? { note: FROM_NEXT_STEP } : {}
  return completed(command, { ...createdOf(made), used: useAnswerOf(taken), ...note })
}

const create: Handler<'create'> = async (ready, params) => {
  const { use, title, purpose = '', scope = '', members, request, sleep } = params
  const problem = untitledProblem(params)
  if (problem !== null) return problem
  const { asker, by, session, services } = ready
  const words = { purpose, scope, request }
  if (title === undefined)
    return attaching(ready, 'create', () =>
      services.attached.make(asker, by, session, { ...words, add: members as never }),
    )
  const input = present({ ...words, title, members, sleep }) as never
  return making(ready, 'create', use === true, () => services.manage.create(asker, by, input))
}

const use: Handler<'use'> = (ready, params) =>
  writing(
    'use',
    () =>
      ready.services.use.use(ready.asker, ready.by, ready.session, params.drb, ready.source.call),
    () => ({ using: params.drb, note: FROM_NEXT_STEP }),
  )

const NOTHING_ATTACHED =
  'no workspace is attached to this session: from your next step files are out of reach until one is attached again'

const leave: Handler<'leave'> = ready =>
  writing(
    'leave',
    () => ready.services.use.leave(ready.asker, ready.by, ready.session, ready.source.call),
    ({ changed, left }) => (changed ? { left, now: NOTHING_ATTACHED } : { left }),
  )

const changeOf = (params: ArgumentsOf<'adjust'>['params']): NamedChange =>
  present({
    title: params.title,
    purpose: params.purpose,
    scope: params.scope,
    sleep: params.sleep,
    remove: params.remove,
    add: params.add?.map(each => present(each)) as NamedChange['add'],
    move: params.move?.map(({ member, to }) => ({ id: member, to })),
    roles: params.roles?.map(({ member, role }) => ({ id: member, role })),
    readonly: params.readonly?.map(id => ({ id, readonly: true })),
  }) as NamedChange

const NO_REVISION = 'give the revision show gave for this DRB'

const adjust: Handler<'adjust'> = async (ready, params) => {
  const { drb, revision } = params
  const { asker, by, session, services, source } = ready
  const change = changeOf(params)
  if (drb !== undefined && revision === undefined) return invalid(NO_REVISION)
  const here = await target(ready, 'adjust', undefined)
  if (isAnswer(here)) return here
  // The one this session works with is changed as what is attached to it, whichever way it is named.
  if (drb === undefined || drb === here) {
    const input = { change, request: source.call, ...(revision === undefined ? {} : { revision }) }
    return attaching(ready, 'adjust', () => services.attached.adjust(asker, by, session, input))
  }
  return writing(
    'adjust',
    () => services.manage.adjust(asker, by, drb, revision!, change),
    done => ({ ...headOf(done.drb), added: done.added }),
  )
}

const namedOf = (member: string | undefined) => (member === undefined ? {} : { member })
const followOf = (consumer: string, drb: DrbId, member: string | undefined) =>
  ({ recipient: { kind: 'session', consumer }, drb, member: member ?? null }) as const

async function changesBroughtBy(ready: Ready, drb: DrbId, member: string | undefined) {
  if (member === undefined) return {}
  const view = await ready.services.manage.show(ready.asker, drb).catch(() => undefined)
  const found =
    view?.kind === 'done'
      ? view.value.members?.find(each => [each.member.id, each.member.role.name].includes(member))
      : undefined
  return found === undefined ? {} : { brings: found.changes }
}

const subscribe: Handler<'subscribe'> = async (ready, params) => {
  const drb = await acting(ready, 'subscribe', params.drb)
  if (isAnswer(drb)) return drb
  const level = params.level === undefined ? {} : { level: params.level }
  let brought = {}
  return writing(
    'subscribe',
    async () => {
      const done = await ready.services.use.subscribe(ready.asker, {
        ...followOf(ready.session, drb, params.member),
        ...level,
      })
      if (done.kind === 'done') brought = await changesBroughtBy(ready, drb, params.member)
      return done
    },
    value => ({ subscribed: drb, ...namedOf(params.member), ...level, ...brought, ...value }),
  )
}

const unsubscribe: Handler<'unsubscribe'> = async (ready, params) => {
  const drb = await acting(ready, 'unsubscribe', params.drb)
  if (isAnswer(drb)) return drb
  return writing(
    'unsubscribe',
    () => ready.services.use.unsubscribe(ready.asker, followOf(ready.session, drb, params.member)),
    () => ({ unsubscribed: drb, ...namedOf(params.member) }),
  )
}

const handoff: Handler<'handoff'> = async (ready, params) => {
  const drb = await acting(ready, 'handoff', params.drb)
  if (isAnswer(drb)) return drb
  const input = { drb, to: params.to, request: params.request, words: params.message }
  return writing(
    'handoff',
    () => ready.services.use.handoff(ready.asker, ready.by, input),
    () => ({ drb, handedTo: params.to }),
  )
}

const note: Handler<'note'> = async (ready, params) => {
  const drb = await acting(ready, 'note', params.drb)
  if (isAnswer(drb)) return drb
  const input = {
    drb,
    member: params.member ?? null,
    words: params.message,
    request: params.request ?? null,
  }
  return writing(
    'note',
    () => ready.services.use.note(ready.asker, ready.by, input),
    noted => ({ drb, noted: noted.seq, recalled: noted.recalled }),
  )
}

const history: Handler<'history'> = async (ready, params) => {
  const drb = await acting(ready, 'history', params.drb)
  if (isAnswer(drb)) return drb
  const after = params.after ?? 0
  const limit = params.limit ?? 50
  return reading(
    'history',
    () => ready.services.manage.history(ready.asker, drb, after, limit + 1, params.kinds),
    read => {
      const { items, more } = pageOf(read, limit)
      return { drb, records: items.map(shownEntry), after: items.at(-1)?.seq ?? after, more }
    },
  )
}

const impactOf = (view: ImpactView) => ({
  action: view.action,
  impact: view.impact,
  stays: view.stays,
  basis: view.basis,
})

const impact: Handler<'impact'> = (ready, params) =>
  reading(
    'impact',
    () => ready.services.close.impact(ready.asker, params.drb, params.action),
    impactOf,
  )

const closing =
  <K extends 'release' | 'delete'>(action: K): Handler<K> =>
  (ready, params) =>
    writing(
      action,
      () => ready.services.close[action](ready.asker, ready.by, params.drb, params.basis),
      ({ drb, pending }) => ({ drb: drb.id, state: drb.life.state, stillSettling: pending }),
    )

const derive: Handler<'derive'> = async (ready, params) => {
  const { title, purpose = '', scope = '', request, sleep, from, reference = false } = params
  const problem = untitledProblem(params)
  if (problem !== null) return problem
  const { asker, by, session, services } = ready
  const keep = (params.keep ?? []).map(each => present(each)) as never
  const add = (params.add ?? []) as never
  const words = { purpose, scope, request, add }
  const derived = { from, keep, reference }
  if (title === undefined)
    return attaching(ready, 'derive', () =>
      services.attached.make(asker, by, session, { ...words, derive: derived }),
    )
  const input = present({ ...words, ...derived, title, sleep }) as never
  return making(ready, 'derive', params.use === true, () =>
    services.manage.derive(asker, by, input),
  )
}

/** The commands that use the DRB they name: one asleep wakes first, as the agent that uses it, so the answer is how it stands now. */
const USING: ReadonlySet<DrbCommandName> = new Set([
  'show',
  'do',
  'use',
  'adjust',
  'subscribe',
  'unsubscribe',
  'handoff',
  'note',
  'history',
  'impact',
])

export async function wakeUsed(
  ready: Ready,
  command: DrbCommandName,
  named: DrbId | undefined,
): Promise<void> {
  if (!USING.has(command)) return
  const found = await target(ready, command, named)
  if (found === null || isAnswer(found)) return
  await (async () => ready.services.close.wake(ready.asker, ready.by, found))().catch(() => null)
}

export type Reaching = Exclude<DrbCommandName, 'help'>
export const HANDLERS: { readonly [K in Reaching]: Handler<K> } = {
  show,
  do: doOperation,
  find,
  create,
  use,
  leave,
  adjust,
  subscribe,
  unsubscribe,
  handoff,
  note,
  history,
  impact,
  release: closing('release'),
  delete: closing('delete'),
  derive,
}
