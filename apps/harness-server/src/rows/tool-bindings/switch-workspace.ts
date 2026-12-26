import type { Context } from '@deepseek-ai/cordis'
import type {
  Actor,
  Asker,
  AttachDone,
  DrbServices,
  Outcome,
  ResourceRef,
  StillReading,
} from '@omne-harness/drb-contract'
import { drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import { standingPrincipalRef } from '@omne-harness/identity'
import { workspaceCodec, type WorkspaceId } from '@omne-harness/legal-identity'
import { canonicalDigest } from '@omne-harness/tool'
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
import { WORKSPACE_KIND } from '@omne-harness/workspace-drb'
import {
  attachWorkspaceSwitch,
  type BoundWorkspaceSwitch,
  type SwitchAnswer,
} from '@omne-harness/workspace-tools'
import { drbTenantOf } from '../drb-session/targets.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { pinnedRoot } from '../tool-runtime/pinned-root.ts'
import { verifySessionWork, type VerifiedSessionWork } from '../tool-runtime/session-work.ts'

type Parent = CallAccess<unknown> & Readonly<{ request: Pick<FixedToolRequest, 'directory'> }>
type Session = Extract<VerifiedSessionWork, { kind: 'session' }>

export type SwitchPorts = Readonly<{
  session(): Promise<VerifiedSessionWork>
  instances(): Pick<WorkspaceInstances<unknown>, 'claim'> | undefined
  catalog(): Pick<WorkspaceCatalog<unknown>, 'describe'> | undefined
  attached(): DrbServices['attached'] | undefined
}>

type Aim = Readonly<{ workspace: WorkspaceId; instance: InstanceId; associated: boolean }>
type AimStop = Exclude<SwitchAnswer, { kind: 'switched' | 'half-done' }>
type Stop = Exclude<AimStop, { kind: 'association-unknown' }>
type NotDone = Exclude<Stop, { kind: 'unknown' }>

const refused = (reason: string): NotDone => ({ kind: 'refused', reason })
const unavailable = (diagnostic: string): NotDone => ({ kind: 'unavailable', diagnostic })
const ASSOCIATION_UNKNOWN = { kind: 'association-unknown' } as const
const stillSaid = ({ marked, why, instead }: StillReading): string =>
  why === undefined
    ? `Nothing can be written there: it is still for reading only (${marked}), and only the person lets it be written.`
    : `Nothing can be written there: ${why}${instead === undefined ? '' : `; write in ${instead}`}.`
const isStop = (value: Aim | AimStop): value is AimStop => 'kind' in value

export const SWITCH_ABSENT = 'a service the switch needs is absent'
export const SWITCH_SILENT = 'a service the switch needs did not answer'

function stopOf(outcome: Exclude<Outcome<AttachDone>, { kind: 'done' }>): Stop {
  if (outcome.kind === 'unknown') return { kind: 'unknown' }
  if (outcome.kind === 'basis-unavailable') return unavailable(outcome.reason)
  const { code, reason, next } = outcome.refusal
  return { kind: 'refused', reason: code, said: { why: reason, next } }
}

function currentOf({ directory }: Parent['request']): WorkspaceId | null {
  const main = directory === undefined ? undefined : mainRootOf(directory)
  return (main && pinnedRoot(main)?.workspace?.id) ?? null
}

/** SwitchWorkspace is the replacing of the main place attached to the session: DRB judges and does it, this finds the instance it is asked for. */
export function createBoundWorkspaceSwitch(
  parent: Parent,
  ports: SwitchPorts,
): BoundWorkspaceSwitch {
  const access = { principal: parent.principal, tenant: parent.tenant }
  const current = currentOf(parent.request)
  /** The operations are the call's, so a replay associates and replaces once. */
  const request = `switch-${canonicalDigest({ call: parent.call })}`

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

  async function byDirectory(directory: string): Promise<Aim | AimStop> {
    const instances = ports.instances()
    if (instances === undefined) return unavailable(SWITCH_ABSENT)
    // Registering a directory as a workspace is a person's to do.
    const asked = { operation: operationId(request)!, address: directory, register: false }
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

  async function replaced(
    { principal, session }: Session,
    { workspace, instance, associated }: Aim,
  ): Promise<Extract<SwitchAnswer, { kind: 'switched' }> | Stop> {
    const attached = ports.attached()
    const identity = workspaceCodec.encode(workspace)
    const tenant = drbTenantOf(parent.tenant)
    if (attached === undefined || tenant === null || !identity.ok) return unavailable(SWITCH_ABSENT)
    const asker: Asker = { tenant, principal: parent.principal }
    const by: Actor = {
      kind: 'agent',
      principal: standingPrincipalRef(principal),
      consumer: session,
    }
    const what: ResourceRef = {
      kind: WORKSPACE_KIND,
      identity: identity.value,
      scope: { instance },
    }
    const input = { operation: { kind: 'replace', what }, request } as const
    const done = await attached
      .change(asker, by, session, input)
      .catch(() => ({ kind: 'unknown' }) as const)
    if (done.kind !== 'done') return stopOf(done)
    const now = await attached.read(asker, session).catch(() => null)
    const main = now?.kind === 'done' ? now.value.places[0]?.gave : undefined
    const directory = main?.state === 'given' ? (main.roots[0]?.directory ?? null) : null
    const { unfinished, still } = done.value
    return { kind: 'switched', directory, associated, unfinished, still: still.map(stillSaid) }
  }

  return {
    async switch(target) {
      try {
        const who = await ports.session()
        if (who.kind === 'denied') return refused('not-permitted')
        if (who.kind === 'unavailable') return unavailable(who.diagnostic)
        const aim =
          target.kind === 'workspace'
            ? await byWorkspace(target.workspace)
            : await byDirectory(target.directory)
        if (isStop(aim)) return aim
        const answer = await replaced(who, aim)
        // Whatever stops it after an association is told as half-done.
        if (answer.kind === 'switched' || answer.kind === 'unknown' || !aim.associated)
          return answer
        const reason = answer.kind === 'refused' ? answer.reason : answer.diagnostic
        return { kind: 'half-done', associated: aim.instance, reason }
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
  const bound = createBoundWorkspaceSwitch(parent, {
    session: () =>
      verifySessionWork(toolRuntimeHolder(ctx).verifier(), parent.principal, parent.tenant),
    instances: () => ctx.get(workspaceInstancesKey),
    catalog: () => ctx.get(workspaceCatalogKey),
    attached: () => (ctx.get(drbKey) as DrbServices | undefined)?.attached,
  })
  return attachWorkspaceSwitch(scope, bound)
}
