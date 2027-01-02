import type { Asker, Json, ResourceRef, Role, TenantId } from '@omne-harness/drb-contract'
import {
  instanceId,
  loadBasis,
  type InstanceId,
  type Read,
  type Verification,
} from '@omne-harness/workspace-contract'
import {
  createWorkspaceKind,
  type ConventionBrought,
  type FileReach,
  type PlaceInInstance,
} from '@omne-harness/workspace-drb'

export const ASKER: Asker = { tenant: 'tenant-1' as TenantId, principal: 'p1' }
export const ROLE: Role = { name: 'drafts', purpose: 'the drafts' }
export const INSTANCE = 'wsi_0123456789abcdefghjkmnpqrs'
export const OTHER_INSTANCE = 'wsi_zzzzzzzzzzzzzzzzzzzzzzzzzz'
export const ROOT = '/home/w/site'

export const member = (scope?: Json, identity = 'ws-1'): ResourceRef => ({
  kind: 'workspace',
  identity,
  ...(scope === undefined ? {} : { scope }),
})

const attachable = (directory: string, copiedFrom?: readonly string[]): Verification => {
  const instance = instanceId(INSTANCE)
  if (instance === null) throw new TypeError('the fixture instance is an instance id')
  return {
    kind: 'attachable',
    directory,
    ...(copiedFrom === undefined ? {} : { copiedFrom }),
    attachment: { instance, basis: loadBasis('b1') },
    evidence: { owner: 'workspace', record: 'r1', revision: '1', digest: 'd1' },
  }
}

/** The workspace ports as doubles: each answer is set by the test, and every question is kept. */
export function workspaceWorld(options: Readonly<{ now?: () => string }> = {}) {
  const asked: Readonly<{ workspace: string; instance: InstanceId }>[] = []
  const reached: string[] = []
  const instances: string[] = []
  let verification: Verification | Error = attachable(ROOT)
  let reach: Read<FileReach> | Error = { kind: 'read', value: { read: ROOT, write: ROOT } }
  const links = new Map<string, string | null>()
  const standing = new Map<string, string>()
  const broughtTo: unknown[] = []
  let gives: ConventionBrought | null | Error = null
  const looked: string[] = []
  const places = new Map<string, PlaceInInstance>()
  let away: string | null = null
  const kind = createWorkspaceKind({
    async locate(_asker, path) {
      looked.push(path)
      if (away !== null) return { kind: 'unavailable', diagnostic: away }
      return { kind: 'read', value: places.get(path) ?? null }
    },
    async verify(_asker, at) {
      asked.push(at)
      if (verification instanceof Error) throw verification
      return verification
    },
    async place(_asker, root, instance) {
      reached.push(root)
      instances.push(instance)
      if (reach instanceof Error) throw reach
      if (reach.kind !== 'read') return reach
      const leads = links.get(root)
      return leads === undefined
        ? { kind: 'read', value: { directory: standing.get(root) ?? root, files: reach.value } }
        : { kind: 'linked', leads }
    },
    async brought(_asker, at, directory) {
      broughtTo.push([at, directory])
      if (gives instanceof Error) throw gives
      return gives
    },
    now: options.now ?? (() => '2026-11-30T10:00:00.000Z'),
  })
  return {
    kind,
    looked,
    places,
    goesAway(diagnostic: string) {
      away = diagnostic
    },
    asked,
    reached,
    instances,
    verifies(next: Verification | Error) {
      verification = next
    },
    reaches(next: Read<FileReach> | Error) {
      reach = next
    },
    /** Where a directory is as the disk writes it. */
    stands(written: string, really: string) {
      standing.set(written, really)
    },
    brings(next: ConventionBrought | null | Error) {
      gives = next
    },
    broughtTo,
    links,
    attachable,
  }
}
