import assert from 'node:assert/strict'
import {
  DRB_KIND,
  type Actor,
  type DrbId,
  type Instant,
  type MemberId,
  type Naming,
  type ResourceRef,
  type TenantId,
} from '@omne-harness/drb-contract'
import type { DrbStore, StoreAnswer, StoreRead } from '../store.ts'
import type { CloseCommand } from '../transactions/close.ts'
import type { CreateCommand } from '../transactions/manage.ts'
import type { AdoptedSelection } from '../txn.ts'

export type StoreCase = Readonly<{
  name: string
  run(create: () => Promise<DrbStore>): Promise<void>
}>

export const T1 = 'tenant-1' as TenantId
export const T2 = 'tenant-2' as TenantId
export const BY: Actor = { kind: 'agent', principal: 'p1', consumer: 'session-1' }
export const PERSON: Actor = { kind: 'person', principal: 'p1' }
export const at = (minute: number) =>
  `2026-11-30T09:${String(minute).padStart(2, '0')}:00.000Z` as Instant
export const id = (name: string) => `drb_${name.padStart(8, '0')}` as DrbId
export const m = (n: number) => `m${String(n)}` as MemberId
export const dir = (path: string): ResourceRef => ({ kind: 'workspace', identity: path })
export const inner = (name: string): ResourceRef => ({ kind: DRB_KIND, identity: id(name) })
export const ROLE = { name: 'part', purpose: '' }

export function committed<T>(answer: StoreAnswer<T>): T {
  assert.equal(answer.kind, 'committed')
  return (answer as Extract<StoreAnswer<T>, { kind: 'committed' }>).value
}
export function value<T>(read: StoreRead<T>): T {
  assert.equal(read.kind, 'read')
  return (read as Extract<StoreRead<T>, { kind: 'read' }>).value
}

export const creation = (
  name: string,
  refs: readonly ResourceRef[] = [],
  more: Partial<Omit<CreateCommand, keyof Naming>> & Readonly<{ title?: string }> = {},
): CreateCommand => ({
  id: id(name),
  tenant: T1,
  title: `Title ${name}`,
  purpose: `for ${name}`,
  scope: '',
  members: refs.map(ref => ({ ref, role: ROLE })),
  sleep: { kind: 'never', reason: 'test' },
  derivedFrom: null,
  by: BY,
  at: at(1),
  request: `req-${name}`,
  intent: `intent-${name}`,
  ...more,
})
export const closing = (name: string, more: Partial<CloseCommand> = {}): CloseCommand => ({
  action: 'release',
  id: id(name),
  confirmed: 'basis',
  current: 'basis',
  seenSeq: 1,
  unsettled: [],
  by: PERSON,
  at: at(9),
  ...more,
})
export const operation = (name: string, request: string | null, intent = 'i1', minute = 2) => ({
  drb: id(name),
  member: [m(1)],
  operation: 'write',
  request,
  intent,
  by: BY,
  at: at(minute),
})

export const adoption = (name: string, revision: number, source: string): AdoptedSelection => ({
  drb: id(name),
  revision,
  roots: [
    {
      directory: `/whole/${source}`,
      name: source,
      writable: true,
      scope: null,
      within: '/whole',
      from: [m(1)],
    },
  ],
  layer: [{ key: `workspace:${source}`, source: { kind: 'workspace', at: source }, from: [m(1)] }],
  lacking: [{ from: [m(2), m(1)], name: 'docs', reason: 'its disk is away' }],
})

/** Every DRB in use, read page after page. */
export async function idsInUse(store: DrbStore, tenant: TenantId): Promise<readonly DrbId[]> {
  const ids: DrbId[] = []
  for (;;) {
    const page = value(await store.inUse(tenant, ids.at(-1) ?? null))
    if (page.length === 0) return ids
    ids.push(...page.map(each => each.id))
  }
}
