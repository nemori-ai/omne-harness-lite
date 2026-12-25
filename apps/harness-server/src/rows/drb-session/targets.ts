import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import {
  admit,
  drbIdSchema,
  readsOnly,
  tenantIdSchema,
  type DrbServices,
  type Given,
  type GivenMark,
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
import type { DrbDirectoryTargets, SinceLastStep } from '@omne-harness/session-adapters/cordis'
import type { DurableEvidence } from '@omne-harness/session-contract'
import {
  workspaceMemberTarget,
  WORKSPACE_KIND,
  type WorkspaceMemberTarget,
} from '@omne-harness/workspace-drb'
import { carriedOn, withheld } from './held.ts'
import { directoriesOf, pathText } from './places.ts'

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

type Marks =
  | Readonly<{ kind: 'read'; marks: readonly GivenMark[] }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** Every mark a session has met: those it carries, and those of the DRBs it went through and the one it selects. */
async function marksOf(
  services: Selections | undefined,
  { principal, tenant: at }: Pick<Asked, 'principal' | 'tenant'>,
  drb: string | null,
  { carried, passed }: Pick<SinceLastStep, 'carried' | 'passed'>,
): Promise<Marks> {
  if (services === undefined)
    return { kind: 'unavailable', diagnostic: 'the DRB provider is not installed' }
  const tenant = drbTenantOf(at)
  if (tenant === null) return { kind: 'unavailable', diagnostic: 'the tenant has no DRB name' }
  const drbs = [...new Set([...passed, ...(drb === null ? [] : [drb])])].flatMap(each => {
    const id = drbIdSchema.safeParse(each)
    return id.success ? [id.data] : []
  })
  const answer = await services.selection.marks(
    { tenant, principal },
    drbs,
    carried.map(({ mark }) => mark),
  )
  if (answer.kind === 'done') return { kind: 'read', marks: answer.value }
  const why = answer.kind === 'basis-unavailable' ? answer.reason : 'DRB did not know'
  return { kind: 'unavailable', diagnostic: `the marks for reading only cannot be told: ${why}` }
}

function standingOf(gave: Given): AttachedNow['standing'] {
  switch (gave.state) {
    case 'unread':
      return { state: 'unread', reason: 'no-answer' }
    case 'given': {
      const [root] = gave.roots
      if (root !== undefined) return { state: 'usable', directory: root.directory }
      return { state: 'unusable', reason: 'gives-nothing' }
    }
    default:
      return { state: 'unusable', reason: 'gives-nothing' }
  }
}

const samePlace = (a: WorkspaceMemberTarget, b: WorkspaceMemberTarget | null): boolean =>
  a.workspace === b?.workspace && a.instance === b.instance && a.directory === b.directory

const workspacesOf = (members: Usable['members']) =>
  members.map(({ ref }) => (ref.kind === WORKSPACE_KIND ? workspaceMemberTarget(ref) : null))

/** Every workspace a DRB has attached, in the order of its members, each with the name its kind gives, or its role while it gives none. One that gives nothing now keeps its place, and a place marked for reading only by one member is so for all. */
export function attachedBy({ members }: Pick<Usable, 'members'>): AttachedNow[] {
  const targets = workspacesOf(members)
  return members.flatMap(({ role, gave }, index): AttachedNow[] => {
    const target = targets[index]
    if (target === null || target === undefined) return []
    if (targets.findIndex(each => samePlace(target, each)) < index) return []
    const { workspace, instance, directory: subdirectory } = target
    const root = gave.state === 'given' ? gave.roots[0] : undefined
    const marked = members.some(
      ({ ref }, at) => samePlace(target, targets[at] ?? null) && readsOnly(ref),
    )
    return [
      {
        workspace: {
          workspace,
          instance,
          ...(subdirectory === null ? {} : { subdirectory }),
          name: root?.name ?? role.name,
          writable: !marked && (root?.writable ?? true),
          ...(gave.state === 'unread' ? { unread: true as const } : {}),
        },
        standing: standingOf(gave),
      },
    ]
  })
}

function silentBy(members: Usable['members']): SilentMember[] {
  const targets = workspacesOf(members)
  const isShown = (index: number) => {
    const target = targets[index]
    return target != null && targets.findIndex(each => samePlace(target, each)) === index
  }
  return members
    .filter(({ gave }, index) => gave.state === 'unread' && !isShown(index))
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
          const { revision, members } = read.selection
          const main = members.find(member => member.directory === true)?.gave
          return {
            kind: 'selectable',
            selected: { drb: input.drb, basis: `in-use@${String(revision)}` },
            basis: drbEvidence(input.drb, revision),
            directory: main?.state === 'given' ? (main.roots[0]?.directory ?? null) : null,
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

/** DRB's answer in the words of the step that settles a session's working directory. */
export function drbDirectoryTargetsOf(
  services: () => Selections | undefined,
): DrbDirectoryTargets<unknown> {
  return {
    async places(input) {
      const read = await selectionOf(services(), input)
      if (read.kind === 'unavailable') return read
      if (read.kind === 'unusable') return { kind: 'refused', reason: read.reason }
      return { kind: 'usable', ...directoriesOf(read.selection, input.before) }
    },
    async withhold({ principal, tenant, drb, since, standing }) {
      const found = await marksOf(services(), { principal, tenant }, drb, since)
      if (found.kind === 'unavailable') return found
      const carried = carriedOn(found.marks, since, drb, standing?.writes ?? [])
      return {
        kind: 'settled',
        carried,
        standing: standing === null ? null : withheld(standing, carried, drb),
      }
    },
  }
}

/** What a DRB comes to by itself, for an operation done through it with no session around it: its own marks are taken out. */
export async function ownDirectories(
  ctx: Context,
  input: Omit<Parameters<DrbDirectoryTargets<unknown>['places']>[0], 'before'>,
): ReturnType<DrbDirectoryTargets<unknown>['places']> {
  const targets = drbDirectoryTargets(ctx)
  const stood = await targets.places({ ...input, before: [] })
  if (stood.kind !== 'usable') return stood
  const { places, files } = stood
  const since = { carried: [], passed: [], freed: [] }
  const settled = await targets.withhold({
    ...input,
    since,
    standing: { places, files, writes: [] },
  })
  return settled.kind === 'unavailable' ? settled : { ...stood, ...settled.standing }
}

const servicesOf = (ctx: Context) => () => ctx.get(drbKey) as DrbServices | undefined

export function drbTargets(ctx: Context): DrbTargets {
  return drbTargetsOf(servicesOf(ctx))
}

export const drbAttached = (ctx: Context, asked: Asked) => drbAttachedOf(servicesOf(ctx), asked)

export function drbDirectoryTargets(ctx: Context): DrbDirectoryTargets<unknown> {
  return drbDirectoryTargetsOf(servicesOf(ctx))
}
