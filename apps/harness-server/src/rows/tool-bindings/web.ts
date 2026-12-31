import type { Context } from '@deepseek-ai/cordis'
import { tenantEquals } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  attachWebAccess,
  attachWebReleaseSource,
  webSearchTarget,
  type WebAccess,
  type WebFailure,
} from '@omne-harness/tool-definitions'
import {
  createWebAccess,
  executeBoundWebSearch,
  readThrough,
  type WebAccessOptions,
} from '@omne-harness/tool-host-local/web'
import { z } from 'zod'
import { mayLeave, outboundGateOf, scopeOfTenant } from '../../outbound-gate.ts'
import { classify } from '../authorization/principals.ts'
import { settingsSecretCustodyKey } from '../secret-custody/index.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import type { SearchConfigurationBinding } from '../web-search/contracts.ts'
import { webSearchConfigurationsKey, webSearchEnginesKey } from '../web-search/index.ts'
import { currentSearchDestination, destinationOf } from '../web-search/target.ts'
import { pageReaders } from './page-readers.ts'

type Parent = CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>

/** A search lands on the destination the tenant's search configuration gives it at the time of the read. */
export function attachReleaseWeb(
  ctx: Context,
  input: Readonly<{ tenant: TenantId; name: string; signal: AbortSignal }>,
): () => void {
  if (input.name !== 'Web') return () => undefined
  return attachWebReleaseSource(input.signal, async ({ tenant, requested }) => {
    const destination = await currentSearchDestination(ctx, tenant, requested)
    return destination === undefined
      ? undefined
      : { key: destination.fingerprint, rows: destination.rows }
  })
}
const positive = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
export const webBindingConfig = z.strictObject({
  search: z.strictObject({
    timeoutMs: positive,
    allowInsecureHttp: z.boolean().optional(),
    certificateAuthority: z.string().min(1).optional(),
  }),
  fetch: z.strictObject({
    maxRedirects: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    timeoutMs: positive,
    maxBodyBytes: positive,
    proxy: z.url({ protocol: /^https?$/u }).optional(),
  }),
})
export type WebBindingConfig = z.output<typeof webBindingConfig>

function actsForItsTenant({ principal, tenant }: Parent): boolean {
  const who = classify(principal)
  return who !== null && who.column !== 'system' && tenantEquals(who.principal.tenant, tenant)
}

type Credential = Readonly<{ header: string; value: string }>

/** The key of a configuration as its request header carries it; null for a service that takes none. */
function credentialOf(
  ctx: Context,
  { credential, holding, configuration }: SearchConfigurationBinding,
): Outcome<Credential | null, WebFailure> {
  if (credential === null) return succeed(null)
  const used = ctx.get(settingsSecretCustodyKey, false)?.use(credential.key)
  if (used === 'missing')
    return fail({
      kind: 'unconfigured',
      asset: holding.asset.name,
      item: configuration.credentials[0]?.item ?? 'apiKey',
    })
  if (used === 'denied') return fail({ kind: 'denied' })
  if (!used || used === 'unavailable')
    return fail({ kind: 'unavailable', diagnostic: 'search credential custody unavailable' })
  const bearer = credential.scheme === 'bearer'
  if (bearer && (!used.value || /\s/u.test(used.value)))
    return fail({ kind: 'unavailable', diagnostic: 'search bearer credential is invalid' })
  return succeed({
    header: credential.header,
    value: bearer ? `Bearer ${used.value}` : used.value,
  })
}

/** A page the site withheld, read by the service the tenant turned on for that; nothing where none is on or its key is not there. */
function elsewhereFor(
  ctx: Context,
  parent: Parent,
  { search, fetch }: WebBindingConfig,
): NonNullable<WebAccessOptions['elsewhere']> {
  return async (url, signal) => {
    if (!actsForItsTenant(parent)) return undefined
    const binding = await ctx.get(webSearchConfigurationsKey, false)?.reading(parent.tenant)
    const target = binding?.configuration.readingTarget
    if (binding === undefined || target === undefined) return undefined
    const credential = credentialOf(ctx, binding)
    if ('failure' in credential) return undefined
    return readThrough(
      {
        target,
        ...(credential.ok === null ? {} : { credential: credential.ok }),
        timeoutMs: fetch.timeoutMs,
        maxBodyBytes: fetch.maxBodyBytes,
        allowInsecureHttp: search.allowInsecureHttp,
        certificateAuthority: search.certificateAuthority,
      },
      url,
      signal,
    )
  }
}

function searchFor(
  ctx: Context,
  parent: Parent,
  config: WebBindingConfig['search'],
): WebAccess['search'] {
  return async (query, signal) => {
    const { tenant, request } = parent
    if (!actsForItsTenant(parent)) return fail({ kind: 'denied' })
    const configurations = ctx.get(webSearchConfigurationsKey, false)
    const resolved = await configurations?.resolve({ tenant })
    if (!resolved || resolved.kind === 'unavailable')
      return fail({
        kind: 'unavailable',
        diagnostic: resolved?.reason ?? 'search configuration provider unavailable',
      })
    const binding = resolved.binding
    const requested = webSearchTarget(request.arguments.effective)
    if (!requested)
      return fail({ kind: 'unavailable', diagnostic: 'No valid search arguments were released.' })
    const { fingerprint, basis } = destinationOf(binding, requested)
    if (request.releaseTarget !== fingerprint) return fail({ kind: 'changed' })
    const lease = await ctx
      .get(webSearchEnginesKey, false)
      ?.borrow(binding.engine.key, tenant, binding.engine.generation)
    if (!lease)
      return fail({
        kind: 'unavailable',
        diagnostic: 'The released search engine generation is unavailable.',
      })
    try {
      const given = credentialOf(ctx, binding)
      if ('failure' in given) return given
      const credential = given.ok
      const store = toolRuntimeHolder(ctx).sql?.store
      if (!store)
        return fail({ kind: 'unavailable', diagnostic: 'search position ledger unavailable' })
      return await executeBoundWebSearch(
        {
          store,
          call: parent,
          released: request.releaseTarget,
          basis,
          requested,
          synchronize: () => mayLeave(outboundGateOf(ctx), scopeOfTenant(tenant)),
          currentTarget: async () => {
            const current = await configurations?.resolve({ tenant })
            return current?.kind === 'resolved'
              ? destinationOf(current.binding, requested).fingerprint
              : undefined
          },
        },
        {
          codec: lease.binding.codec,
          configuration: binding.configuration.options,
          destination: new URL(binding.configuration.target),
          timeoutMs: config.timeoutMs,
          ...(config.allowInsecureHttp === undefined
            ? {}
            : { allowInsecureHttp: config.allowInsecureHttp }),
          ...(config.certificateAuthority === undefined
            ? {}
            : { certificateAuthority: config.certificateAuthority }),
          ...(credential === null ? {} : { credential }),
        },
        query,
        signal,
      )
    } finally {
      await lease.release()
    }
  }
}

export function bindReleaseWeb(
  ctx: Context,
  parent: Parent,
  scope: ToolExecutionScope,
  config: WebBindingConfig,
): ToolExecutionScope {
  return attachWebAccess(
    scope,
    createWebAccess({
      search: searchFor(ctx, parent, config.search),
      fetch: { ...config.fetch, readers: pageReaders(ctx, parent) },
      elsewhere: elsewhereFor(ctx, parent, config),
    }),
  )
}
