import type {
  Actor,
  Consumer,
  ConsumerLine,
  Consumers,
  PortAnswer,
  PortRead,
  Subscriptions,
  Handoffs,
  HandoffStanding,
  Schedules,
  CallOutcome,
  ProgramCalls,
  ResourceKinds,
  DrbPorts,
  Wanted,
} from '@omne-harness/drb-contract'
import {
  bindDirectoryPath,
  recipientKey,
  wantedKey,
  NO_CONTRIBUTION,
  type Asker,
  type DrbId,
  type Instant,
  type Json,
  type OperationSpec,
  type ResourceKind,
  type ResourceRef,
  type TenantId,
} from '@omne-harness/drb-contract'

const DONE: PortAnswer = { kind: 'done' }
const read = <T>(value: T) => ({ kind: 'read', value }) as const

/** A kind of directories for tests: `identity` is the directory, `scope.path` narrows it. `search` reads and `write` writes inside it; `send` has an effect outside. Directories named in `hidden` are not there for anyone. / */
export function directoryKind(hidden: ReadonlySet<string> = new Set()): ResourceKind {
  const rootOf = (ref: ResourceRef) => {
    const path = (ref.scope as { path?: string } | undefined)?.path
    return path === undefined ? ref.identity : `${ref.identity}/${path}`
  }
  const pathed = (
    name: string,
    effect: OperationSpec['effect'],
    command: string,
  ): OperationSpec => ({
    name,
    summary: `${name} in this directory`,
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    target: { tool: 'Files', command },
    effect,
    bind(input, scope) {
      const { path, ...rest } = input as { path: string }
      const bound = bindDirectoryPath((scope as { root: string }).root, path)
      return bound.ok
        ? { ok: true, arguments: { ...rest, path: bound.path } }
        : { ok: false, reason: bound.reason }
    },
  })
  return {
    title: 'Directory',
    reference:
      'a directory by its path: {"kind":"workspace","identity":"/drafts","scope":{"path":"sub"}}',
    resolve: async ref =>
      hidden.has(ref.identity)
        ? { state: 'not-found' }
        : { state: 'found', title: ref.identity, describe: 'a directory' },
    availability: async ref =>
      ref.identity.startsWith('/offline')
        ? { state: 'unavailable', reason: 'the disk is away' }
        : { state: 'ready' },
    operations: async ref => ({
      state: 'supported',
      value: [
        pathed('search', 'internal', 'find'),
        pathed('write', 'internal', 'write'),
        pathed('send', 'external', 'send'),
      ].map(spec => ({ ...spec, bind: (input: Json) => spec.bind(input, { root: rootOf(ref) }) })),
    }),
    changes: async () => ({ state: 'query-only', how: 'search reads it again' }),
    contributes: async ref => ({
      roots: [{ directory: rootOf(ref), scope: { read: [rootOf(ref)], write: [rootOf(ref)] } }],
      layer: [{ key: `guidance:${ref.identity}`, source: ref.identity }],
    }),
    settle: async ref =>
      ref.identity.startsWith('/stuck')
        ? { state: 'basis-unavailable', reason: 'still busy' }
        : { state: 'done' },
  }
}

/** A kind that throws on every question. */
export const brokenKind: ResourceKind = {
  title: 'Broken',
  reference: 'anything: {"kind":"broken","identity":"x"}',
  resolve: async () => ({ state: 'found', title: 'broken', describe: '' }),
  availability: () => Promise.reject(new Error('boom')),
  operations: () => Promise.reject(new Error('boom')),
  changes: () => Promise.reject(new Error('boom')),
  contributes: () => Promise.reject(new Error('boom')),
  settle: () => Promise.reject(new Error('boom')),
}

export const unfitKind: ResourceKind = {
  title: 'Unfit',
  reference: 'anything: {"kind":"unfit","identity":"x"}',
  resolve: async () => ({ state: 'found', title: 'unfit', describe: '' }),
  availability: async () => 'ready' as never,
  operations: async () => [{ name: 7 }] as never,
  changes: async () => ({ state: 'maybe' }) as never,
  contributes: async () => ({ roots: 'here' }) as never,
  settle: async () => ({ state: 'done' }),
}

export function kindsOf(kinds: Readonly<Record<string, ResourceKind>>): ResourceKinds {
  return {
    lookup: name =>
      kinds[name] === undefined
        ? { kind: 'absent' }
        : { kind: 'registered', resource: kinds[name] },
    list: () => Object.entries(kinds).map(([name, resource]) => ({ name, resource })),
  }
}

export type Call = Readonly<{
  asker: Asker
  target: OperationSpec['target']
  args: Json
  on: Readonly<{ drb: DrbId }>
}>

/** Who the session side is when it tells DRB that what a consumer reaches changed. */
export const SESSION_SIDE = Object.freeze({ kind: 'system', component: 'session' } as const)

type Follow = (asker: Asker, consumer: string, to: DrbId | null) => Promise<unknown>

/** Every port of DRB as a double that keeps what it was asked and answers what the test sets. */
export function fakePorts() {
  const selected = new Map<string, DrbId | null>()
  const selecting: Readonly<{
    by: Actor['kind']
    consumer: string
    drb: DrbId | null
    request: string
  }>[] = []
  const idle = new Map<string, Instant | null>()
  const subscribed = new Map<DrbId, Set<string>>()
  const handed: Readonly<{ to: string; input: string; words: string }>[] = []
  const calls: Call[] = []
  const live = new Set<string>()
  const scheduled = new Map<DrbId, readonly string[]>()
  const notified = new Map<string, Pick<Wanted, 'recipient' | 'target'> & Partial<Wanted>>()
  const writes: Wanted[] = []
  const legacy = new Map<DrbId, readonly Readonly<{ consumer: string; origin: Json }>[]>()
  const answers: Record<'select' | 'able' | 'hand' | 'subscribe' | 'remove', PortAnswer> &
    Record<'origin', PortAnswer> = {
    select: DONE,
    able: DONE,
    hand: DONE,
    subscribe: DONE,
    remove: DONE,
    origin: DONE,
  }
  const lines = new Map<string, PortRead<ConsumerLine>>()
  const lineOf = (consumer: string) =>
    lines.get(consumer) ?? read({ line: consumer, head: consumer })
  /** What the session side answers for a handoff, by `<to>/<request key>`; one not set is absent. */
  const fates = new Map<string, PortRead<HandoffStanding>>()
  type Accepted = ((call: string) => Promise<void>) | undefined
  // What the session adapter does after the session commits a selection: tell DRB what the consumer reaches now.
  let follower: Follow | null = null
  let nextCall:
    | ((call: Call, id: string, accepted: Accepted) => CallOutcome | Promise<CallOutcome>)
    | null = null
  const consumers: Consumers = {
    async using(_tenant: TenantId, drbs: readonly DrbId[]) {
      const using: Consumer[] = []
      for (const [ref, at] of selected)
        if (at !== null && drbs.includes(at)) using.push({ ref, idleSince: idle.get(ref) ?? null })
      return read(using)
    },
    async select(asker, by, consumer, drb, request) {
      selecting.push({ by: by.kind, consumer, drb, request })
      if (answers.select.kind !== 'done') return answers.select
      selected.set(consumer, drb)
      await follower?.(asker, consumer, drb)
      return answers.select
    },
    selected: async (_tenant, consumer) => {
      const drb = selected.get(consumer) ?? null
      return read(
        drb === null ? { kind: 'none', emptied: selected.has(consumer) } : { kind: 'drb', drb },
      )
    },
    lineOf: async (_tenant, consumer) => lineOf(consumer),
  }
  const subscriptions: Subscriptions = {
    of: async (_tenant, drb) => read([...(subscribed.get(drb) ?? [])]),
    standing: async (_tenant, drb) => read(legacy.get(drb) ?? []),
    origin: async (_asker, recipient) =>
      answers.origin.kind === 'done'
        ? read({ wrote: recipientKey(recipient) })
        : { kind: 'unavailable', reason: 'no call of the asker is open' },
    has: async (_tenant, recipient, target) => read(notified.has(wantedKey({ recipient, target }))),
    async write(_tenant, wanted) {
      writes.push(wanted)
      if (answers.subscribe.kind !== 'done') return answers.subscribe
      notified.set(wantedKey(wanted), wanted)
      const { recipient, target } = wanted
      if (target.kind === 'drb' && recipient.kind === 'session')
        subscribed.set(
          target.drb,
          new Set([...(subscribed.get(target.drb) ?? []), recipient.consumer]),
        )
      return DONE
    },
    async remove(_tenant, recipient, target) {
      if (answers.remove.kind !== 'done') return answers.remove
      notified.delete(wantedKey({ recipient, target }))
      if (target.kind === 'drb' && recipient.kind === 'session')
        subscribed.get(target.drb)?.delete(recipient.consumer)
      return DONE
    },
  }
  const handoffs: Handoffs = {
    able: async () => answers.able,
    async hand(_asker, to, input, words) {
      if (answers.hand.kind !== 'done') return answers.hand
      handed.push({ to, input, words })
      const line = lineOf(to)
      return { kind: 'done', to: line.kind === 'read' ? line.value.head : to }
    },
    fate: async (_asker, to, input) => fates.get(`${to}/${input}`) ?? read({ kind: 'absent' }),
  }
  const schedules: Schedules = { intending: async (_tenant, drb) => read(scheduled.get(drb) ?? []) }
  const programCalls: ProgramCalls = {
    async call(asker, target, args, on) {
      const call = { asker, target, args, on: { drb: on.drb } }
      calls.push(call)
      const id = `call-${String(calls.length)}`
      return nextCall === null
        ? { kind: 'called', call: id, result: { did: target.command, args } }
        : nextCall(call, id, on.accepted)
    },
    unsettled: async (_asker, asked) => read(asked.filter(call => live.has(call))),
    outcome: async (_asker, call) => read({ outcomeOf: call, ended: !live.has(call) }),
  }
  const all: DrbPorts = { consumers, subscriptions, handoffs, schedules, programCalls }
  let given: DrbPorts = all
  return {
    ports: () => given,
    without(...names: readonly (keyof DrbPorts)[]) {
      given = { ...all, ...Object.fromEntries(names.map(name => [name, undefined])) }
    },
    selected,
    lines,
    selecting,
    idle,
    subscribed,
    notified,
    writes,
    legacy,
    handed,
    fates,
    calls,
    live,
    scheduled,
    answers,
    answerCalls(next: typeof nextCall) {
      nextCall = next
    },
    follow(next: Follow) {
      follower = next
    },
  }
}

export const NOTHING = NO_CONTRIBUTION
