import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import {
  admit,
  drbIdSchema,
  tenantIdSchema,
  type DrbServices,
  type MemberPath,
  type SelectedMember,
  type Selection,
  type TenantId as DrbTenantId,
} from '@omne-harness/drb-contract'
import { drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type {
  AttachedNow,
  DrbTargetCheck,
  DrbTargets,
  ResourceSelectionReading,
  SilentMember,
} from '@omne-harness/session-access'
import { filesReachSchema, type DrbRoot, type FilesReach } from '@omne-harness/session-adapters'
import type { DrbDirectoryTargets } from '@omne-harness/session-adapters/cordis'
import type { DurableEvidence } from '@omne-harness/session-contract'
import { workspaceMemberTarget, WORKSPACE_KIND } from '@omne-harness/workspace-drb'
import { nameOfDirectory } from '../session-access/workspace-targets.ts'

type Selections = Pick<DrbServices, 'selection'>
type Usable = Extract<Selection, { state: 'usable' }>

const refusedReason = (standing: 'released' | 'absent'): string => {
  const admission = admit('work', standing)
  if (admission.kind !== 'refused') throw new Error(`DRB admits work on a ${standing} DRB`)
  return admission.refusal.reason
}
const RELEASED = refusedReason('released')
const NOT_FOUND = refusedReason('absent')

export function drbTenantOf(tenant: TenantId): DrbTenantId | null {
  const text = tenantCodec.encode(tenant)
  if (!text.ok) return null
  const parsed = tenantIdSchema.safeParse(text.value)
  return parsed.success ? parsed.data : null
}

/** What the selection of a DRB stands on: the DRB and the revision of its definition at the check. */
export function drbEvidence(drb: string, revision: number): DurableEvidence {
  const digest = createHash('sha256').update(JSON.stringify({ drb, revision })).digest('hex')
  return {
    owner: '@omne-harness/drb',
    record: `drb/${drb}`,
    revision: String(revision),
    digest: `sha256:${digest}`,
  }
}

const pathText = (path: MemberPath): string => path.join('/')

type Asked = Readonly<{ principal: unknown; tenant: TenantId; drb: string }>
type Read =
  | Readonly<{ kind: 'usable'; selection: Usable }>
  | Readonly<{ kind: 'unusable'; reason: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

async function selectionOf(services: Selections | undefined, asked: Asked): Promise<Read> {
  if (services === undefined)
    return { kind: 'unavailable', diagnostic: 'the DRB provider is not installed' }
  const id = drbIdSchema.safeParse(asked.drb)
  if (!id.success) return { kind: 'unusable', reason: NOT_FOUND }
  const tenant = drbTenantOf(asked.tenant)
  if (tenant === null) return { kind: 'unavailable', diagnostic: 'the tenant has no DRB name' }
  const answer = await services.selection.of({ tenant, principal: asked.principal }, id.data)
  switch (answer.kind) {
    case 'done':
      return answer.value.state === 'usable'
        ? { kind: 'usable', selection: answer.value }
        : { kind: 'unusable', reason: answer.value.reason }
    case 'refused':
      return { kind: 'unusable', reason: answer.refusal.reason }
    case 'basis-unavailable':
      return { kind: 'unavailable', diagnostic: answer.reason }
    case 'unknown':
      return { kind: 'unavailable', diagnostic: 'DRB did not know what the selection gives' }
  }
}

type Given = Readonly<{ directory: string; scope: unknown }>

function standingOf(
  gave: SelectedMember['gave'],
  root: Given | undefined,
): AttachedNow['standing'] {
  if (root !== undefined) return { state: 'usable', directory: root.directory }
  return gave === 'no-answer'
    ? { state: 'unread', reason: 'no-answer' }
    : { state: 'unusable', reason: 'gives-nothing' }
}

function distinctWorkspaces(members: Usable['members']) {
  const targets = members.map(({ ref }) =>
    ref.kind === WORKSPACE_KIND ? workspaceMemberTarget(ref) : null,
  )
  return targets.map((target, index) =>
    targets.findIndex(each => isDeepStrictEqual(each, target)) < index ? null : target,
  )
}

/** Every workspace a DRB has attached, in the order of its members, each named by its directory, or by its role while the directory is not known. One that gives nothing now keeps its place. */
export function attachedBy({ members, roots }: Pick<Usable, 'members' | 'roots'>): AttachedNow[] {
  const targets = distinctWorkspaces(members)
  return members.flatMap(({ from, role, gave }, index): AttachedNow[] => {
    const target = targets[index]
    if (target === null || target === undefined) return []
    const { workspace, instance, directory: subdirectory } = target
    const root = roots.find(each => pathText(each.from) === pathText(from))
    const givenBefore = gave === 'something' && root === undefined
    if (givenBefore) return []
    const write = root === undefined ? undefined : reachOf(root.scope)?.write
    return [
      {
        workspace: {
          workspace,
          instance,
          ...(subdirectory === null ? {} : { subdirectory }),
          name: root === undefined ? role.name : nameOfDirectory(root.directory),
          writable: write === undefined || write.length > 0,
          ...(gave === 'no-answer' ? { unread: true as const } : {}),
        },
        standing: standingOf(gave, root),
      },
    ]
  })
}

function silentBy(members: Usable['members']): SilentMember[] {
  const targets = distinctWorkspaces(members)
  return members
    .filter(({ gave }, index) => gave === 'no-answer' && targets[index] === null)
    .map(({ from, role }) => ({ member: pathText(from), name: role.name }))
}

export type AttachedReading = Pick<
  Extract<ResourceSelectionReading, { kind: 'read' }>,
  'attached' | 'silent'
>

export async function drbAttachedOf(
  services: () => Selections | undefined,
  asked: Asked,
): Promise<AttachedReading | undefined> {
  const read = await selectionOf(services(), asked)
  switch (read.kind) {
    case 'usable':
      return { attached: attachedBy(read.selection), silent: silentBy(read.selection.members) }
    case 'unusable':
      return { attached: [] }
    case 'unavailable':
      return undefined
  }
}

/** DRB's answer in the words of the check before a session selects it. */
export function drbTargetsOf(services: () => Selections | undefined): DrbTargets {
  return {
    async check(input): Promise<DrbTargetCheck> {
      const read = await selectionOf(services(), input)
      switch (read.kind) {
        case 'usable': {
          const { revision, roots } = read.selection
          return {
            kind: 'selectable',
            selected: { drb: input.drb, basis: `in-use@${String(revision)}` },
            basis: drbEvidence(input.drb, revision),
            directory: roots[0]?.directory ?? null,
            attached: attachedBy(read.selection).map(each => each.workspace),
          }
        }
        case 'unusable':
          if (read.reason === RELEASED) return { kind: 'refused', reason: 'not-in-use' }
          if (read.reason === NOT_FOUND) return { kind: 'refused', reason: 'not-permitted' }
          return { kind: 'unavailable' }
        case 'unavailable':
          return { kind: 'unavailable' }
      }
    },
  }
}

/** The reach of one root as its member gave it; null when the member gave no such shape. */
export function reachOf(scope: unknown): FilesReach | null {
  const parsed = filesReachSchema.safeParse(scope)
  return parsed.success ? parsed.data : null
}

type Side = 'read' | 'write'

function joinedSide(reaches: readonly FilesReach[], name: Side): readonly string[] | undefined {
  const joined: string[] = []
  for (const reach of reaches) {
    const given = reach[name]
    if (given === undefined) return undefined
    for (const root of typeof given === 'string' ? [given] : given)
      if (!joined.includes(root)) joined.push(root)
  }
  return joined
}

const excludedOf = (reaches: readonly FilesReach[], name: Side) =>
  reaches.flatMap(reach => reach.except?.[name] ?? [])

/** The reach of several roots together: a side some root leaves unlimited is unlimited; else the roots of that side in order, each once. What one of them leaves out of a side is out of it for all. */
export function joinedReach(reaches: readonly FilesReach[]): FilesReach {
  const read = joinedSide(reaches, 'read')
  const write = joinedSide(reaches, 'write')
  const except = { read: excludedOf(reaches, 'read'), write: excludedOf(reaches, 'write') }
  return {
    ...(read === undefined ? {} : { read }),
    ...(write === undefined ? {} : { write }),
    ...(except.read.length + except.write.length === 0 ? {} : { except }),
  }
}

/** DRB's answer in the words of the step that settles a session's working directory. */
export function drbDirectoryTargetsOf(
  services: () => Selections | undefined,
): DrbDirectoryTargets<unknown> {
  return {
    async roots(input) {
      const read = await selectionOf(services(), input)
      if (read.kind === 'unavailable') return read
      if (read.kind === 'unusable') return { kind: 'refused', reason: read.reason }
      const { roots, members } = read.selection
      const silent = members.filter(member => member.gave === 'no-answer')
      if (silent.length > 0)
        return {
          kind: 'unavailable',
          diagnostic: `DRB members that did not answer what they give: ${silent.map(({ from }) => pathText(from)).join(', ')}`,
        }
      const given: DrbRoot[] = []
      for (const root of roots) {
        const files = reachOf(root.scope)
        if (files === null)
          return {
            kind: 'unavailable',
            diagnostic: `the DRB member ${pathText(root.from)} gave a root whose reach is no file reach`,
          }
        given.push({ member: pathText(root.from), directory: root.directory, files })
      }
      return { kind: 'usable', roots: given, files: joinedReach(given.map(root => root.files)) }
    },
  }
}

const servicesOf = (ctx: Context) => () => ctx.get(drbKey) as DrbServices | undefined

export function drbTargets(ctx: Context): DrbTargets {
  return drbTargetsOf(servicesOf(ctx))
}

export const drbAttached = (ctx: Context, asked: Asked) => drbAttachedOf(servicesOf(ctx), asked)

export function drbDirectoryTargets(ctx: Context): DrbDirectoryTargets<unknown> {
  return drbDirectoryTargetsOf(servicesOf(ctx))
}
