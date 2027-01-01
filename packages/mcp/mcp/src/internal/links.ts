import type { JsonValue } from '@omne-harness/json-text'
import type { Access } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  subscriptionArgumentsText,
  type EndpointRef,
  type EventsConfig,
  type EventType,
  type McpPorts,
  type Millis,
  type PeerAccount,
  type SubscribeFailure,
} from '@omne-harness/mcp-contract'
import type {
  EventConsumer,
  EventRecords,
  SubscriptionKey,
} from '@omne-harness/mcp-contract/provider'
import type { SubscriptionsDependencies } from '../subscriptions.ts'
import type { AdmittedEndpoint } from './gate.ts'
import { admitForUse, type UseGate } from './guard.ts'
import { ask } from './port.ts'
import { createDeliveries } from './delivery.ts'
import { receive, type Ready, type ReceiverNotes } from './receiver.ts'
import { readAccountOf } from './settings.ts'
import { ensureOptionsOf, type ConnectionTable, type Ensured } from './table.ts'
import { tenantTextOf } from './text.ts'

type Receiver<P> = {
  access: Access<P>
  ref: EndpointRef
  connectBound: Millis | undefined
  readonly key: SubscriptionKey
  readonly stop: AbortController
  /** The gate judged the endpoint withdrawn since this receiver began on its registration. */
  withdrawn: boolean
  registration: Readonly<{ name: string | undefined }> | null
  touched: boolean
}

export type Prepared<P> = Readonly<{
  records: EventRecords
  bounds: EventsConfig
  access: Access<P>
  account: PeerAccount
  holding: SubscriptionKey['holding']
  connectBound: Millis | undefined
}>

export const UNKNOWN = { kind: 'unknown' } as const
const WITHDRAWN: Ready = { kind: 'ended', reason: 'unavailable' }

const keyText = (key: SubscriptionKey): string =>
  JSON.stringify([
    tenantTextOf(key.tenant),
    key.holding,
    JSON.stringify(key.account),
    key.name,
    key.arguments,
  ])

async function typesOf(store: McpPorts<unknown, unknown>['eventStore'], ensured: Ensured) {
  if (store === undefined) return fail(UNKNOWN)
  const read = await ask(() => store.read(ensured.catalogKey), fail('unavailable' as const))
  return 'failure' in read ? fail(UNKNOWN) : succeed(read.ok)
}

/** The event type of this name, the catalog taken first if it never was; a peer with no events has none to subscribe to. */
async function typeNamed(
  read: () => ReturnType<typeof typesOf>,
  publish: () => Promise<void>,
  name: string,
): Promise<Outcome<EventType, SubscribeFailure>> {
  let catalog = await read()
  if ('ok' in catalog && catalog.ok === 'absent') {
    await publish()
    catalog = await read()
  }
  if ('failure' in catalog) return catalog
  if (catalog.ok === 'absent' || !catalog.ok.declared)
    return fail({ kind: 'not-subscribable', reason: 'no-events' })
  const type = catalog.ok.types.find(each => each.name === name)
  return type === undefined
    ? fail({ kind: 'not-subscribable', reason: 'no-such-type' })
    : succeed(type)
}

async function ensureIn<P>(
  table: ConnectionTable<P>,
  admitted: AdmittedEndpoint,
  access: Access<P>,
  connectBound: Millis | undefined,
) {
  const ensured = await table.ensure(admitted, access, ensureOptionsOf(connectBound))
  if ('ok' in ensured) return ensured
  const { reason } = ensured.failure
  return fail(reason.kind === 'effect-unknown' ? UNKNOWN : reason)
}

const notOpened = (reason: string): Ready =>
  reason === 'not-available-to-you' || reason === 'blocked' ? WITHDRAWN : { kind: 'waiting' }

type Asking = Pick<Extract<Ready, { kind: 'ready' }>, 'refetch' | 'allowed'>

function openedOn(
  { catalogKey, wire }: Ensured,
  { account, name }: SubscriptionKey,
  catalog: Awaited<ReturnType<typeof typesOf>>,
  asking: Asking,
): Ready {
  if (JSON.stringify(catalogKey.account) !== JSON.stringify(account)) return WITHDRAWN
  const transport = wire()
  if ('failure' in transport || 'failure' in catalog) return { kind: 'waiting' }
  const type =
    catalog.ok === 'absent' ? undefined : catalog.ok.types.find(each => each.name === name)
  if (type === undefined) return { kind: 'ended', reason: 'type-gone' }
  return { kind: 'ready', transport: transport.ok, type, ...asking }
}

async function allowedFor<P, S>(gate: UseGate<P, S>, receiver: Receiver<P>) {
  if (receiver.withdrawn) return 'no' as const
  const now = await admitForUse(gate, receiver.access, receiver.ref)
  if ('ok' in now) return 'yes' as const
  const { kind } = now.failure
  return kind === 'not-available-to-you' || kind === 'blocked'
    ? ('no' as const)
    : ('unknown' as const)
}

type Readiness<P> = Readonly<{
  ensure(receiver: Receiver<P>): Promise<Outcome<Ensured, Readonly<{ kind: string }>>>
  typesIn(ensured: Ensured): ReturnType<typeof typesOf>
  refetch(ensured: Ensured, access: Access<P>): Promise<void>
  allowed(receiver: Receiver<P>): ReturnType<Asking['allowed']>
}>

/** Asks anew at each opening whether the subscription may go on; one judged withdrawn, before or meanwhile, ends. */
function readiness<P>(asked: Readiness<P>) {
  async function opened(receiver: Receiver<P>): Promise<Ready> {
    const ensured = await asked.ensure(receiver)
    if ('failure' in ensured) return notOpened(ensured.failure.kind)
    return openedOn(ensured.ok, receiver.key, await asked.typesIn(ensured.ok), {
      refetch: () => asked.refetch(ensured.ok, receiver.access),
      allowed: () => asked.allowed(receiver),
    })
  }
  return async (receiver: Receiver<P>): Promise<Ready> => {
    const found = receiver.withdrawn ? WITHDRAWN : await opened(receiver)
    return receiver.withdrawn ? WITHDRAWN : found
  }
}

type Withdrawn = [tenant: SubscriptionKey['tenant'], holding: SubscriptionKey['holding']]

function markWithdrawn<P>(receivers: Iterable<Receiver<P>>, ...[tenant, holding]: Withdrawn): void {
  const text = tenantTextOf(tenant)
  for (const receiver of receivers)
    if (receiver.key.holding === holding && tenantTextOf(receiver.key.tenant) === text)
      receiver.withdrawn = true
}

const notesOf = <P>(receiver: Receiver<P>): ReceiverNotes => ({
  withdrawn: () => receiver.withdrawn,
  standing({ registration: name }) {
    const before = receiver.registration
    if (before !== null && before.name !== name) receiver.withdrawn = false
    receiver.registration = { name }
  },
  takeTouch() {
    const { touched } = receiver
    receiver.touched = false
    return touched
  },
})

/** Whether the tenant's events are this process's to receive: a consumer that cannot say is taken as saying no. */
const receivesFor = (consumer: EventConsumer | undefined, tenant: SubscriptionKey['tenant']) =>
  consumer?.receives === undefined
    ? true
    : Promise.resolve()
        .then(() => consumer.receives?.(tenant) ?? true)
        .catch(() => false)

const keyOf = <P>(prepared: Prepared<P>, name: string, args: JsonValue): SubscriptionKey => ({
  tenant: prepared.access.tenant,
  holding: prepared.holding,
  account: prepared.account,
  name,
  arguments: subscriptionArgumentsText(args),
})

/** How a subscription reaches its peer: the endpoint admitted for the person, its connection, its event type, its receiver. */
export function createSubscriptionLinks<P, S>(deps: SubscriptionsDependencies<P, S>) {
  const { ports, config, table, clock, changes, eventTypes, pause, timer } = deps
  const gate: UseGate<P, S> = { ports, table }
  const receivers = new Map<string, Receiver<P>>()
  const deliveries = createDeliveries(ports.eventConsumer, pause)
  let closed = false

  async function prepare(access: Access<P>, ref: EndpointRef, connectBound?: Millis) {
    const records = ports.eventRecords
    const bounds = config.events
    if (records === undefined || bounds === undefined || closed) return fail(UNKNOWN)
    const admitted = await admitForUse(gate, access, ref)
    if ('failure' in admitted) return admitted
    const account = readAccountOf(admitted.ok)
    if ('failure' in account) return account
    const prepared: Prepared<P> = {
      records,
      bounds,
      access,
      account: account.ok,
      holding: admitted.ok.ref.holding,
      connectBound,
    }
    return succeed({ prepared, admitted: admitted.ok })
  }

  const typesIn = (ensured: Ensured) => typesOf(ports.eventStore, ensured)

  const ensureOn = (admitted: AdmittedEndpoint, access: Access<P>, bound: Millis | undefined) =>
    ensureIn(table, admitted, access, bound)
  const ensuredFor = async (receiver: Receiver<P>) => {
    const admitted = await admitForUse(gate, receiver.access, receiver.ref)
    return 'failure' in admitted
      ? admitted
      : ensureOn(admitted.ok, receiver.access, receiver.connectBound)
  }

  async function typeFor(prepared: Prepared<P>, admitted: AdmittedEndpoint, name: string) {
    const ensured = await ensureOn(admitted, prepared.access, prepared.connectBound)
    if ('failure' in ensured) return ensured
    const publish = () => eventTypes.publish(ensured.ok, prepared.access)
    return typeNamed(() => typesIn(ensured.ok), publish, name)
  }

  const ready = readiness<P>({
    ensure: ensuredFor,
    typesIn,
    refetch: (ensured, access) => eventTypes.publish(ensured, access),
    allowed: receiver => allowedFor(gate, receiver),
  })

  /** A standing subscription is received by the process that receives its tenant's events, from its next touch there. */
  function resume(...touch: Parameters<typeof begin>): Promise<void> {
    const mine = receivesFor(ports.eventConsumer, touch[2].tenant)
    if (mine === true) return begin(...touch)
    return mine.then(yes => (yes && !closed ? begin(...touch) : undefined))
  }

  function begin(
    prepared: Prepared<P>,
    ref: EndpointRef,
    key: SubscriptionKey,
    fresh: boolean,
  ): Promise<void> {
    const text = keyText(key)
    const running = receivers.get(text)
    if (running !== undefined) {
      running.access = prepared.access
      running.ref = ref
      running.connectBound = prepared.connectBound ?? running.connectBound
      running.touched = true
      return Promise.resolve()
    }
    let started = (): void => undefined
    const establishing = new Promise<void>(resolve => {
      started = resolve
    })
    const receiver: Receiver<P> = {
      access: prepared.access,
      ref,
      connectBound: prepared.connectBound,
      key,
      stop: new AbortController(),
      withdrawn: false,
      registration: null,
      touched: false,
    }
    receivers.set(text, receiver)
    const deliver = () => nudge(prepared, key)
    deliver()
    const work = receive({
      key,
      records: prepared.records,
      bounds: prepared.bounds,
      clock,
      pause,
      timer,
      signal: receiver.stop.signal,
      fresh,
      ready: () => ready(receiver),
      notes: notesOf(receiver),
      changed: () => changes.changed(key.tenant, 'events'),
      deliver,
      started: () => started(),
    })
      .catch(() => undefined)
      .finally(() => {
        started()
        if (receivers.get(text) === receiver) receivers.delete(text)
      })
    table.runtime.scope.spawn(work)
    return establishing
  }

  function stopReceiving(key: SubscriptionKey): void {
    const text = keyText(key)
    receivers.get(text)?.stop.abort()
    receivers.delete(text)
    deliveries.forget(text)
  }

  function nudge(prepared: Prepared<P>, key: SubscriptionKey): void {
    deliveries.nudge(keyText(key), key, prepared.records, prepared.bounds.backoffCapMs)
  }

  function deliverTo(prepared: Prepared<P>, key: SubscriptionKey): void {
    const mine = receivesFor(ports.eventConsumer, key.tenant)
    if (mine === true) return nudge(prepared, key)
    void mine.then(yes => (yes ? nudge(prepared, key) : undefined))
  }

  function close(): void {
    closed = true
    deliveries.close()
    for (const receiver of receivers.values()) receiver.stop.abort()
    receivers.clear()
  }

  return {
    prepare,
    keyOf,
    typeFor,
    resume,
    stopReceiving,
    deliver: deliverTo,
    withdrawn: (...of: Withdrawn) => markWithdrawn(receivers.values(), ...of),
    close,
  }
}
