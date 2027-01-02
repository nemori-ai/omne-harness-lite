import { isDeepStrictEqual } from 'node:util'
import { workspaceCodec, type TenantId, type WorkspaceId } from '@omne-harness/legal-identity'
import type { RegistrationChange, ScopeRef } from '@omne-harness/runtime-context-contract'
import {
  selectedResource,
  type SessionId,
  type SessionRevision,
  type DeclarationChange,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type {
  CarriedMark,
  DrbPlace,
  FilesReach,
  Unanswered,
  WorkingDirectory,
} from '../working-directory-schema.ts'
import { workingDirectorySchema } from '../working-directory-schema.ts'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  workspaceGuidanceDescriptor,
  type WorkspaceGuidance,
  type WorkspaceGuidanceScope,
} from '../workspace-guidance.ts'
import { carrying, sinceLastStep, type SinceLastStep } from './carried-marks.ts'
import { heldBlock } from './context-records.ts'
import { sealedDirectory } from './sealed-place.ts'
import { workingDirectoryDescriptor } from './working-directory-block.ts'

/** Whether the selected instance can be worked in now, and how far file requests reach from it. */
export type WorkingDirectoryTargets<P> = Readonly<{
  check(
    input: Readonly<{ principal: P; tenant: TenantId; workspace: WorkspaceId; instance: string }>,
  ): Promise<
    | Readonly<{
        kind: 'attachable'
        directory: string
        files: FilesReach
        rootIdentity?: string
        rules?: 'everywhere'
      }>
    | Readonly<{ kind: 'refused'; reason: string }>
    | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  >
}>

export type DrbDirectories = Readonly<{
  places: readonly DrbPlace[]
  unanswered: readonly Unanswered[]
  files: FilesReach
}>

export type DrbDirectoryTargets<P> = Readonly<{
  places(
    input: Readonly<{ principal: P; tenant: TenantId; drb: string; before: readonly DrbPlace[] }>,
  ): Promise<
    | (Readonly<{ kind: 'usable' }> & DrbDirectories)
    | Readonly<{ kind: 'refused'; reason: string }>
    | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  >
  /** What the session may write once every mark it carries is taken out: the one place that is worked out. `standing`: what it could without them; null when it can use nothing. */
  withhold(
    input: Readonly<{
      principal: P
      tenant: TenantId
      drb: string | null
      since: Pick<SinceLastStep, 'carried' | 'passed' | 'moves'>
      standing: Standing | null
    }>,
  ): Promise<
    | Readonly<{ kind: 'settled'; carried: readonly CarriedMark[]; standing: Standing | null }>
    | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  >
}>

export type Standing = Readonly<{
  files: FilesReach
  places: readonly DrbPlace[]
  writes: readonly string[]
  unwritable?: string
}>

export type StepDirectoryInput<P> = Readonly<{
  principal: P
  tenant: TenantId
  session: SessionId
  scope: ScopeRef
  /** The session as the step finds it; what may be missing is there whenever a step gives it. */
  snapshot: Pick<
    WorkSnapshot,
    | 'creation'
    | 'changes'
    | 'contextRecords'
    | 'workspaceVisits'
    | 'workspaceVisit'
    | 'workspaceBackgroundVisits'
  > &
    Partial<
      Pick<
        WorkSnapshot,
        'residents' | 'definition' | 'relation' | 'contextScopes' | 'revision' | 'revisions' | 'run'
      >
    >
}>

/** Refreshed: the block already holds the value, or the scope holds no such block. Registration: blocks to enter or leave it. */
export type StepDirectoryResult =
  | Readonly<{ kind: 'refreshed' }>
  | Readonly<{ kind: 'registration'; changes: readonly RegistrationChange[] }>
  | Readonly<{ kind: 'commit'; value: WorkingDirectory }>
  | Readonly<{ kind: 'guidance'; value: WorkspaceGuidance }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type AttachedNow =
  | Readonly<{
      kind: 'read'
      change: Extract<DeclarationChange, { kind: 'workspace' }> | null
    }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
type AttachedInput<P> = Pick<StepDirectoryInput<P>, 'principal' | 'tenant' | 'session'> &
  Readonly<{ drb: string }>

/** The one place the working directory of a session and the blocks of its scope change: the action before a step. */
export type StepDirectory<P> = Readonly<{
  refresh(input: StepDirectoryInput<P>): Promise<StepDirectoryResult>
  attachedNow?: ((input: AttachedInput<P>) => Promise<AttachedNow>) | undefined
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

export type InstanceStanding = (at: Readonly<{ workspace: string; instance: string }>) => Promise<
  | Readonly<{
      kind: 'stands'
      root: string
      rootIdentity?: string | undefined
      rules?: 'everywhere' | undefined
    }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
>

export type StepDirectoryPorts<P> = Readonly<{
  guidance?(
    input: StepDirectoryInput<P>,
    value: Extract<WorkingDirectory, { state: 'attached' | 'drb' }>,
    stands: InstanceStanding,
  ): Promise<WorkspaceGuidance>
  defaultDirectory: string
  targets(): WorkingDirectoryTargets<P> | undefined
  drbTargets?(): DrbDirectoryTargets<P> | undefined
  attachedNow?(input: AttachedInput<P>): Promise<AttachedNow>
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

const directoryOf = (place: DrbPlace): string | undefined =>
  place.state === 'usable' ? place.directory : undefined

type InForce = WorkingDirectory | Readonly<{ unavailable: string }>

const REFRESHED = Object.freeze({ kind: 'refreshed' })
// Without a workspace there is no root to keep file requests inside; once all were taken away, nothing is within reach.
const UNLIMITED: FilesReach = Object.freeze({})
const NOTHING: FilesReach = Object.freeze({ read: [], write: [] })
const down = (diagnostic: string): StepDirectoryResult => ({ kind: 'unavailable', diagnostic })

export async function directoryInForce<P>(
  ports: Verifying<P>,
  input: Pick<StepDirectoryInput<P>, 'principal' | 'tenant' | 'snapshot'>,
): Promise<InForce> {
  return (await verifiedDirectory(ports, input)).value
}

type Verifying<P> = Pick<StepDirectoryPorts<P>, 'defaultDirectory' | 'targets' | 'drbTargets'>

export async function heldNow<P>(
  ports: Verifying<P>,
  input: Reading<P>,
): Promise<
  | Readonly<{ kind: 'read'; value: readonly CarriedMark[] }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
> {
  const { value } = await verifiedDirectory(ports, input)
  return 'unavailable' in value
    ? { kind: 'unavailable', diagnostic: value.unavailable }
    : { kind: 'read', value: value.readonlyMarks ?? [] }
}

function placesBefore(held: unknown, drb: string): readonly DrbPlace[] {
  const before = workingDirectorySchema.safeParse(held)
  if (!before.success || before.data.state !== 'drb' || before.data.drb !== drb) return []
  return before.data.places
}

async function drbDirectory<P>(
  ports: Verifying<P>,
  input: Pick<StepDirectoryInput<P>, 'principal' | 'tenant'>,
  drb: string,
  held: unknown,
): Promise<InForce> {
  const targets = ports.drbTargets?.()
  if (targets === undefined) return { unavailable: 'the DRB owner is not installed' }
  const { principal, tenant } = input
  const before = placesBefore(held, drb)
  const answered = await targets.places({ principal, tenant, drb, before })
  switch (answered.kind) {
    case 'usable': {
      const { places, unanswered, files } = answered
      const main = places.find(place => place.main)
      const directory = main === undefined ? ports.defaultDirectory : directoryOf(main)
      return {
        state: 'drb',
        drb,
        places,
        ...(unanswered.length === 0 ? {} : { unanswered }),
        ...(directory === undefined ? {} : { directory }),
        files,
      }
    }
    case 'refused':
      return { state: 'unusable', drb, reason: answered.reason }
    case 'unavailable':
      return { unavailable: answered.diagnostic }
  }
}

type Verified = Readonly<{ value: InForce; rootIdentity?: string | undefined }>
type Reading<P> = Pick<StepDirectoryInput<P>, 'principal' | 'tenant' | 'snapshot'>

async function verifiedDirectory<P>(
  ports: Verifying<P>,
  input: Reading<P>,
  held?: unknown,
): Promise<Verified> {
  const verified = await markedDirectory(ports, input, held)
  const { value } = verified
  return input.snapshot.creation.sealed !== true || 'unavailable' in value
    ? verified
    : { ...verified, value: sealedDirectory(value) }
}

async function markedDirectory<P>(
  ports: Verifying<P>,
  input: Reading<P>,
  held: unknown,
): Promise<Verified> {
  const stood = await standingDirectory(ports, input, held)
  if ('unavailable' in stood.value) return stood
  const since = sinceLastStep(input.snapshot)
  const { value } = stood
  const drb = 'drb' in value ? value.drb : null
  if (drb === null && since.carried.length + since.passed.length === 0)
    return { ...stood, value: carrying(value, since) }
  const targets = ports.drbTargets?.()
  if (targets === undefined) return { value: { unavailable: 'the DRB owner is not installed' } }
  const { principal, tenant } = input
  const settled = await targets.withhold({
    principal,
    tenant,
    drb,
    since,
    standing: standingOf(value),
  })
  if (settled.kind === 'unavailable') return { value: { unavailable: settled.diagnostic } }
  const { carried, standing } = settled
  return { ...stood, value: carrying(withStanding(value, standing), { ...since, carried }) }
}

function standingOf(value: WorkingDirectory): Standing | null {
  if (value.state === 'unusable') return null
  const { files } = value
  if (value.state !== 'drb')
    return { files, places: [], writes: value.state === 'attached' ? [value.directory] : [] }
  const { places } = value
  const writes = places.flatMap(place =>
    place.writable && place.state === 'usable' ? [place.directory] : [],
  )
  return { files, places, writes }
}

function withStanding(value: WorkingDirectory, standing: Standing | null): WorkingDirectory {
  if (value.state === 'unusable' || standing === null) return value
  const { files, places, unwritable } = standing
  const why = unwritable === undefined ? {} : { unwritable }
  return value.state === 'drb' ? { ...value, places, files, ...why } : { ...value, files, ...why }
}

async function standingDirectory<P>(
  ports: Verifying<P>,
  input: Reading<P>,
  held?: unknown,
): Promise<Verified> {
  const selection = selectedResource(input.snapshot)
  if (selection.kind === 'none') {
    const files = selection.why === 'emptied' ? NOTHING : UNLIMITED
    return { value: { state: 'default', directory: ports.defaultDirectory, files } }
  }
  if (selection.kind === 'drb')
    return { value: await drbDirectory(ports, input, selection.drb, held) }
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
      return {
        rootIdentity: checked.rootIdentity,
        value: {
          state: 'attached',
          workspace: workspace.value,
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

function standingIn<P>(
  ports: Pick<StepDirectoryPorts<P>, 'targets'>,
  { principal, tenant }: Reading<P>,
  value: WorkingDirectory,
  rootIdentity: string | undefined,
): InstanceStanding {
  return async ({ workspace, instance }) => {
    if (value.state === 'attached') return { kind: 'stands', root: value.directory, rootIdentity }
    const id = workspaceCodec.parse(workspace)
    if (!id.ok) return { kind: 'refused', reason: 'it names no workspace' }
    const targets = ports.targets()
    if (targets === undefined)
      return { kind: 'unavailable', diagnostic: 'the workspace owner is not installed' }
    const checked = await targets.check({ principal, tenant, workspace: id.value, instance })
    if (checked.kind !== 'attachable') return checked
    const { directory: root, rootIdentity: identity, rules } = checked
    return { kind: 'stands', root, rootIdentity: identity, rules }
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
    attachedNow: ports.attachedNow,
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
        const { value, rootIdentity } = await verifiedDirectory(ports, input, held.committed?.value)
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
          value.state === 'attached' || value.state === 'drb'
            ? await ports.guidance(input, value, standingIn(ports, input, value, rootIdentity))
            : { workspaces: [] }
        return isDeepStrictEqual(guidance.committed?.value, next)
          ? REFRESHED
          : { kind: 'guidance', value: next }
      } catch (cause) {
        return down(`the working directory refresh threw: ${String(cause)}`)
      }
    },
  }
}
