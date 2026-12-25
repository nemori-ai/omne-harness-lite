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

const UNREAD = {
  kind: 'unavailable',
  diagnostic: 'the search settings could not be read before the search was sent',
} as const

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
      diagnostic: 'the search settings could not be read',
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
  const before = await Promise.resolve()
    .then(currentTarget)
    .catch(() => undefined)
  if (before === undefined) return fail(UNREAD)
  if (
    actual.query !== requested.query ||
    actual.limit > requested.limit ||
    !released ||
    target !== released ||
    before !== released
  )
    return fail({ kind: 'changed' })
  const claimed = await claimSearchPosition(position.store, position.call, target)
  if (claimed !== 'claimed')
    return fail({
      kind: claimed,
      diagnostic: 'this search could not be recorded before it was sent',
    })
  if (
    !(await Promise.resolve()
      .then(synchronize)
      .catch(() => false))
  )
    return fail({
      kind: 'unknown',
      diagnostic: 'whether this search was recorded is not known, so it was not sent',
    })
  const current = await Promise.resolve()
    .then(currentTarget)
    .catch(() => undefined)
  if (current !== released) return fail(current === undefined ? UNREAD : { kind: 'changed' })
  return executeWebSearch(frozen, actual, signal)
}
