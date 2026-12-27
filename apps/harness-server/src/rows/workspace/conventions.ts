import type { Context } from '@deepseek-ai/cordis'
import { standingOf } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { Access, TenantId } from '@omne-harness/legal-identity'
import type { StockAnswer } from '@omne-harness/plugin-access'
import { misfit, type Shape } from '@omne-harness/shape'
import type { ConventionsDependencies } from '@omne-harness/workspace'
import {
  conventionName,
  type Installed,
  type Interpretation,
  type NotInstalledReason,
  type StockedConvention,
} from '@omne-harness/workspace-contract'
import {
  conventionsOnPoint,
  WORKSPACE_CONVENTIONS_POINT,
} from '@omne-harness/workspace-cordis-contract/cordis'
import { tenantScope, tenantText } from '../../entry/tenant-scope.ts'
import { stockForTenants, type StockedMember } from '../plugin-host/stock-service.ts'

const PLUGIN = 'plugin:'
const nameOf = (fiber: string): string =>
  fiber.startsWith(PLUGIN) ? fiber.slice(PLUGIN.length) : fiber

const notInstalled = (reason: NotInstalledReason, detail: string | null = null): Installed => ({
  kind: 'not-installed',
  reason,
  detail,
})

/** Installed is what is there and switched on: a convention nothing interprets is not worth declaring. */
export function installedOf(answer: StockAnswer): Installed {
  switch (answer.kind) {
    case 'installed':
    case 'unchanged':
      switch (answer.now) {
        case 'enabled':
        case 'unread':
          return { kind: 'installed' }
        case 'disabled':
          return notInstalled('disabled')
        case 'replaced':
          return notInstalled('held-other')
        case 'removed':
          return notInstalled('refused', 'it was removed since')
      }
      break
    case 'differs':
      return notInstalled('held-other')
    case 'other-version':
      return notInstalled('other-version')
    case 'not-stocked':
    case 'denied':
      return notInstalled(answer.kind)
    case 'unknown':
      return { kind: 'unknown' }
    case 'invalid':
      return notInstalled('refused', answer.reason)
    case 'operation-conflict':
    case 'conflict':
      return notInstalled('refused')
  }
  return notInstalled('unavailable')
}

const askerOf = ({ tenant, principal }: Access<unknown>) => ({
  tenant: tenantText(tenant),
  principal,
})

export function conventionPorts(
  ctx: Context,
): Pick<ConventionsDependencies<unknown>, 'interpretations' | 'stock'> {
  const point = conventionsOnPoint(ctx)
  const stock = stockForTenants(ctx)

  /** What one in stock says is taken only as it would be once it is on the point. */
  function stockedOf(shape: Shape) {
    return ({ key, data, ...of }: StockedMember): readonly StockedConvention[] => {
      const convention = conventionName(key)
      if (convention === null || misfit(shape, data) !== null) return []
      return [{ ...of, convention, interpretation: data as Interpretation }]
    }
  }

  const shapeNow = (): Shape | null => {
    const registry = (ctx.get(dynamisKey) as DynamisService).registry()
    const standing = standingOf(registry, WORKSPACE_CONVENTIONS_POINT, [])
    return standing.kind === 'declared' ? (standing.contract.item.shape as Shape) : null
  }

  return {
    interpretations: {
      presentFor(tenant: TenantId, convention) {
        const present = point.presentFor(tenantScope(tenant), convention)
        return present.kind === 'conflict'
          ? { kind: 'conflict', by: present.by.map(nameOf) }
          : present
      },
      all: tenant => point.all(tenantScope(tenant)),
    },
    stock: {
      async list(access) {
        const shape = shapeNow()
        const read = await stock.dataOn(askerOf(access), WORKSPACE_CONVENTIONS_POINT)
        if (read.kind !== 'read' || shape === null)
          return { kind: 'unreadable', reason: read.kind === 'read' ? 'undeclared' : read.kind }
        return { kind: 'read', stocked: read.members.flatMap(stockedOf(shape)) }
      },
      async install(access, operation, { plugin, version }) {
        const asked = { operationId: operation, name: plugin, version, replace: false }
        return installedOf(await stock.install(askerOf(access), asked))
      },
      installed: (access, operation) => stock.installed(askerOf(access), operation),
    },
  }
}
