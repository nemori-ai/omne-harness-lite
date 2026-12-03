import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import { canonicalDigest } from '@omne-harness/tool'
import { DEFAULT_WEB_SEARCH_RESULTS } from '@omne-harness/tool-definitions'
import { z } from 'zod'
import { searchTargetFingerprint, type WebSearchInput } from '@omne-harness/tool-host-local/web'
import type { ReleaseRow } from '@omne-harness/tool-contract'
import type { SearchConfigurationBinding } from './contracts.ts'
import { webSearchConfigurationsKey } from './index.ts'

export type SearchDestination = Readonly<{
  basis: string
  fingerprint: string
  rows: readonly [ReleaseRow, ...ReleaseRow[]]
}>

const searchArguments = z.object({
  command: z.literal('search'),
  params: z.object({
    query: z.string().min(1),
    limit: z.number().int().positive().optional(),
  }),
})
export function requestedSearch(effective: string): WebSearchInput | undefined {
  try {
    const parsed = searchArguments.safeParse(JSON.parse(effective))
    if (parsed.success)
      return {
        query: parsed.data.params.query,
        limit: parsed.data.params.limit ?? DEFAULT_WEB_SEARCH_RESULTS,
      }
  } catch {
    /* A malformed command never has a releasable search target. */
  }
  return undefined
}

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

export async function currentSearchDestination(ctx: Context, tenant: TenantId, effective: string) {
  const resolution = await ctx.get(webSearchConfigurationsKey, false)?.resolve({ tenant })
  const requested = requestedSearch(effective)
  return resolution?.kind === 'resolved' && requested !== undefined
    ? destinationOf(resolution.binding, requested)
    : undefined
}
