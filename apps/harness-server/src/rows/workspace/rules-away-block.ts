import type { Context } from '@deepseek-ai/cordis'
import { access, workspaceCodec, type Access } from '@omne-harness/legal-identity'
import type { ContextBlockKey } from '@omne-harness/runtime-context-contract'
import type { SessionContextBlock } from '@omne-harness/session-cordis-contract/cordis'
import type { WorkspaceCatalog, WorkspaceSummary } from '@omne-harness/workspace-contract'
import { workspaceCatalogKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { rulesAwayTold, type RulesAwayOf } from '@omne-harness/workspace-local'
import { basename } from 'node:path'
import { runTimeOf } from '../../entry/time.ts'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'
import { beforeStepLimitReader } from './before-step.ts'
import { inTimeOf, type ConventionsBlockPorts } from './conventions-block.ts'
import { stepInstancesOf } from './step-instances.ts'

export const RULES_AWAY_BLOCK = 'session.workspace-rules-away' as ContextBlockKey

export type RulesAwayPorts = Pick<ConventionsBlockPorts, 'attached' | 'inTime'> &
  Readonly<{ catalog(): WorkspaceCatalog<unknown> | undefined }>

/** The first of its directories that is there; a copy is no library. */
async function awayOf(
  catalog: WorkspaceCatalog<unknown>,
  asker: Access<unknown>,
  { workspace }: WorkspaceSummary,
): Promise<RulesAwayOf> {
  const text = workspaceCodec.encode(workspace)
  if (!text.ok) throw new TypeError('a listed workspace is minted by its codec')
  const view = await catalog.describe(asker, workspace)
  const instances = view.kind === 'read' ? view.value.instances : []
  const at = instances.flatMap(({ instance, copyOf, availability }) =>
    copyOf === null && availability.kind === 'available'
      ? [{ instance, name: basename(availability.directory), directory: availability.directory }]
      : [],
  )[0]
  return { workspace: text.value, at: at ?? null }
}

export function rulesAwayBlock(ports: RulesAwayPorts): SessionContextBlock {
  return {
    async read({ tenant, session }) {
      const toldNow = async () => {
        const catalog = ports.catalog()
        const at = await ports.attached(tenant, session)
        if (catalog === undefined || at === null) return undefined
        const asker = access(at.principal, tenant)
        const listed = await catalog.list(asker)
        if (listed.kind !== 'read') return undefined
        const isHere = (text: string) => at.instances.some(({ workspace }) => workspace === text)
        const away = listed.value.filter(({ workspace, rules }) => {
          const text = workspaceCodec.encode(workspace)
          return rules === 'everywhere' && text.ok && !isHere(text.value)
        })
        return rulesAwayTold(await Promise.all(away.map(each => awayOf(catalog, asker, each))))
      }
      return ports.inTime(tenant, toldNow())
    },
  }
}

export function rulesAwayBlockOf(ctx: Context): SessionContextBlock {
  const settings = () => ctx.get(tenantIndependentSettingsKey, false)
  return rulesAwayBlock({
    catalog: () => ctx.get(workspaceCatalogKey, false) ?? undefined,
    attached: stepInstancesOf(ctx),
    inTime: inTimeOf(runTimeOf(ctx), beforeStepLimitReader(settings)),
  })
}
