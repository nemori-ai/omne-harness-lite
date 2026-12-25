import { isDeepStrictEqual } from 'node:util'
import { workspaceCodec, type TenantId, type WorkspaceId } from '@omne-harness/legal-identity'
import type { RegistrationChange, ScopeRef } from '@omne-harness/runtime-context-contract'
import {
  selectedResource,
  workspaceGeneration,
  type SessionId,
  type SessionRevision,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { DrbRoot, FilesReach, WorkingDirectory } from '../working-directory-schema.ts'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  workspaceGuidanceDescriptor,
  type WorkspaceGuidance,
  type WorkspaceGuidanceScope,
} from '../workspace-guidance.ts'
import { heldBlock } from './context-records.ts'
import { workingDirectoryDescriptor } from './working-directory-block.ts'

/** Whether the selected instance can be worked in now, and how far file requests reach from it. */
export type WorkingDirectoryTargets<P> = Readonly<{
  check(
    input: Readonly<{ principal: P; tenant: TenantId; workspace: WorkspaceId; instance: string }>,
  ): Promise<
    | Readonly<{ kind: 'attachable'; directory: string; files: FilesReach; rootIdentity?: string }>
    | Readonly<{ kind: 'refused'; reason: string }>
    | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  >
}>

export type DrbDirectoryTargets<P> = Readonly<{
  roots(
    input: Readonly<{ principal: P; tenant: TenantId; drb: string }>,
  ): Promise<
    | Readonly<{ kind: 'usable'; roots: readonly DrbRoot[]; files: FilesReach }>
    | Readonly<{ kind: 'refused'; reason: string }>
    | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  >
}>

export type StepDirectoryInput<P> = Readonly<{
  principal: P
  tenant: TenantId
  session: SessionId
  scope: ScopeRef
  /** The session as the step finds it; `residents` and `contextScopes` are there whenever a step gives it. */
  snapshot: Pick<
    WorkSnapshot,
    'creation' | 'changes' | 'contextRecords' | 'workspaceVisit' | 'workspaceBackgroundVisits'
  > &
    Partial<Pick<WorkSnapshot, 'residents' | 'contextScopes' | 'revision'>>
}>

/** Refreshed: the block already holds the value, or the scope holds no such block. Registration: blocks to enter or leave it. */
export type StepDirectoryResult =
  | Readonly<{ kind: 'refreshed' }>
  | Readonly<{ kind: 'registration'; changes: readonly RegistrationChange[] }>
  | Readonly<{ kind: 'commit'; value: WorkingDirectory }>
  | Readonly<{ kind: 'guidance'; value: WorkspaceGuidance }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** The one place the working directory of a session and the blocks of its scope change: the action before a step. */
export type StepDirectory<P> = Readonly<{
  refresh(input: StepDirectoryInput<P>): Promise<StepDirectoryResult>
  inspectHistory?(
    input: Readonly<{ principal: P; tenant: TenantId }>,
    scopes: readonly WorkspaceGuidanceScope[],
  ): Promise<
    Outcome<
      readonly WorkspaceGuidanceScope[],
      { kind: 'denied' } | { kind: 'unavailable'; diagnostic: string }
    >
  >
  qualifyHistory?(
    input: Readonly<{ principal: P; tenant: TenantId }>,
    scopes: readonly WorkspaceGuidanceScope[],
  ): Promise<Outcome<void, { kind: 'denied' } | { kind: 'unavailable'; diagnostic: string }>>
}>

export type StepDirectoryPorts<P> = Readonly<{
  guidance?(
    input: StepDirectoryInput<P>,
    value: Extract<WorkingDirectory, { state: 'attached' }>,
    rootIdentity?: string,
  ): Promise<WorkspaceGuidance>
  defaultDirectory: string
  targets(): WorkingDirectoryTargets<P> | undefined
  drbTargets?(): DrbDirectoryTargets<P> | undefined
  settle?(input: StepDirectoryInput<P>): Promise<readonly RegistrationChange[]>
  recover(
    input: Readonly<{
      tenant: TenantId
      session: SessionId
      scope: ScopeRef
      at?: SessionRevision
    }>,
  ): Promise<Readonly<{ kind: 'ready' | 'absent' | 'unavailable' }>>
}>

type InForce = WorkingDirectory | Readonly<{ unavailable: string }>

const REFRESHED = Object.freeze({ kind: 'refreshed' })
// Without a workspace there is no root to keep file requests inside; once all were taken away, nothing is within reach.
const UNLIMITED: FilesReach = Object.freeze({})
const NOTHING: FilesReach = Object.freeze({ read: [], write: [] })
const down = (diagnostic: string): StepDirectoryResult => ({ kind: 'unavailable', diagnostic })

/** The directory of the step that begins on this snapshot: the selection, verified now. */
export async function directoryInForce<P>(
  ports: Verifying<P>,
  input: Pick<StepDirectoryInput<P>, 'principal' | 'tenant' | 'snapshot'>,
): Promise<InForce> {
  return (await verifiedDirectory(ports, input)).value
}

type Verifying<P> = Pick<StepDirectoryPorts<P>, 'defaultDirectory' | 'targets' | 'drbTargets'>

async function drbDirectory<P>(
  ports: Verifying<P>,
  input: Pick<StepDirectoryInput<P>, 'principal' | 'tenant'>,
  drb: string,
): Promise<InForce> {
  const targets = ports.drbTargets?.()
  if (targets === undefined) return { unavailable: 'the DRB owner is not installed' }
  const { principal, tenant } = input
  const answered = await targets.roots({ principal, tenant, drb })
  switch (answered.kind) {
    case 'usable': {
      const { roots, files } = answered
      const directory = roots[0]?.directory ?? ports.defaultDirectory
      return { state: 'drb', drb, roots, directory, files }
    }
    case 'refused':
      return { state: 'unusable', drb, reason: answered.reason }
    case 'unavailable':
      return { unavailable: answered.diagnostic }
  }
}

async function verifiedDirectory<P>(
  ports: Verifying<P>,
  input: Pick<StepDirectoryInput<P>, 'principal' | 'tenant' | 'snapshot'>,
): Promise<{ value: InForce; rootIdentity?: string | undefined }> {
  const selection = selectedResource(input.snapshot)
  if (selection.kind === 'none') {
    const files = selection.why === 'emptied' ? NOTHING : UNLIMITED
    return { value: { state: 'default', directory: ports.defaultDirectory, files } }
  }
  if (selection.kind === 'drb') return { value: await drbDirectory(ports, input, selection.drb) }
  const workspace = workspaceCodec.encode(selection.workspace)
  if (!workspace.ok)
    return { value: { unavailable: 'the selected workspace is not minted by its codec' } }
  const { instance } = selection.attachment
  const targets = ports.targets()
  if (targets === undefined)
    return { value: { unavailable: 'the workspace owner is not installed' } }
  const checked = await targets.check({
    principal: input.principal,
    tenant: input.tenant,
    workspace: selection.workspace,
    instance,
  })
  switch (checked.kind) {
    case 'attachable': {
      const generation = workspaceGeneration(input.snapshot)
      return {
        rootIdentity: checked.rootIdentity,
        value: {
          state: 'attached',
          workspace: workspace.value,
          ...(generation === '0' ? {} : { generation }),
          instance,
          directory: checked.directory,
          files: checked.files,
        },
      }
    }
    case 'refused':
      return {
        value: { state: 'unusable', workspace: workspace.value, instance, reason: checked.reason },
      }
    case 'unavailable':
      return { value: { unavailable: checked.diagnostic } }
  }
}

export function createStepDirectory<P>(
  ports: StepDirectoryPorts<P>,
): StepDirectory<P> & Required<Pick<StepDirectory<P>, 'qualifyHistory' | 'inspectHistory'>> {
  const inspectHistory: NonNullable<StepDirectory<P>['inspectHistory']> = async (input, scopes) => {
    if (scopes.length === 0) return succeed([])
    const targets = ports.targets()
    if (targets === undefined)
      return fail({
        kind: 'unavailable',
        diagnostic: 'the workspace owner is unavailable for history qualification',
      })
    const denied: WorkspaceGuidanceScope[] = []
    const checkedInstances = new Set<string>()
    for (const scope of scopes) {
      const key = JSON.stringify([scope.workspace, scope.instance])
      if (checkedInstances.has(key)) continue
      checkedInstances.add(key)
      const workspace = workspaceCodec.parse(scope.workspace)
      if (!workspace.ok) {
        denied.push(scope)
        continue
      }
      try {
        const checked = await targets.check({
          ...input,
          workspace: workspace.value,
          instance: scope.instance,
        })
        if (checked.kind === 'unavailable')
          return fail({
            kind: 'unavailable',
            diagnostic: 'workspace guidance history qualification is unknown',
          })
        if (checked.kind === 'refused' && checked.reason !== 'instance-unavailable')
          denied.push(scope)
      } catch {
        return fail({
          kind: 'unavailable',
          diagnostic: 'workspace guidance history qualification threw',
        })
      }
    }
    return succeed(denied)
  }
  return {
    inspectHistory,
    async qualifyHistory(input, scopes) {
      const inspected = await inspectHistory(input, scopes)
      return 'failure' in inspected
        ? inspected
        : inspected.ok.length > 0
          ? fail({ kind: 'denied' })
          : succeed(undefined)
    },
    async refresh(input) {
      try {
        const changes = (await ports.settle?.(input)) ?? []
        const { revision } = input.snapshot
        const recovered = await ports.recover({
          tenant: input.tenant,
          session: input.session,
          scope: input.scope,
          ...(revision === undefined ? {} : { at: revision }),
        })
        if (recovered.kind !== 'ready')
          return down(`the context scope of the session is ${recovered.kind}`)
        if (changes.length > 0) return { kind: 'registration', changes }
        const held = heldBlock(
          input.snapshot.contextRecords ?? [],
          input.scope,
          workingDirectoryDescriptor.key,
        )
        if (held.kind === 'not-held') return REFRESHED
        const { value, rootIdentity } = await verifiedDirectory(ports, input)
        if ('unavailable' in value) return down(value.unavailable)
        if (held.committed === null || !isDeepStrictEqual(held.committed.value, value))
          return { kind: 'commit', value }
        if (ports.guidance === undefined) return REFRESHED
        const guidance = heldBlock(
          input.snapshot.contextRecords ?? [],
          input.scope,
          workspaceGuidanceDescriptor.key,
        )
        if (guidance.kind === 'not-held') return REFRESHED
        const next: WorkspaceGuidance =
          value.state === 'attached'
            ? await ports.guidance(input, value, rootIdentity)
            : { state: 'inactive' }
        return isDeepStrictEqual(guidance.committed?.value, next)
          ? REFRESHED
          : { kind: 'guidance', value: next }
      } catch (cause) {
        return down(`the working directory refresh threw: ${String(cause)}`)
      }
    },
  }
}
