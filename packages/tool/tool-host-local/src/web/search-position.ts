import { fail } from '@omne-harness/operation-result'
import type { WebSearchInput } from './search-codec.ts'
import { executeWebSearch, type WebSearchTransportOptions } from './search-transport.ts'
import { canonicalDigest, INITIAL_REVISION, type ToolLedgerStore } from '@omne-harness/tool'
import type { CallAccess } from '@omne-harness/tool-contract/provider'
import { decodeToolRevision } from '@omne-harness/tool-contract/provider'
import { callHostDomain } from '../host-domains.ts'

/** The first sender owns position zero. An ambiguous commit grants nobody permission to send. */
export async function claimSearchPosition(
  store: ToolLedgerStore,
  { tenant, call }: Pick<CallAccess<unknown>, 'tenant' | 'call'>,
  target: string,
): Promise<'claimed' | 'unknown' | 'unavailable'> {
  const revision = decodeToolRevision('1')
  if ('failure' in revision) throw new TypeError('invalid initial search position revision')
  const result = await store.commit({
    domain: callHostDomain(tenant, 'web-search', call),
    expected: INITIAL_REVISION,
    revision: revision.ok,
    writes: [
      { kind: 'put', record: { kind: 'host', host: { key: 'initial-send', value: { target } } } },
    ],
  })
  return result.kind === 'committed'
    ? 'claimed'
    : result.kind === 'unavailable'
      ? 'unavailable'
      : 'unknown'
}

export function searchTargetFingerprint(
  basis: string,
  destination: URL,
  configuration: unknown,
  requested: WebSearchInput,
): string {
  return canonicalDigest({ basis, destination: destination.href, configuration, requested })
}

/** SDK and release callers use the same original-call fence and trusted transport. */
export async function executeBoundWebSearch(
  position: Readonly<{
    store: ToolLedgerStore
    call: Pick<CallAccess<unknown>, 'tenant' | 'call'>
    released: string | undefined
    basis: string
    requested: WebSearchInput
    synchronize(): Promise<boolean>
    currentTarget(): Promise<string | undefined>
  }>,
  transport: WebSearchTransportOptions,
  query: WebSearchInput,
  signal: AbortSignal,
): ReturnType<typeof executeWebSearch> {
  const frozen = {
    ...transport,
    destination: new URL(transport.destination.href),
    configuration: structuredClone(transport.configuration),
    ...(transport.credential ? { credential: { ...transport.credential } } : {}),
  }
  const actual = { ...query }
  const requested = { ...position.requested }
  const target = searchTargetFingerprint(
    position.basis,
    frozen.destination,
    frozen.configuration,
    requested,
  )
  if (
    actual.query !== requested.query ||
    actual.limit > requested.limit ||
    !position.released ||
    target !== position.released ||
    (await position.currentTarget()) !== position.released
  )
    return fail({
      kind: 'unavailable',
      diagnostic: 'The released search destination is unavailable.',
    })
  const claimed = await claimSearchPosition(position.store, position.call, target)
  if (claimed !== 'claimed')
    return fail({
      kind: claimed,
      diagnostic: 'The original search position could not be acquired.',
    })
  if (!(await position.synchronize()))
    return fail({
      kind: 'unknown',
      diagnostic: 'Durability of the original search position is unknown.',
    })
  if ((await position.currentTarget()) !== position.released)
    return fail({
      kind: 'unavailable',
      diagnostic: 'The released search destination changed before sending.',
    })
  return executeWebSearch(frozen, actual, signal)
}
