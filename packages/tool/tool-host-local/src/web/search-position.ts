import { fail } from '@omne-harness/operation-result'
import type { WebSearchInput } from './search-codec.ts'
import { executeWebSearch, type WebSearchTransportOptions } from './search-transport.ts'
import { canonicalDigest, INITIAL_REVISION, type ToolLedgerStore } from '@omne-harness/tool'
import type { CallAccess } from '@omne-harness/tool-contract/provider'
import { decodeToolRevision } from '@omne-harness/tool-contract/provider'
import { callHostDomain } from '../host-domains.ts'

/** The first sender owns position zero. An ambiguous commit grants nobody permission to send. */
async function claimSearchPosition(
  store: ToolLedgerStore,
  { tenant, call }: Pick<CallAccess<unknown>, 'tenant' | 'call'>,
  target: string,
): Promise<'claimed' | 'unknown' | 'unavailable'> {
  const revision = decodeToolRevision('1')
  if ('failure' in revision) throw new TypeError('invalid initial search position revision')
  let result
  try {
    result = await store.commit({
      domain: callHostDomain(tenant, 'web-search', call),
      expected: INITIAL_REVISION,
      revision: revision.ok,
      writes: [
        { kind: 'put', record: { kind: 'host', host: { key: 'initial-send', value: { target } } } },
      ],
    })
  } catch {
    return 'unknown'
  }
  return result.kind === 'committed'
    ? 'claimed'
    : result.kind === 'unavailable' || result.kind === 'rejected'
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
  const { released, currentTarget, synchronize } = position
  let frozen: WebSearchTransportOptions
  try {
    frozen = {
      ...transport,
      codec: { ...transport.codec, encode: transport.codec.encode, decode: transport.codec.decode },
      destination: new URL(transport.destination.href),
      configuration: structuredClone(transport.configuration),
      ...(transport.credential ? { credential: { ...transport.credential } } : {}),
    }
  } catch {
    return fail({
      kind: 'unavailable',
      diagnostic: 'The selected search configuration is unreadable.',
    })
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
    !released ||
    target !== released ||
    (await Promise.resolve()
      .then(currentTarget)
      .catch(() => undefined)) !== released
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
  if (
    !(await Promise.resolve()
      .then(synchronize)
      .catch(() => false))
  )
    return fail({
      kind: 'unknown',
      diagnostic: 'Durability of the original search position is unknown.',
    })
  const current = await Promise.resolve()
    .then(currentTarget)
    .catch(() => undefined)
  if (current !== released)
    return fail({
      kind: 'unavailable',
      diagnostic:
        current === undefined
          ? 'The released search destination could not be verified before sending.'
          : 'The released search destination changed before sending.',
    })
  return executeWebSearch(frozen, actual, signal)
}
