import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, workspaceCodec, type WorkspaceId } from '@omne-harness/legal-identity'
import {
  deriveSessionOperation,
  type DeclarationChange,
  type DurableEvidence,
  type SessionFailure,
  type SessionId,
  type SessionManagement,
} from '@omne-harness/session-contract'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import { mainRootOf, type FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import {
  operationId,
  type InstanceId,
  type WorkspaceCatalog,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import {
  workspaceCatalogKey,
  workspaceInstancesKey,
} from '@omne-harness/workspace-cordis-contract/cordis'
import {
  attachWorkspaceSwitch,
  type BoundWorkspaceSwitch,
  type SwitchAnswer,
} from '@omne-harness/workspace-tools'
import { canonicalDigest } from '@omne-harness/tool'
import { targetOf } from '../session-access/workspace-targets.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { pinnedRoot } from '../tool-runtime/pinned-root.ts'
import { verifySessionWork, type VerifiedSessionWork } from '../tool-runtime/session-work.ts'

type Parent = CallAccess<unknown> & Readonly<{ request: Pick<FixedToolRequest, 'directory'> }>

type Instances = Pick<WorkspaceInstances<unknown>, 'claim' | 'verify'>
export type SwitchPorts = Readonly<{
  session(): Promise<VerifiedSessionWork | Readonly<{ kind: 'session'; session: string }>>
  instances(): Instances | undefined
  catalog(): Pick<WorkspaceCatalog<unknown>, 'describe'> | undefined
  management(): Pick<SessionManagement<unknown>, 'change'> | undefined
}>

const AGENT = Object.freeze({ who: 'agent', session: 'this' } as const)

/** Taking the workspace away is the agent's own declaration: nothing of Workspace stands behind it. */
const NO_WORKSPACE: DurableEvidence = Object.freeze({
  owner: '@omne-harness/workspace-tools',
  record: 'switch-workspace/none',
  revision: '1',
  digest: '0'.repeat(64),
})

type Declaration = Extract<DeclarationChange, { kind: 'workspace' }>
type Aim = Readonly<{ workspace: WorkspaceId; instance: InstanceId; associated: boolean }>
type AimStop = Exclude<SwitchAnswer, { kind: 'switched' | 'half-done' }>
type Stop = Exclude<AimStop, { kind: 'association-unknown' }>
type NotDone = Exclude<Stop, { kind: 'unknown' }>

const refused = (reason: string): NotDone => ({ kind: 'refused', reason })
const unavailable = (diagnostic: string): NotDone => ({ kind: 'unavailable', diagnostic })
const UNKNOWN: Stop = { kind: 'unknown' }
const ASSOCIATION_UNKNOWN = { kind: 'association-unknown' } as const
const isStop = (value: Aim | AimStop): value is AimStop => 'kind' in value

/** What the session's refusal of a change is to the agent; anything else may hold on another try. */
const REFUSALS: Partial<Record<SessionFailure['kind'], string>> = {
  denied: 'not-permitted',
  invalid: 'invalid',
  archived: 'archived',
  frozen: 'frozen',
}

export const SWITCH_ABSENT = 'a service the switch needs is absent'
export const SWITCH_SILENT = 'a service the switch needs did not answer'

function currentOf({ directory }: Parent['request']): WorkspaceId | null {
  const main = directory === undefined ? undefined : mainRootOf(directory)
  return (main && pinnedRoot(main)?.workspace?.id) ?? null
}

export function createBoundWorkspaceSwitch(
  parent: Parent,
  ports: SwitchPorts,
): BoundWorkspaceSwitch {
  const access = { principal: parent.principal, tenant: parent.tenant }
  const current = currentOf(parent.request)

  async function byWorkspace(text: string): Promise<Aim | AimStop> {
    const workspace = workspaceCodec.parse(text)
    if (!workspace.ok) return refused('not-permitted')
    const view = await ports.catalog()?.describe(access, workspace.value)
    if (view === undefined) return unavailable(SWITCH_ABSENT)
    if (view.kind === 'not-permitted') return refused('not-permitted')
    if (view.kind === 'unavailable') return unavailable(view.diagnostic)
    const [only, ...more] = view.value.instances
    if (only === undefined) return refused('no-instance')
    if (more.length > 0)
      return {
        kind: 'refused',
        reason: 'more-than-one-instance',
        choices: view.value.instances.map(({ address }) => address),
      }
    return { workspace: workspace.value, instance: only.instance, associated: false }
  }

  /** The operation is the call's, so a replay associates once. */
  async function byDirectory(directory: string): Promise<Aim | AimStop> {
    const instances = ports.instances()
    if (instances === undefined) return unavailable(SWITCH_ABSENT)
    const operation = operationId(`switch-${canonicalDigest({ call: parent.call })}`)!
    // Registering a directory as a workspace is a person's to do.
    const asked = { operation, address: directory, register: false }
    const preferred = current === null ? {} : { prefer: current }
    const claimed = await instances
      .claim(access, { ...asked, ...preferred })
      .catch(() => ASSOCIATION_UNKNOWN)
    switch (claimed.kind) {
      case 'done': {
        const { workspace, instance, by } = claimed.value
        return { workspace, instance, associated: by === 'associated' }
      }
      case 'not-permitted':
        return refused('not-permitted')
      case 'not-performed':
        return refused(claimed.reason)
      case 'unavailable':
        return unavailable(claimed.diagnostic)
      case 'unknown':
      case 'association-unknown':
        return ASSOCIATION_UNKNOWN
      default:
        return unavailable(`the claim answered ${claimed.kind}`)
    }
  }

  async function declared(
    aim: Aim | null,
  ): Promise<Readonly<{ declaration: Declaration; directory: string | null }> | Stop> {
    if (aim === null) {
      const none = { value: null, workspaceAttachment: null, emptied: true, attached: [] } as const
      const declaration = { ...none, by: AGENT, basis: NO_WORKSPACE }
      return { declaration: { kind: 'workspace', ...declaration }, directory: null }
    }
    const { workspace, instance } = aim
    const verification = await ports.instances()?.verify(access, { workspace, instance })
    if (verification === undefined) return unavailable(SWITCH_ABSENT)
    const check = targetOf(verification, { workspace, instance })
    if (check.kind === 'unavailable') return unavailable('unavailable')
    if (check.kind === 'refused') return refused(check.reason)
    const { attachment: workspaceAttachment, attached, basis, directory } = check
    const selected = { value: workspace, workspaceAttachment, attached: [attached] }
    const declaration = { ...selected, by: AGENT, basis }
    return { declaration: { kind: 'workspace', ...declaration }, directory }
  }

  async function committed(session: SessionId, declaration: Declaration): Promise<Stop | null> {
    const tenant = tenantCodec.encode(parent.tenant)
    if (!tenant.ok) return refused('not-permitted')
    const { call } = parent
    const elements = { kind: 'workspace-tool-call', tenant: tenant.value, session, call } as const
    const operation = deriveSessionOperation(elements)
    const management = ports.management()
    if (management === undefined) return unavailable(SWITCH_ABSENT)
    const result = await management
      .change({ ...access, session, operation, declaration })
      .catch(() => undefined)
    if (result === undefined) return UNKNOWN
    if ('ok' in result) return null
    if (result.failure.kind === 'commit-unknown') return UNKNOWN
    const reason = REFUSALS[result.failure.kind]
    return reason === undefined ? unavailable(result.failure.kind) : refused(reason)
  }

  /** Verifies, then commits. Whatever is known to stop it after an association is told as half-done. */
  async function switched(session: SessionId, aim: Aim | null): Promise<SwitchAnswer> {
    let stop: Stop | null
    let directory: string | null = null
    try {
      const selection = await declared(aim)
      if ('kind' in selection) stop = selection
      else {
        directory = selection.directory
        stop = await committed(session, selection.declaration)
      }
    } catch {
      stop = unavailable(SWITCH_SILENT)
    }
    if (stop === null) return { kind: 'switched', directory, associated: aim?.associated === true }
    if (aim?.associated !== true || stop.kind === 'unknown') return stop
    const reason = stop.kind === 'refused' ? stop.reason : stop.diagnostic
    return { kind: 'half-done', associated: aim.instance, reason }
  }

  return {
    async switch(target) {
      let aim: Aim | AimStop | null = null
      try {
        const who = await ports.session()
        if (who.kind === 'denied') return refused('not-permitted')
        if (who.kind === 'unavailable') return unavailable(who.diagnostic)
        if (target.kind === 'workspace') aim = await byWorkspace(target.workspace)
        if (target.kind === 'directory') aim = await byDirectory(target.directory)
        if (aim !== null && isStop(aim)) return aim
        return await switched(who.session as SessionId, aim)
      } catch {
        return unavailable(SWITCH_SILENT)
      }
    },
  }
}

export function bindReleaseSwitchWorkspace(
  ctx: Context,
  parent: Parent,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  // The agent's selection enters the session as a person's does: through intake.
  const intake = ctx.intercept(sessionKey, { caller: 'intake' })
  const bound = createBoundWorkspaceSwitch(parent, {
    session: () =>
      verifySessionWork(toolRuntimeHolder(ctx).verifier(), parent.principal, parent.tenant),
    instances: () => ctx.get(workspaceInstancesKey),
    catalog: () => ctx.get(workspaceCatalogKey),
    management: () => intake.get(sessionKey, false)?.management,
  })
  return attachWorkspaceSwitch(scope, bound)
}
