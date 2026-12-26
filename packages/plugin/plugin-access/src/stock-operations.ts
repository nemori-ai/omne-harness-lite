import type { AccessContribution, AnswerOf } from '@omne-harness/access-cordis-contract'
import type { PluginProtocol } from '@omne-harness/plugin-protocol'
import { actingFor, tenantText } from './acting.ts'
import type { PluginStock, StockAnswer, TargetTenantPrincipals } from './ports.ts'

type Operations = AccessContribution<PluginProtocol>['operations']
type Installed = AnswerOf<PluginProtocol['operations']['install-stock']>
type Conflict = Extract<Installed, { outcome: 'conflict' }>['body']

const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })

const conflict = (reason: Conflict['reason'], held: string | null, stocked: string | null) => ({
  outcome: 'conflict' as const,
  body: { reason, held, stocked },
})

function installed(answer: StockAnswer): Installed {
  switch (answer.kind) {
    case 'installed': {
      const { version, recalled, enabled } = answer
      return { outcome: 'succeeded', body: { version, changed: !recalled, enabled } }
    }
    case 'unchanged': {
      const { version, enabled } = answer
      return { outcome: 'succeeded', body: { version, changed: false, enabled } }
    }
    case 'differs':
      return conflict('held-other', answer.held, answer.stocked)
    case 'other-version':
      return conflict('stock-other', null, answer.stocked)
    case 'operation-conflict':
      return conflict('operation', null, null)
    case 'conflict':
      return conflict('changed', null, null)
    case 'not-stocked':
      return { outcome: 'not-found', body: {} }
    case 'invalid':
      return { outcome: 'not-committed', body: { reason: 'refused', detail: answer.reason } }
    case 'denied':
      return { outcome: 'denied' }
    case 'unknown':
      return UNKNOWN
    default:
      return UNAVAILABLE
  }
}

export function stockOperations({
  principals,
  stock,
}: Readonly<{
  principals: TargetTenantPrincipals
  stock: PluginStock | undefined
}>): Pick<Operations, 'list-stock' | 'install-stock'> {
  return {
    async 'list-stock'(call, body) {
      const tenant = tenantText(body.tenant)
      const principal = await actingFor(principals, call.principal, tenant)
      if ('outcome' in principal) return principal
      const { point, key } = body
      const read = await stock?.find({ principal, tenant }, { point, key }).catch(() => undefined)
      if (read?.kind === 'denied') return { outcome: 'denied' }
      if (read?.kind !== 'read') return UNAVAILABLE
      return { outcome: 'succeeded', body: { plugins: [...read.plugins] } }
    },
    async 'install-stock'(call, body) {
      const tenant = tenantText(body.tenant)
      const principal = await actingFor(principals, call.principal, tenant)
      if ('outcome' in principal) return principal
      if (stock === undefined) return UNAVAILABLE
      const { operation, name, version, replace = false } = body
      const asked = { operationId: operation, name, version, replace }
      return stock.install({ principal, tenant }, asked).then(installed, () => UNKNOWN)
    },
  }
}
