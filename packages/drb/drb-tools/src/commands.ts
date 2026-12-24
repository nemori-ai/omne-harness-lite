import type {
  Actor,
  Asker,
  Change,
  Created,
  Drb,
  DrbId,
  DrbServices,
  DrbView,
  ImpactView,
  Json,
  MemberView,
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
  'this session uses no DRB: give drb, or find one and use it, or create one with use'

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

const show: Handler<'show'> = async (ready, params) => {
  const found = await target(ready, 'show', params.drb)
  if (isAnswer(found)) return found
  if (found === null) return completed('show', { drb: null, next: NONE_SELECTED })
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

/** The answer of a use that followed a create: a failure is told as it is, the DRB stays made. */
function useAnswerOf(outcome: DrbOutcome<null>): unknown {
  if (outcome.kind === 'done') return true
  if (outcome.kind === 'refused') return refusedText(outcome.refusal)
  if (outcome.kind === 'basis-unavailable') return `cannot be answered now: ${outcome.reason}`
  return 'it is not known whether this session uses it; show without drb tells'
}

const create: Handler<'create'> = async (ready, params) => {
  const { use, ...input } = params
  let made: Created | undefined
  const answer = await writing(
    'create',
    async () => {
      const outcome = await ready.services.manage.create(
        ready.asker,
        ready.by,
        present(input) as never,
      )
      if (outcome.kind === 'done') made = outcome.value
      return outcome
    },
    createdOf,
  )
  if (made === undefined || use !== true) return answer
  const id = made.drb.id
  const used = await (async () =>
    ready.services.use.use(ready.asker, ready.by, ready.session, id, ready.source.call))().catch(
    () => ({ kind: 'unknown' }) as const,
  )
  return completed('create', { ...createdOf(made), used: useAnswerOf(used) })
}

const use: Handler<'use'> = (ready, params) =>
  writing(
    'use',
    () =>
      ready.services.use.use(ready.asker, ready.by, ready.session, params.drb, ready.source.call),
    () => ({ using: params.drb }),
  )

const NOTHING_ATTACHED =
  'no workspace is attached to this session: from your next step files are out of reach until one is attached again'

const leave: Handler<'leave'> = ready =>
  writing(
    'leave',
    () => ready.services.use.leave(ready.asker, ready.by, ready.session, ready.source.call),
    left => (left === null ? { left } : { left, now: NOTHING_ATTACHED }),
  )

const changeOf = (params: ArgumentsOf<'adjust'>['params']): Change =>
  present({
    title: params.title,
    purpose: params.purpose,
    scope: params.scope,
    sleep: params.sleep,
    remove: params.remove,
    add: params.add?.map(each => present(each)) as Change['add'],
    move: params.move?.map(({ member, to }) => ({ id: member, to })),
    roles: params.roles?.map(({ member, role }) => ({ id: member, role })),
  }) as Change

const adjust: Handler<'adjust'> = (ready, params) =>
  writing(
    'adjust',
    () =>
      ready.services.manage.adjust(
        ready.asker,
        ready.by,
        params.drb,
        params.revision,
        changeOf(params),
      ),
    ({ drb, added }) => ({ ...headOf(drb), added }),
  )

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

const derive: Handler<'derive'> = (ready, params) => {
  const input = {
    ...present({
      title: params.title,
      purpose: params.purpose,
      scope: params.scope,
      request: params.request,
      sleep: params.sleep,
    }),
    from: params.from,
    keep: (params.keep ?? []).map(each => present(each)),
    reference: params.reference ?? false,
    add: params.add ?? [],
  }
  return writing(
    'derive',
    () => ready.services.manage.derive(ready.asker, ready.by, input as never),
    createdOf,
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
