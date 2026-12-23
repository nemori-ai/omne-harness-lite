import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import {
  admit,
  drbIdSchema,
  tenantIdSchema,
  type DrbServices,
  type MemberPath,
  type Selection,
  type TenantId as DrbTenantId,
} from '@omne-harness/drb-contract'
import { drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { DrbTargetCheck, DrbTargets } from '@omne-harness/session-access'
import { filesReachSchema, type DrbRoot, type FilesReach } from '@omne-harness/session-adapters'
import type { DrbDirectoryTargets } from '@omne-harness/session-adapters/cordis'
import type { AttachedWorkspace, DurableEvidence } from '@omne-harness/session-contract'
import { z } from 'zod'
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

const workspaceSource = z.object({
  kind: z.literal('workspace'),
  workspace: z.string().min(1),
  instance: z.string().min(1),
})

/** The roots the workspace kind gave, in the order of the members, each with the workspace the same member named. */
export function attachedBy({ roots, layer }: Pick<Usable, 'roots' | 'layer'>): AttachedWorkspace[] {
  return roots.flatMap(({ from, directory, scope }) => {
    const member = pathText(from)
    const named = layer.find(each => pathText(each.from) === member)
    const source = workspaceSource.safeParse(named?.source)
    if (!source.success) return []
    const { workspace, instance } = source.data
    const write = reachOf(scope)?.write
    const writable = write === undefined || write.length > 0
    return [{ workspace, instance, name: nameOfDirectory(directory), writable }]
  })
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
            attached: attachedBy(read.selection),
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
      const { roots, unread } = read.selection
      if (unread.length > 0)
        return {
          kind: 'unavailable',
          diagnostic: `DRB members that did not answer what they give: ${unread.map(pathText).join(', ')}`,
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

export function drbDirectoryTargets(ctx: Context): DrbDirectoryTargets<unknown> {
  return drbDirectoryTargetsOf(servicesOf(ctx))
}
