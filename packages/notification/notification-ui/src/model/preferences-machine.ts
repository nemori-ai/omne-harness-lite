import {
  TIERED_STRATEGY_KIND,
  isTieredParams,
  type NotificationChannelBody,
  type NotificationDestinationBody,
  type NotificationFilterBody,
  type NotificationProtocol,
  type NotificationSourceBody,
  type NotificationStrategyBody,
  type NotificationSubscriptionBody,
  type TieredParamsBody,
} from '@omne-harness/notification-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { plainOf } from './json-tree.ts'
import { batchLabel } from './strategy-form.ts'

type Client = ClientOf<NotificationProtocol>
type Answer<K extends Exclude<keyof Client, 'observe'>> = Awaited<ReturnType<Client[K]>>

export type Pane = 'subscriptions' | 'strategy' | 'destinations'
export const PANES: readonly Pane[] = ['subscriptions', 'strategy', 'destinations']

export type Subscription = NotificationSubscriptionBody
export type Destination = NotificationDestinationBody
export type Level = Subscription['level']
export type Scope = Subscription['scope']
export type Filter = NotificationFilterBody
export type Attribute = NonNullable<NotificationSourceBody['types'][number]['attributes']>[number]
export type MinLevel = Destination['minLevel']

export type Plan =
  | Readonly<{ kind: 'tiered'; params: TieredParamsBody }>
  | Readonly<{ kind: 'other'; name: string }>
export type Strategy = Readonly<{
  plan: Plan
  /** Whether the person chose a strategy, rather than the default being in effect. */
  chosen: boolean
  revision: number
  since: NotificationStrategyBody['effective']['since']
  focus: boolean
  ceiling: NotificationStrategyBody['ceiling']
  failure: NotificationStrategyBody['failure']
}>

export type Ceiling = NonNullable<NotificationStrategyBody['ceiling']>

export type Status = 'idle' | 'loading' | 'ready' | 'unreadable'
export type Read<T> = Readonly<{ status: Status; reading: number | null; value: T | null }>

export type Catalogue = Readonly<{
  sources: readonly NotificationSourceBody[]
  subscriptions: readonly Subscription[]
  agents: readonly Subscription[]
}>
export type Places = Readonly<{
  destinations: readonly Destination[]
  channels: readonly NotificationChannelBody[]
}>

export type Write =
  | Readonly<{
      kind: 'subscription'
      source: string
      type: string
      scope: Scope
      filter?: Filter
      level: Level
      note: string | null
    }>
  | Readonly<{ kind: 'unsubscribe'; source: string; type: string; scope: Scope; filter?: Filter }>
  | Readonly<{ kind: 'strategy'; params: TieredParamsBody | null }>
  | Readonly<{ kind: 'focus'; on: boolean }>
  | Readonly<{ kind: 'add-destination'; channel: string; address: string; minLevel: MinLevel }>
  | Readonly<{ kind: 'change-destination'; id: string; minLevel?: MinLevel; enabled?: boolean }>
  | Readonly<{ kind: 'remove-destination'; id: string }>
  | Readonly<{ kind: 'ceiling'; agent: string; ceiling: Ceiling | null }>
export type WriteKind = Write['kind']

/** Where one write lands, and what became of the last write there. */
export type Attachment =
  | Readonly<{ kind: 'pending'; write: Write }>
  | Readonly<{ kind: 'settled' }>
  | Readonly<{ kind: 'failed'; text: string }>
  | Readonly<{ kind: 'told'; text: string }>

export type State = Readonly<{
  open: boolean
  tokens: number
  subscriptions: Read<Catalogue>
  strategy: Read<Strategy>
  destinations: Read<Places>
  agent: Readonly<{ ref: string; read: Read<Strategy> }> | null
  attachments: Readonly<Record<string, Attachment>>
}>

const IDLE = { status: 'idle', reading: null, value: null } as const
export const INITIAL: State = {
  open: false,
  tokens: 0,
  subscriptions: IDLE,
  strategy: IDLE,
  destinations: IDLE,
  agent: null,
  attachments: {},
}

export type WriteAnswers = {
  subscription: Answer<'set-subscription'>
  unsubscribe: Answer<'remove-subscription'>
  strategy: Answer<'set-strategy'>
  focus: Answer<'set-focus'>
  'add-destination': Answer<'add-destination'>
  'change-destination': Answer<'change-destination'>
  'remove-destination': Answer<'remove-destination'>
  ceiling: Answer<'set-wake-ceiling'>
}
export type Written = {
  [K in WriteKind]: Readonly<{
    kind: 'written'
    landing: string
    write: K
    answer: WriteAnswers[K]
  }>
}[WriteKind]

export type Event =
  | Readonly<{ kind: 'open' | 'close' }>
  | Readonly<{ kind: 'retry'; pane: Pane }>
  | Readonly<{ kind: 'pick-agent'; ref: string }>
  | Readonly<{ kind: 'retry-agent' }>
  | Readonly<{ kind: 'agent-read'; token: number; answer: Answer<'read-strategy'> }>
  | Readonly<{ kind: 'write'; write: Write }>
  | Readonly<{
      kind: 'subscriptions-read'
      token: number
      sources: Answer<'list-sources'>
      subscriptions: Answer<'list-subscriptions'>
      tenant: Answer<'list-tenant-subscriptions'> | null
    }>
  | Readonly<{ kind: 'strategy-read'; token: number; answer: Answer<'read-strategy'> }>
  | Readonly<{
      kind: 'destinations-read'
      token: number
      destinations: Answer<'list-destinations'>
      channels: Answer<'list-channels'>
    }>
  | Written

export type Effect =
  | Readonly<{ kind: 'read'; pane: Pane; token: number }>
  | Readonly<{ kind: 'read-agent'; ref: string; token: number }>
  | Readonly<{ kind: 'write'; landing: string; write: Write }>

export type Step = Readonly<{ state: State; effects: readonly Effect[] }>

const still = (state: State): Step => ({ state, effects: [] })

const valuesOf = (condition: Filter[number]): readonly string[] =>
  'equals' in condition ? [condition.equals] : [...new Set(condition.in)].sort()

export function filterKey(filter: Filter | undefined): string {
  if (filter === undefined || filter.length === 0) return ''
  const named = filter.map(condition => [condition.attribute, valuesOf(condition)] as const)
  return JSON.stringify(named.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

export const subscriptionLanding = (
  source: string,
  type: string,
  scope: Scope,
  filter?: Filter,
): string => {
  const key = filterKey(filter)
  return JSON.stringify(['subscription', source, type, scope, ...(key === '' ? [] : [key])])
}
export const STRATEGY_LANDING = 'strategy'
export const FOCUS_LANDING = 'focus'
export const destinationLanding = (id: string): string => JSON.stringify(['destination', id])
export const ceilingLanding = (agent: string): string => JSON.stringify(['ceiling', agent])
const ADDING = 'new-destination'

function landingOf(state: State, write: Write): string {
  switch (write.kind) {
    case 'subscription':
    case 'unsubscribe':
      return subscriptionLanding(write.source, write.type, write.scope, write.filter)
    case 'strategy':
      return STRATEGY_LANDING
    case 'focus':
      return FOCUS_LANDING
    case 'add-destination':
      return JSON.stringify([ADDING, state.tokens + 1])
    case 'change-destination':
    case 'remove-destination':
      return destinationLanding(write.id)
    case 'ceiling':
      return ceilingLanding(write.agent)
  }
}

const PANE_OF: Readonly<Record<Exclude<WriteKind, 'ceiling'>, Pane>> = {
  subscription: 'subscriptions',
  unsubscribe: 'subscriptions',
  strategy: 'strategy',
  focus: 'strategy',
  'add-destination': 'destinations',
  'change-destination': 'destinations',
  'remove-destination': 'destinations',
}

function read(state: State, pane: Pane): Step {
  const token = state.tokens + 1
  const was = state[pane]
  const status = was.status === 'ready' ? 'ready' : 'loading'
  return {
    state: { ...state, tokens: token, [pane]: { ...was, status, reading: token } },
    effects: [{ kind: 'read', pane, token }],
  }
}

function readAgent(state: State, ref: string): Step {
  const token = state.tokens + 1
  const was = state.agent?.ref === ref ? state.agent.read : IDLE
  const status = was.status === 'ready' ? 'ready' : 'loading'
  return {
    state: { ...state, tokens: token, agent: { ref, read: { ...was, status, reading: token } } },
    effects: [{ kind: 'read-agent', ref, token }],
  }
}

function agentRead(state: State, token: number, value: Strategy | null): Step {
  const { agent } = state
  if (agent === null || agent.read.reading !== token) return still(state)
  const read =
    value === null
      ? { ...agent.read, status: 'unreadable' as const, reading: null }
      : { status: 'ready' as const, reading: null, value }
  return still({ ...state, agent: { ...agent, read } })
}

const readAgain = (state: State, write: Write): Step =>
  write.kind !== 'ceiling'
    ? read(state, PANE_OF[write.kind])
    : state.agent?.ref === write.agent
      ? readAgent(state, write.agent)
      : still(state)

function open(state: State): Step {
  if (state.open) return still(state)
  let next: State = { ...state, open: true }
  const effects: Effect[] = []
  for (const pane of PANES) {
    const made = read(next, pane)
    next = made.state
    effects.push(...made.effects)
  }
  return { state: next, effects }
}

function close(state: State): Step {
  if (!state.open) return still(state)
  const pending = Object.entries(state.attachments).filter(([, held]) => held.kind === 'pending')
  return still({ ...state, open: false, attachments: Object.fromEntries(pending) })
}

function settle<T>(state: State, pane: Pane, token: number, value: T | null): Step {
  const was = state[pane]
  if (was.reading !== token) return still(state)
  const done =
    value === null
      ? { ...was, status: 'unreadable' as const, reading: null }
      : { status: 'ready' as const, reading: null, value }
  return still({ ...state, [pane]: done })
}

export function strategyOf(body: NotificationStrategyBody): Strategy {
  const { effective } = body
  const params = plainOf(effective.params)
  const plan: Plan =
    effective.kind === TIERED_STRATEGY_KIND && isTieredParams(params)
      ? { kind: 'tiered', params }
      : { kind: 'other', name: effective.kind }
  return {
    plan,
    chosen: body.chosen !== null,
    revision: effective.revision,
    since: effective.since,
    focus: body.focus,
    ceiling: body.ceiling,
    failure: body.failure,
  }
}

function write(state: State, change: Write): Step {
  const landing = landingOf(state, change)
  if (state.attachments[landing]?.kind === 'pending') return still(state)
  const tokens = change.kind === 'add-destination' ? state.tokens + 1 : state.tokens
  return {
    state: {
      ...state,
      tokens,
      attachments: { ...state.attachments, [landing]: { kind: 'pending', write: change } },
    },
    effects: [{ kind: 'write', landing, write: change }],
  }
}

type Key = Pick<Subscription, 'source' | 'type' | 'scope' | 'filter'>

const sameKey = (a: Key, b: Key) =>
  a.source === b.source &&
  a.type === b.type &&
  JSON.stringify(a.scope) === JSON.stringify(b.scope) &&
  filterKey(a.filter) === filterKey(b.filter)

function withCatalogue(state: State, change: (value: Catalogue) => Catalogue): State {
  const { value } = state.subscriptions
  return value === null
    ? state
    : { ...state, subscriptions: { ...state.subscriptions, value: change(value) } }
}

function withPlaces(state: State, change: (value: Places) => Places): State {
  const { value } = state.destinations
  return value === null
    ? state
    : { ...state, destinations: { ...state.destinations, value: change(value) } }
}

function putSubscription(
  list: readonly Subscription[],
  item: Subscription,
): readonly Subscription[] {
  return [...list.filter(known => !sameKey(known, item)), item]
}

function putDestination(list: readonly Destination[], item: Destination): readonly Destination[] {
  const at = list.findIndex(known => known.id === item.id)
  return at === -1 ? [...list, item] : list.map(known => (known.id === item.id ? item : known))
}

type Applied = (state: State, answer: unknown, written: Write) => State

const strategyApplied: Applied = (state, answer) => {
  const { body } = answer as { body: NotificationStrategyBody }
  return { ...state, strategy: { ...state.strategy, value: strategyOf(body) } }
}
const destinationApplied: Applied = (state, answer) => {
  const { body } = answer as { body: Destination }
  return withPlaces(state, value => ({
    ...value,
    destinations: putDestination(value.destinations, body),
  }))
}

const ceilingApplied: Applied = (state, answer, written) => {
  const { agent } = state
  if (written.kind !== 'ceiling' || agent?.ref !== written.agent) return state
  const { body } = answer as { body: NotificationStrategyBody }
  return { ...state, agent: { ...agent, read: { ...agent.read, value: strategyOf(body) } } }
}

const APPLIED: Readonly<Record<WriteKind, Applied>> = {
  subscription: (state, answer) => {
    const { body } = answer as { body: Subscription }
    return withCatalogue(state, value => ({
      ...value,
      subscriptions: putSubscription(value.subscriptions, body),
    }))
  },
  unsubscribe: (state, _answer, written) =>
    written.kind !== 'unsubscribe'
      ? state
      : withCatalogue(state, value => ({
          ...value,
          subscriptions: value.subscriptions.filter(known => !sameKey(known, written)),
        })),
  strategy: strategyApplied,
  focus: strategyApplied,
  'add-destination': destinationApplied,
  'change-destination': destinationApplied,
  'remove-destination': (state, _answer, written) =>
    written.kind !== 'remove-destination'
      ? state
      : withPlaces(state, value => ({
          ...value,
          destinations: value.destinations.filter(known => known.id !== written.id),
        })),
  ceiling: ceilingApplied,
}

const apply = (state: State, event: Written, written: Write): State =>
  APPLIED[event.write](state, event.answer, written)

export const TEXTS = {
  denied: '你现在不能改这一项',
  unavailable: '现在做不了，稍后再试',
  unknown: '不知道改没改上，已重新读取，以现在显示的为准',
  refused: '这个值不能用',
  'unknown-kind': '这种提醒方式现在不可用',
  'not-usable': '这样设不能用',
  'term-in-past': '期限已过',
  'not-subscribable': '这一类不许订',
  'scope-does-not-fit': '范围与这一类的对象不合',
  'filter-does-not-fit': '条件与这一类能筛的属性不合',
  'scope-closed': '这一份已经关了，不再收订阅',
  address: '这个渠道不收这样的地址',
  'not-found': '这个去处已经不在了',
  'not-writable': '这个去处不能删',
} as const

function refusal(answer: Written['answer']): string {
  if (answer.outcome !== 'invalid') return TEXTS.refused
  const body = (answer as { body: { reason: string; why?: string } }).body
  if (body.why === 'filter-does-not-fit') return TEXTS['filter-does-not-fit']
  if (body.reason === 'bound-shorter')
    return `这个 agent 的「${batchLabel(body.why ?? '')}」最多等的时间比这里的时段短，先改它的提醒方式或把时段放短`
  if (body.reason === 'not-usable' && body.why !== undefined && body.why !== '')
    return `${TEXTS['not-usable']}：${body.why}`
  return Object.hasOwn(TEXTS, body.reason) && body.reason !== 'denied'
    ? TEXTS[body.reason as keyof typeof TEXTS]
    : TEXTS.refused
}

function textOf(answer: Written['answer']): string {
  switch (answer.outcome) {
    case 'invalid':
      return refusal(answer)
    case 'denied':
      return TEXTS.denied
    case 'unknown':
    case 'uncertain':
      return TEXTS.unknown
    case 'not-found':
      return TEXTS['not-found']
    case 'not-writable':
      return TEXTS['not-writable']
    default:
      return TEXTS.unavailable
  }
}

const closed = (answer: Written['answer']): boolean =>
  answer.outcome === 'invalid' &&
  (answer as { body: { detail?: string } }).body.detail === 'scope-closed'

const landedOf = (answer: Written['answer']): Attachment =>
  closed(answer)
    ? { kind: 'told', text: TEXTS['scope-closed'] }
    : { kind: 'failed', text: textOf(answer) }

function written(state: State, event: Written): Step {
  const held = state.attachments[event.landing]
  if (held?.kind !== 'pending') return still(state)
  const { outcome } = event.answer
  if (outcome === 'succeeded' || outcome === 'no-change') {
    const applied = apply(state, event, held.write)
    return still({
      ...applied,
      attachments: { ...applied.attachments, [event.landing]: { kind: 'settled' } },
    })
  }
  const failed: State = {
    ...state,
    attachments: { ...state.attachments, [event.landing]: landedOf(event.answer) },
  }
  if (outcome !== 'unknown' && outcome !== 'uncertain') return still(failed)
  return readAgain(failed, held.write)
}

const NO_TENANT_READ = { body: { subscriptions: [] as readonly Subscription[] } }

const succeeded = <A extends { outcome: string }>(answer: A) =>
  answer.outcome === 'succeeded' ? (answer as Extract<A, { outcome: 'succeeded' }>) : null

type Handlers = {
  readonly [K in Event['kind']]: (state: State, event: Extract<Event, { kind: K }>) => Step
}

const HANDLERS: Handlers = {
  open,
  close,
  retry: (state, { pane }) =>
    state[pane].status === 'unreadable' ? read(state, pane) : still(state),
  write: (state, event) => write(state, event.write),
  'pick-agent': (state, { ref }) => readAgent(state, ref),
  'retry-agent': state =>
    state.agent?.read.status === 'unreadable' ? readAgent(state, state.agent.ref) : still(state),
  'agent-read': (state, event) => {
    const answer = succeeded(event.answer)
    return agentRead(state, event.token, answer === null ? null : strategyOf(answer.body))
  },
  'subscriptions-read': (state, event) => {
    const sources = succeeded(event.sources)
    const subscriptions = succeeded(event.subscriptions)
    const tenant = event.tenant === null ? NO_TENANT_READ : succeeded(event.tenant)
    const value =
      sources === null || subscriptions === null || tenant === null
        ? null
        : {
            sources: sources.body.sources,
            subscriptions: subscriptions.body.subscriptions,
            agents: tenant.body.subscriptions.filter(item => item.recipient.kind === 'agent'),
          }
    return settle(state, 'subscriptions', event.token, value)
  },
  'strategy-read': (state, event) => {
    const answer = succeeded(event.answer)
    return settle(state, 'strategy', event.token, answer === null ? null : strategyOf(answer.body))
  },
  'destinations-read': (state, event) => {
    const destinations = succeeded(event.destinations)
    const channels = succeeded(event.channels)
    const value =
      destinations === null || channels === null
        ? null
        : { destinations: destinations.body.destinations, channels: channels.body.channels }
    return settle(state, 'destinations', event.token, value)
  },
  written,
}

export function step(state: State, event: Event): Step {
  const handle = HANDLERS[event.kind] as (state: State, event: Event) => Step
  return handle(state, event)
}

const pendingWrites = (state: State): readonly (readonly [string, Write])[] =>
  Object.entries(state.attachments).flatMap(([landing, held]) =>
    held.kind === 'pending' ? [[landing, held.write] as const] : [],
  )

export const attachmentOf = (state: State, landing: string): Attachment | undefined =>
  state.attachments[landing]

/** The person's subscriptions as the pane shows them: what the server holds, with writes on their way in place. */
export function subscriptionsOf(state: State): readonly Subscription[] {
  let list = state.subscriptions.value?.subscriptions ?? []
  for (const [, change] of pendingWrites(state)) {
    if (change.kind === 'unsubscribe') list = list.filter(known => !sameKey(known, change))
    if (change.kind !== 'subscription') continue
    const { kind: _, ...key } = change
    list = putSubscription(list, {
      ...key,
      recipient: { kind: 'person' },
      term: { kind: 'standing' },
      creator: { kind: 'human' },
      expired: false,
    })
  }
  return list
}

export type TypeRow = Readonly<{
  source: string
  sourceLabel: string
  type: string
  label: string
  kind: 'event' | 'standing'
  attributes: readonly Attribute[]
  /** What this type comes as now: the person's subscription to all of it, or the type's default for a person. */
  value: Level
  fromDefault: boolean
  subjects: readonly Subscription[]
}>

/** One row for every type of the catalogue that a person may subscribe to. */
export function typeRowsOf(state: State): readonly TypeRow[] {
  const sources = state.subscriptions.value?.sources ?? []
  const list = subscriptionsOf(state)
  return sources.flatMap(source =>
    source.types
      .filter(type => type.subscribable.includes('person'))
      .map(type => {
        const mine = list.filter(item => item.source === source.name && item.type === type.name)
        const plain = (item: Subscription) =>
          item.scope.kind === 'all' && filterKey(item.filter) === ''
        const all = mine.find(item => plain(item) && !item.expired)
        return {
          source: source.name,
          sourceLabel: source.label,
          type: type.name,
          label: type.label,
          kind: type.kind,
          attributes: type.attributes ?? [],
          value: all?.level ?? type.defaults.person,
          fromDefault: all === undefined,
          subjects: mine.filter(item => !plain(item)),
        }
      }),
  )
}

export function filterText(filter: Filter, attributes: readonly Attribute[]): string {
  const said = filter.map(condition => {
    const name = attributes.find(known => known.name === condition.attribute)?.label
    const what = 'equals' in condition ? condition.equals : `${condition.in.join('、')} 之一`
    return `${name ?? condition.attribute} 是 ${what}`
  })
  return `只要 ${said.join('，')}`
}

export function conditionOf(attribute: string, written: readonly string[]): Filter[number] | null {
  const values = [...new Set(written.map(value => value.trim()).filter(value => value !== ''))]
  if (values.length === 0) return null
  return values.length === 1 ? { attribute, equals: values[0]! } : { attribute, in: values }
}

export function typeNameOf(state: State, source: string, type: string | null): string {
  const known = state.subscriptions.value?.sources.find(each => each.name === source)
  const sourceName = known?.label ?? source
  if (type === null) return sourceName
  return `${sourceName} · ${known?.types.find(each => each.name === type)?.label ?? type}`
}

export function shownStrategyOf(state: State): Strategy | null {
  let shown = state.strategy.value
  if (shown === null) return null
  for (const [, change] of pendingWrites(state)) {
    if (change.kind === 'focus') shown = { ...shown, focus: change.on }
    if (change.kind === 'strategy')
      shown =
        change.params === null
          ? { ...shown, chosen: false }
          : { ...shown, chosen: true, plan: { kind: 'tiered', params: change.params } }
  }
  return shown
}

export function shownCeilingOf(
  state: State,
): Readonly<{ ref: string; read: Read<Strategy>; ceiling: Ceiling | null }> | null {
  const { agent } = state
  if (agent === null) return null
  const held = state.attachments[ceilingLanding(agent.ref)]
  const ceiling =
    held?.kind === 'pending' && held.write.kind === 'ceiling'
      ? held.write.ceiling
      : (agent.read.value?.ceiling ?? null)
  return { ...agent, ceiling }
}

type Change<K extends WriteKind> = Extract<Write, { kind: K }>

const changed = (known: Destination, change: Change<'change-destination'>): Destination =>
  known.id !== change.id
    ? known
    : {
        ...known,
        minLevel: change.minLevel ?? known.minLevel,
        state: change.enabled === undefined ? known.state : change.enabled ? 'enabled' : 'disabled',
      }

const adding = (landing: string, change: Change<'add-destination'>): Destination => ({
  recipient: { kind: 'person' },
  id: landing,
  channel: change.channel,
  address: change.address,
  minLevel: change.minLevel,
  builtin: false,
  blockedSince: null,
  state: 'enabled',
})

/** The destinations as the pane shows them. One being added stands under its landing until the server names it. */
export function destinationsOf(state: State): readonly Destination[] {
  let list = state.destinations.value?.destinations ?? []
  for (const [landing, change] of pendingWrites(state)) {
    if (change.kind === 'remove-destination') list = list.filter(known => known.id !== change.id)
    if (change.kind === 'change-destination') list = list.map(known => changed(known, change))
    if (change.kind === 'add-destination') list = [...list, adding(landing, change)]
  }
  return list
}

export const latestAddOf = (state: State): Attachment | undefined =>
  Object.entries(state.attachments).findLast(([landing]) =>
    landing.startsWith(`["${ADDING}",`),
  )?.[1]

export const channelsOf = (state: State): readonly NotificationChannelBody[] =>
  state.destinations.value?.channels ?? []
