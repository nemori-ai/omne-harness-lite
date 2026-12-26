import type { AccessContribution, AnswerOf } from '@omne-harness/access-cordis-contract'
import { readJsonText, writeJsonText, type JsonLimits } from '@omne-harness/json-text'
import { createDrbServices } from '@omne-harness/drb'
import { createDrbContribution, type DrbFaces } from '@omne-harness/drb-access'
import {
  NO_CONTRIBUTION,
  type DrbId,
  type Instant,
  type ResourceKind,
  type TenantId,
} from '@omne-harness/drb-contract'
import { drbProtocol, type DrbProtocol } from '@omne-harness/drb-protocol'
import {
  createMemoryStore,
  directoryKind,
  fakePorts,
  kindsOf,
  SESSION_SIDE,
} from '@omne-harness/drb/testing'

const limits: JsonLimits = {
  maxBytes: 100_000,
  maxDepth: 50,
  maxItems: 10_000,
  maxMembers: 100,
  maxStringLength: 10_000,
  maxNumberLength: 100,
}

const tenantText = (account: string) =>
  JSON.stringify({ organization: 'org_00000000000000000000000000', account })
export const TENANT = tenantText('acc_00000000000000000000000000')
export const OTHER = tenantText('acc_00000000000000000000000001')
export const PERSON = 'person-1'

export type Operations = DrbProtocol['operations']
export type Name = keyof Operations
type Handlers = AccessContribution<DrbProtocol>['operations']

function tree(value: unknown) {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new Error('sample is not JSON')
  return read.value
}

/** Reads a wire sample by the codec of the operation, as the entry does before it calls a handler. */
export function bodyOf(name: Name, sample: unknown) {
  const read = drbProtocol.operations[name].body.read(tree(sample), limits)
  if (!read.ok) throw new Error(`${name} sample did not read`)
  return read.value as never
}

export function openOf(tenant: string) {
  const read = drbProtocol.observations.changed.open.read(tree({ tenant }), limits)
  if (!read.ok) throw new Error('open sample did not read')
  return read.value
}

/** Writes an answer by the codec of its outcome: an answer the protocol cannot carry fails here. */
function wire<K extends Name>(name: K, answer: AnswerOf<Operations[K]>) {
  if (!('body' in answer)) return { outcome: answer.outcome }
  const codec = (drbProtocol.operations[name].outcomes as Record<string, unknown>)[
    answer.outcome
  ] as { write(value: unknown, limits: JsonLimits): { ok: boolean; value?: never } }
  const written = codec.write(answer.body, limits)
  if (!written.ok || written.value === undefined) throw new Error(`${answer.outcome} did not write`)
  return { outcome: answer.outcome, body: JSON.parse(writeJsonText(written.value)) as any }
}

export const dir = (identity: string) => ({ kind: 'workspace', identity })

export const CUT = '2026-11-30T09:00:00.000Z' as Instant
/** A kind that answers by revision 3: the member `live` is watched, `cut` cannot be told now and says what it last was, `plain` answers as revision 2 did. */
export const feedKind: ResourceKind = {
  title: 'Feed',
  reference: 'a feed by its name: {"kind":"feed","identity":"live"}',
  resolve: async ref => ({ state: 'found', title: ref.identity, describe: 'a feed' }),
  availability: async ref =>
    ref.identity === 'cut'
      ? { state: 'basis-unavailable', reason: 'cut off', lastKnown: { state: 'ready', at: CUT } }
      : { state: 'ready' },
  operations: async () => ({ state: 'unsupported', reason: 'a feed is only read' }),
  async changes(ref) {
    const legacy = {
      state: 'observable',
      source: 'feed.items',
      filter: { feed: ref.identity },
    } as const
    if (ref.identity === 'plain') return legacy
    const filter = { tag: { in: ['a', 'b'] } }
    return {
      ...legacy,
      subscriptions: [
        { type: 'item.added', scope: { kind: 'subject', equals: ref.identity } },
        { type: 'item.removed', filter },
      ],
      standing:
        ref.identity === 'cut'
          ? { state: 'interrupted', since: CUT, reason: 'cut off' }
          : { state: 'watching' },
    }
  },
  contributes: async () => NO_CONTRIBUTION,
  settle: async () => ({ state: 'done' }),
}
export const role = (name: string) => ({ name, purpose: `the ${name}` })

/** The real services of DRB over a memory store, a kind of directories and every port as a double, behind the plugin. */
export function world() {
  const store = createMemoryStore()
  const ports = fakePorts()
  let minted = 0
  let minute = 0
  const services = createDrbServices({
    store,
    kinds: kindsOf({ workspace: directoryKind(new Set(['/hidden'])), feed: feedKind }),
    ports: ports.ports,
    clock: {
      now: () => {
        minute += 1
        return `2026-11-30T10:${String(minute % 60).padStart(2, '0')}:00.000Z` as Instant
      },
    },
    mint: () => {
      minted += 1
      return `drb_${String(minted).padStart(8, '0')}` as DrbId
    },
    kindTimeoutMs: 200,
  })
  ports.follow((asker, consumer, to) => services.use.moved(asker, SESSION_SIDE, consumer, to))
  const listeners = new Set<(tenant: TenantId) => void>()
  const state = {
    login: 'ok' as 'ok' | 'denied' | 'basis-unavailable' | 'throws',
    faces: services as DrbFaces | undefined,
    feed: true,
    logins: [] as string[],
  }
  const feed = {
    listeners,
    subscribe(listener: (tenant: TenantId) => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    emit(tenant: string) {
      for (const listener of listeners) listener(tenant as TenantId)
    },
  }
  const contribution = createDrbContribution({
    principals: {
      async actingFor(_login, tenant) {
        state.logins.push(tenant)
        if (state.login === 'throws') throw new Error('identity is down')
        return state.login === 'ok' ? { ok: {} as never } : { refused: state.login }
      },
      callerOf: (_principal, tenant) => ({
        asker: { tenant: tenant as TenantId, principal: PERSON },
        person: PERSON,
      }),
    },
    sessions: { identityOf: (tenant, call) => `session of ${call} for ${tenant}` },
    faces: () => state.faces,
    changes: () => (state.feed ? feed : undefined),
  })
  const context = { principal: {}, messageId: 'm-1', signal: new AbortController().signal }
  async function call<K extends Name>(name: K, sample: unknown) {
    const handler = contribution.operations[name] as Handlers[K]
    return wire(name, await handler(context as never, bodyOf(name, sample)))
  }
  async function make(title = 'Spring', tenant = TENANT) {
    const made = await call('create', {
      tenant,
      title,
      purpose: `for ${title}`,
      scope: 'this year',
      members: [{ ref: dir('/drafts'), role: role('drafts') }],
      request: `make ${title}`,
    })
    if (made.outcome !== 'succeeded') throw new Error(`not made: ${JSON.stringify(made)}`)
    return made.body.drb.id as string
  }
  return { store, ports, services, state, feed, contribution, context, call, make }
}
