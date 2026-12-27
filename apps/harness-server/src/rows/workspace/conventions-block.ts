import type { Context } from '@deepseek-ai/cordis'
import { ask, list } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { access, workspaceCodec, type Access, type TenantId } from '@omne-harness/legal-identity'
import type { ContextBlockKey } from '@omne-harness/runtime-context-contract'
import type { SessionId } from '@omne-harness/session-contract'
import type { SessionContextBlock } from '@omne-harness/session-cordis-contract/cordis'
import { SKILL_ENTRY_SOURCES_POINT } from '@omne-harness/skill-contract'
import { skillSkillsPoint } from '@omne-harness/skill-cordis-contract/cordis'
import { TOOL_ENTRY_SOURCES_POINT } from '@omne-harness/tool-contract/provider'
import { toolToolsPoint } from '@omne-harness/tool-cordis-contract/cordis'
import { instanceId, type WorkspaceConventions } from '@omne-harness/workspace-contract'
import { workspaceConventionsKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { conventionsTold, type ConventionsOf, type NamedHere } from '@omne-harness/workspace-local'
import { sleep } from '@omne-harness/time-source'
import { runTimeOf } from '../../entry/time.ts'
import { tenantScope } from '../../entry/tenant-scope.ts'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'
import { beforeStepLimitReader } from './before-step.ts'
import { stepInstancesOf, type StepInstance, type StepInstances } from './step-instances.ts'

export const WORKSPACE_CONVENTIONS_BLOCK = 'session.workspace-conventions' as ContextBlockKey

export type ConventionsBlockPorts = Readonly<{
  conventions(): Pick<WorkspaceConventions<unknown>, 'read'> | undefined
  attached(tenant: TenantId, session: SessionId): Promise<StepInstances | null>
  named(tenant: TenantId): NamedHere
  /** Undefined when the work took longer than the step waits for the workspace. */
  inTime<T>(tenant: TenantId, work: Promise<T>): Promise<T | undefined>
}>

type Asked = Parameters<SessionContextBlock['read']>[0]

export function workspaceConventionsBlock(ports: ConventionsBlockPorts): SessionContextBlock {
  async function readIn(asker: Access<unknown>, at: StepInstance): Promise<ConventionsOf | null> {
    const workspace = workspaceCodec.parse(at.workspace)
    const instance = instanceId(at.instance)
    if (!workspace.ok || instance === null) return null
    const here = await ports
      .conventions()
      ?.read(asker, { workspace: workspace.value, instance }, [])
    return here?.kind === 'read' ? { workspace: at.name, here } : null
  }
  async function toldFor({ tenant, session }: Asked) {
    const at = await ports.attached(tenant, session)
    if (at === null) return undefined
    const asker = access(at.principal, tenant)
    const once = at.instances.filter(
      ({ instance }, nth) => at.instances.findIndex(each => each.instance === instance) === nth,
    )
    const read = await Promise.all(once.map(each => readIn(asker, each)))
    const known = read.filter(each => each !== null)
    return known.length < read.length ? undefined : conventionsTold(known, ports.named(tenant))
  }
  return { read: asked => ports.inTime(asked.tenant, toldFor(asked)) }
}

function namedHere(ctx: Context, tenant: TenantId): NamedHere {
  const registry = (ctx.get(dynamisKey) as DynamisService).registry()
  const scope = tenantScope(tenant)
  const isOn = (point: string, sources: string, name: string): boolean => {
    if (ask(registry, point, name, scope).kind === 'one') return true
    const prefixes = list(registry, sources, null, scope)
    return (
      prefixes.kind === 'read' && prefixes.items.some(({ entry }) => name.startsWith(entry.key))
    )
  }
  return {
    skill: name => isOn(skillSkillsPoint.name, SKILL_ENTRY_SOURCES_POINT, name),
    tool: name => isOn(toolToolsPoint.name, TOOL_ENTRY_SOURCES_POINT, name),
  }
}

export const inTimeOf =
  (
    time: Parameters<typeof sleep>[0],
    limitMs: (tenant: TenantId) => Promise<number>,
  ): ConventionsBlockPorts['inTime'] =>
  async (tenant, work) => {
    const stop = new AbortController()
    try {
      const limit = limitMs(tenant).then(ms => sleep(time, ms, stop.signal))
      return await Promise.race([work, limit.then(() => undefined)])
    } finally {
      stop.abort()
    }
  }

export function conventionsBlockOf(ctx: Context): SessionContextBlock {
  const time = runTimeOf(ctx)
  const limitMs = beforeStepLimitReader(() => ctx.get(tenantIndependentSettingsKey, false))
  return workspaceConventionsBlock({
    conventions: () => ctx.get(workspaceConventionsKey, false) ?? undefined,
    attached: stepInstancesOf(ctx),
    named: tenant => namedHere(ctx, tenant),
    inTime: inTimeOf(time, limitMs),
  })
}
