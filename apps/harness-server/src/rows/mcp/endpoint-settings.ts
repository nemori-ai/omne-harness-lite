import type { TenantId } from '@omne-harness/legal-identity'
import type { TenantAssetSettingsService } from '../governance/tenant-settings-service.ts'
import { MCP_CATEGORY, type EndpointSettingRead } from './endpoints.ts'
import { placedOf } from './placed-governed.ts'
import { isSettingOfPlaced } from './placed.ts'

type Service = Pick<TenantAssetSettingsService, 'items' | 'rows'>
type View = Exclude<Awaited<ReturnType<Service['rows']>>, 'unknown'>[number]

function readOf(view: View): readonly (readonly [string, EndpointSettingRead])[] {
  const { revision } = view
  if (view.kind === 'ordinary') {
    const { value } = view.effective
    return [
      [
        view.item,
        value.kind === 'set'
          ? { kind: 'set', value: value.value, revision }
          : { kind: 'unset', revision },
      ],
    ]
  }
  return view.kind === 'secret' ? [[view.item, { kind: 'secret', revision }]] : []
}

/** The settings of one endpoint, held or placed by a plugin; `unknown` when they cannot be read or are not settled. */
export async function settingsOfEndpoint(
  service: Service,
  tenant: TenantId,
  endpoint: string,
): Promise<ReadonlyMap<string, EndpointSettingRead> | 'unknown'> {
  const placed = placedOf(endpoint)
  const views =
    placed === undefined
      ? await service.items({ tenant, asset: { category: MCP_CATEGORY, name: endpoint } })
      : await service.rows({ tenant, independent: true })
  if (views === 'unknown') return 'unknown'
  const mine = views.filter(({ owner }) =>
    placed === undefined
      ? owner.kind === 'asset' && owner.name === endpoint
      : isSettingOfPlaced(owner, placed),
  )
  return mine.some(({ kind }) => kind === 'unsettled') ? 'unknown' : new Map(mine.flatMap(readOf))
}
