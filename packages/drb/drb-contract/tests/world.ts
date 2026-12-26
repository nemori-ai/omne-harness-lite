import {
  DRB_KIND,
  NO_CONTRIBUTION,
  type Contribution,
  type Drb,
  type DrbId,
  type Instant,
  type Leaf,
  type MemberId,
  type ResourceRef,
  type TenantId,
} from '../src/index.ts'

export const AT = '2026-11-30T09:00:00.000Z' as Instant
export const TENANT = 'tenant-1' as TenantId
export const PERSON = { kind: 'person', principal: 'p1' } as const
export const OPEN = { state: 'open', sleep: 'awake' } as const
export const RELEASED = { state: 'released', at: AT, by: PERSON } as const
export const DELETED = { state: 'deleted', at: AT, by: PERSON } as const

export const id = (name: string) => `drb_${name.padStart(8, '0')}` as DrbId
export const inner = (name: string): ResourceRef => ({ kind: DRB_KIND, identity: id(name) })
export const workspace = (name: string): ResourceRef => ({ kind: 'workspace', identity: name })
export const asset = (name: string, as: 'capability' | 'object'): ResourceRef => ({
  kind: 'asset',
  identity: name,
  scope: { as },
})
export const ROLE = { name: 'part', purpose: 'a part of it' }

export function drb(
  name: string,
  refs: readonly ResourceRef[] = [],
  life: Drb['life'] = OPEN,
): Drb {
  return {
    id: id(name),
    tenant: TENANT,
    definition: {
      revision: 1,
      title: name,
      purpose: '',
      scope: '',
      members: refs.map((ref, index) => ({
        id: `m${String(index + 1)}` as MemberId,
        ref,
        role: ROLE,
      })),
      sleep: { kind: 'never', reason: 'test' },
    },
    minted: refs.length,
    createdBy: PERSON,
    derivedFrom: null,
    life,
    createdAt: AT,
    updatedAt: AT,
  }
}

export const tenantOf = (...drbs: readonly Drb[]) => new Map(drbs.map(each => [each.id, each]))

/** What the kinds of these tests give a session: a workspace its guidance source, an asset used as a capability itself. */
export function contributionOf({ member }: Leaf): Contribution {
  const { kind, identity, scope } = member.ref
  if (kind === 'workspace')
    return {
      roots: [
        {
          directory: `/w/${identity}`,
          name: identity,
          writable: true,
          scope: { read: [`/w/${identity}`] },
        },
      ],
      layer: [{ key: `ws:${identity}`, source: identity }],
    }
  if (kind === 'asset' && (scope as { as?: string } | undefined)?.as === 'capability')
    return { roots: [], layer: [{ key: `asset:${identity}`, source: identity }] }
  return NO_CONTRIBUTION
}
