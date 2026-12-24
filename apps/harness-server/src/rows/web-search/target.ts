import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import { canonicalDigest } from '@omne-harness/tool'
import { searchTargetFingerprint, type WebSearchInput } from '@omne-harness/tool-host-local/web'
import type { ReleaseRow } from '@omne-harness/tool-contract'
import type { SearchConfigurationBinding, SearchConfigurationResolution } from './contracts.ts'
import { webSearchConfigurationsKey } from './index.ts'

type Unread = Extract<SearchConfigurationResolution, { kind: 'unavailable' }>
const NO_PROVIDER: Unread = {
  kind: 'unavailable',
  reason: 'search configuration provider unavailable',
  later: true,
}

export type SearchDestination = Readonly<{
  basis: string
  fingerprint: string
  rows: readonly [ReleaseRow, ...ReleaseRow[]]
}>

export function destinationOf(
  binding: SearchConfigurationBinding,
  requested: WebSearchInput,
): SearchDestination {
  const { tenant, holding, asset, version, digest, revision, configuration, engine, credential } =
    binding
  const basis = canonicalDigest({
    tenant: [tenant.organization.text, tenant.account.text],
    holding,
    holdingRef: binding.holdingRef,
    asset,
    version,
    digest,
    revision,
    target: configuration.target,
    generation: engine.generation,
    credential: credential?.key ?? null,
  })
  const fingerprint = searchTargetFingerprint(
    basis,
    new URL(configuration.target),
    configuration.options,
    requested,
  )
  return {
    basis,
    fingerprint,
    rows: [
      { label: '搜索配置', value: holding.asset.name },
      { label: '接收地址', value: configuration.target },
    ],
  }
}

export async function currentSearchDestination(
  ctx: Context,
  tenant: TenantId,
  requested: WebSearchInput,
): Promise<(Readonly<{ kind: 'destination' }> & SearchDestination) | Unread> {
  const resolution = await ctx.get(webSearchConfigurationsKey, false)?.resolve({ tenant })
  if (resolution === undefined) return NO_PROVIDER
  if (resolution.kind === 'unavailable') return resolution
  return { kind: 'destination', ...destinationOf(resolution.binding, requested) }
}
