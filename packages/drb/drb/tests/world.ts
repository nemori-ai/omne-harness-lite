import type { Outcome } from '@omne-harness/drb-contract'
import {
  DRB_KIND,
  type Actor,
  type Asker,
  type DrbId,
  type Instant,
  type ResourceRef,
  type TenantId,
} from '@omne-harness/drb-contract'
import type { ResourceKind } from '@omne-harness/drb-contract'
import { createDrbServices, type DrbStore } from '../src/index.ts'
import {
  brokenKind,
  createMemoryStore,
  directoryKind,
  fakePorts,
  kindsOf,
  SESSION_SIDE,
  type MemoryStore,
} from '../src/testing/index.ts'

export const TENANT = 'tenant-1' as TenantId
export const ASKER: Asker = { tenant: TENANT, principal: 'principal-1' }
export const OTHER: Asker = { tenant: 'tenant-2' as TenantId, principal: 'principal-2' }
export const AGENT: Actor = { kind: 'agent', principal: 'p1', consumer: 'session-1' }
export const PERSON: Actor = { kind: 'person', principal: 'p1' }
export const dir = (path: string, scope?: string): ResourceRef => ({
  kind: 'workspace',
  identity: path,
  ...(scope === undefined ? {} : { scope: { path: scope } }),
})
export const inner = (id: DrbId): ResourceRef => ({ kind: DRB_KIND, identity: id })
export const role = (name: string) => ({ name, purpose: `the ${name}` })

/** The services over a memory store, a kind of directories, a kind that throws, and every port as a double. */
export function world(
  hidden: readonly string[] = ['/hidden'],
  extra: Readonly<{
    /** Answers of the repository the services see in place of the memory store's own. */
    over?: (real: MemoryStore) => Partial<DrbStore>
    kinds?: Readonly<Record<string, ResourceKind>>
  }> = {},
) {
  const store = createMemoryStore()
  const ports = fakePorts()
  let minted = 0
  let minute = 0
  const services = createDrbServices({
    store: { ...store, ...extra.over?.(store) },
    kinds: kindsOf({
      workspace: directoryKind(new Set(hidden)),
      broken: brokenKind,
      ...extra.kinds,
    }),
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
  async function make(
    title: string,
    members: readonly (readonly [string, ResourceRef])[],
    request = title,
  ) {
    const made = await services.manage.create(ASKER, AGENT, {
      title,
      purpose: `for ${title}`,
      scope: '',
      members: members.map(([name, ref]) => ({ ref, role: role(name) })),
      request,
    })
    return valueOf(made).drb.id
  }
  /** What the row does after every commit: hands the outbox over in order; an item DRB settles itself is handed when it says done, and `source-closed` of a DRB waits for its `unsubscribe-members`. */
  async function drain(): Promise<string[]> {
    const pending = await services.outbox.pending(TENANT)
    if (pending.kind !== 'read') throw new Error('the outbox cannot be read')
    const held = new Set<string>()
    const handed: string[] = []
    for (const item of pending.value) {
      if (item.kind === 'source-closed' && held.has(item.drb)) continue
      const own =
        item.kind === 'subscriptions' ||
        item.kind === 'unsubscribe-members' ||
        item.kind === 'select'
      if (own && (await services.outbox.settle(TENANT, item)).kind !== 'done') {
        if (item.kind === 'unsubscribe-members') held.add(item.drb)
        continue
      }
      await services.outbox.handed(TENANT, item.id)
      handed.push(item.id)
    }
    return handed
  }
  return { store, ports, services, make, drain }
}

export const follow = (consumer: string, drb: DrbId, member: string | null = null) =>
  ({ recipient: { kind: 'session', consumer }, drb, member }) as const

export function valueOf<T>(outcome: Outcome<T>): T {
  if (outcome.kind !== 'done') throw new Error(`not done: ${JSON.stringify(outcome)}`)
  return outcome.value
}
export const codeOf = (outcome: Outcome<unknown>) =>
  outcome.kind === 'refused' ? outcome.refusal.code : outcome.kind
