import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import { workspaceCodec, type TenantId, type WorkspaceId } from '@omne-harness/legal-identity'
import type {
  AttachedWorkspace,
  DurableEvidence,
  SeenSelection,
} from '@omne-harness/session-contract'
import {
  commitCall,
  readCall,
  refused,
  UNAVAILABLE,
  type Admitted,
  type Answer,
  type Body,
} from './answers.ts'
import type { BackgroundCallPorts } from './background-calls.ts'
import { controlOperation } from './derivation.ts'
import type {
  AttachedNow,
  DrbTargetCheck,
  DrbTargets,
  ResourceSelectionReading,
  ResourceSelections,
  WorkspaceTargetCheck,
  WorkspaceTargets,
} from './ports.ts'

export type SelectResourcePorts = BackgroundCallPorts &
  Readonly<{
    workspaces: () => WorkspaceTargets | undefined
    drbs: () => DrbTargets | undefined
    selections: () => ResourceSelections | undefined
  }>

/** Taking the resource away is the person's own declaration: no owner of a resource stands behind it. */
const NO_RESOURCE: DurableEvidence = Object.freeze({
  owner: 'session-access',
  record: 'select-resource/none',
  revision: '1',
  digest: '0'.repeat(64),
})

const EMPTIED = Object.freeze({
  emptied: true,
  seen: Object.freeze({ kind: 'none', emptied: true }),
} as const)

const PERSON = Object.freeze({ who: 'person', session: 'this' } as const)

type Caller = Readonly<{ principal: Principal; tenant: TenantId }>
type Asked = NonNullable<Body<'select-resource'>['resource']>
type Attachable = Extract<WorkspaceTargetCheck, { kind: 'attachable' }>
export type CheckedWorkspace =
  | Exclude<WorkspaceTargetCheck, Attachable>
  | (Attachable & Readonly<{ workspace: WorkspaceId }>)

/** The instance as Workspace judges it now. A text that is no workspace identity is not permitted. */
export async function checkedWorkspace(
  workspaces: () => WorkspaceTargets | undefined,
  caller: Caller,
  asked: Readonly<{ workspace: string; instance: string }>,
): Promise<CheckedWorkspace> {
  const workspace = workspaceCodec.parse(asked.workspace)
  if (!workspace.ok) return { kind: 'refused', reason: 'not-permitted' }
  const targets = workspaces()
  if (targets === undefined) return { kind: 'unavailable' }
  try {
    const { principal, tenant } = caller
    const input = { principal, tenant, workspace: workspace.value, instance: asked.instance }
    const check = await targets.check(input)
    return check.kind === 'attachable' ? { ...check, workspace: workspace.value } : check
  } catch {
    return { kind: 'unavailable' }
  }
}

/** The DRB as its owner judges it now: the tenant's and in use, or why not. */
export async function checkedDrb(
  drbs: () => DrbTargets | undefined,
  caller: Caller,
  drb: string,
): Promise<DrbTargetCheck> {
  const targets = drbs()
  if (targets === undefined) return { kind: 'unavailable' }
  try {
    return await targets.check({ principal: caller.principal, tenant: caller.tenant, drb })
  } catch {
    return { kind: 'unavailable' }
  }
}

type Declared = Readonly<{
  value: WorkspaceId | null
  workspaceAttachment: Attachable['attachment'] | null
  drb?: Extract<DrbTargetCheck, { kind: 'selectable' }>['selected']
  attached: readonly AttachedWorkspace[]
  basis: DurableEvidence
  directory: string | null
}>
type Refused = Extract<WorkspaceTargetCheck | DrbTargetCheck, { kind: 'refused' }>
type Checked = Declared | Refused | Readonly<{ kind: 'unavailable' }>

/** What the selection declares once its owner verified it, and the directory it answers. */
async function declared(
  ports: SelectResourcePorts,
  caller: Caller,
  asked: Asked | null,
): Promise<Checked> {
  const none = { value: null, workspaceAttachment: null, attached: [] } as const
  if (asked === null) return { ...none, basis: NO_RESOURCE, directory: null }
  if (asked.kind === 'drb') {
    const target = await checkedDrb(ports.drbs, caller, asked.drb)
    if (target.kind !== 'selectable') return target
    const { selected, attached, basis, directory } = target
    return { ...none, drb: selected, attached, basis, directory }
  }
  const target = await checkedWorkspace(ports.workspaces, caller, asked)
  if (target.kind !== 'attachable') return target
  const { workspace, attachment, attached, basis, directory } = target
  return {
    value: workspace,
    workspaceAttachment: attachment,
    attached: [attached],
    basis,
    directory,
  }
}

async function freesOfUnattached(
  { selections }: Pick<SelectResourcePorts, 'selections'>,
  access: Admitted['access'],
  { resource, frees = [] }: Pick<Body<'select-resource'>, 'resource' | 'frees'>,
): Promise<readonly string[] | null> {
  if (frees.length === 0 || resource?.kind !== 'drb') return frees
  const read = await readCall(async () => selections()?.read(access))
  if (read === undefined || read === 'basis-unavailable' || read.kind !== 'read') return null
  const { selection, held = [] } = read
  if (selection.kind !== 'drb' || selection.drb !== resource.drb) return frees
  return frees.filter(mark => !held.some(each => each.attached && each.mark === mark))
}

type Seen = NonNullable<Body<'select-resource'>['seen']>

const seenOf = ({ resource, emptied }: Seen): SeenSelection =>
  resource === null ? { kind: 'none', emptied } : resource

// The target is verified before anything is committed; the control identity derives the operation.
export async function selectResource(
  ports: SelectResourcePorts,
  login: LoginIdentity,
  body: Body<'select-resource'>,
): Promise<Answer<'select-resource'>> {
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const { access, tenantText, faces } = admitted
  const caller = ports.factOf(access.principal)
  if (caller === undefined) return UNAVAILABLE
  const { controlId } = body
  const target = await declared(ports, access, body.resource)
  if ('kind' in target)
    return target.kind === 'unavailable'
      ? UNAVAILABLE
      : { outcome: 'invalid', body: { reason: target.reason } }
  const { directory, ...rest } = target
  const stays = body.resource === null && body.emptied === true ? EMPTIED : {}
  const seen = body.seen === undefined ? {} : { seen: seenOf(body.seen) }
  const marks = await freesOfUnattached(ports, access, body)
  if (marks === null) return UNAVAILABLE
  const frees = marks.length === 0 ? {} : { frees: marks.map(mark => ({ mark, allows: null })) }
  const declaration = {
    kind: 'workspace',
    ...rest,
    by: PERSON,
    ...seen,
    ...frees,
    ...stays,
  } as const
  const result = await commitCall(() =>
    faces.management.change({
      ...access,
      operation: controlOperation(caller.login, tenantText, access.session, controlId),
      declaration,
    }),
  )
  if (result === 'unknown') return { outcome: 'unknown' }
  if ('failure' in result)
    return result.failure.kind === 'changed'
      ? { outcome: 'conflict', body: {} }
      : refused('select-resource', result.failure)
  return { outcome: 'succeeded', body: { controlId, directory } }
}

export type ReadResourceSelectionPorts = Pick<SelectResourcePorts, 'admit'> &
  Readonly<{ selections: () => ResourceSelections | undefined }>

type Read = Extract<ResourceSelectionReading, { kind: 'read' }>
type Selected = Extract<Answer<'read-resource-selection'>, { outcome: 'succeeded' }>['body']

function placeOf(
  directory: Read['directory'],
): Pick<Selected, 'state' | 'directory' | 'roots' | 'reason'> {
  switch (directory.state) {
    case 'unusable':
      return { state: directory.state, directory: null, roots: [], reason: directory.reason }
    case 'unread':
      return { state: 'drb', directory: null, roots: [], reason: directory.reason }
    case 'drb': {
      const roots = directory.roots.map(({ member, directory }) => ({ member, directory }))
      const { state, reason } = directory
      return { state, directory: directory.directory, roots, reason }
    }
    default:
      return { state: directory.state, directory: directory.directory, roots: [], reason: null }
  }
}

function attachedText({ workspace: at, standing }: AttachedNow) {
  const { workspace, instance, name, writable, subdirectory = null } = at
  const now =
    standing.state === 'usable'
      ? { ...standing, reason: null }
      : { state: standing.state, directory: null, reason: standing.reason }
  return { workspace, instance, subdirectory, name, writable, ...now }
}

function resourceOf(selection: Read['selection']): Selected['resource'] {
  if (selection.kind === 'none') return null
  if (selection.kind === 'drb') return { kind: 'drb', drb: selection.drb }
  const text = workspaceCodec.encode(selection.workspace)
  if (!text.ok) throw new TypeError('the selected workspace is not a minted workspace')
  return { kind: 'workspace', workspace: text.value, instance: selection.attachment.instance }
}

/** The resource a session stands at, with the directory and state a step beginning now works in. */
export async function readResourceSelection(
  ports: ReadResourceSelectionPorts,
  login: LoginIdentity,
  body: Body<'read-resource-selection'>,
): Promise<Answer<'read-resource-selection'>> {
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const selections = ports.selections()
  if (selections === undefined) return UNAVAILABLE
  const read = await readCall(() => selections.read(admitted.access))
  if (read === 'basis-unavailable' || read.kind === 'unavailable') return UNAVAILABLE
  if (read.kind === 'refused') return refused('read-resource-selection', read.failure)
  const { selection, directory, attached, silent = [], held = [], unwritable, revision } = read
  const emptied = selection.kind === 'none' && selection.why === 'emptied'
  return {
    outcome: 'succeeded',
    body: {
      resource: resourceOf(selection),
      ...placeOf(directory),
      ...(emptied ? { emptied } : {}),
      ...(attached === undefined ? {} : { attached: attached.map(attachedText) }),
      ...(silent.length === 0 ? {} : { silent }),
      ...(held.length === 0
        ? {}
        : { held: held.map(each => ({ ...each, directories: [...each.directories] })) }),
      ...(unwritable === undefined ? {} : { unwritable }),
      revision,
    },
  }
}
