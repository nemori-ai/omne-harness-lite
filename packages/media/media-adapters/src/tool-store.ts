import type { Custody, PutFailure, Variants, VariantFailure } from '@omne-harness/media-contract'
import type { ToolMediaStore, ToolPrimitiveFailure } from '@omne-harness/tool-contract/provider'

const PUT = 'media.put'
const HOLD = 'media.hold'
const READ = 'media.read'
const NOT_A_MEDIUM =
  'the reference is not a medium of this tenant: its key, digest, bytes and type must all be as its receipt gave them'
const NOT_READABLE_YET = 'the medium is kept, but its bytes cannot be read yet'

type Refusal = Extract<Awaited<ReturnType<Custody['put']>>, { failure: unknown }>['failure']

const REFUSALS: {
  readonly [K in PutFailure['kind']]: (
    failure: Extract<PutFailure, { kind: K }>,
  ) => ToolPrimitiveFailure
} = {
  'too-large': ({ limit }) => ({
    kind: 'too-large',
    reason: `over the ${limit} byte limit of media for this type`,
  }),
  'over-budget': () => ({ kind: 'too-large', reason: 'over the image budget of media' }),
  'unsupported-type': () => ({ kind: 'unsupported', reason: 'media does not take this type' }),
  'type-mismatch': () => ({ kind: 'invalid', reason: 'the bytes are not of the named type' }),
}

function refusalOf(failure: Refusal): ToolPrimitiveFailure {
  if (failure.kind === 'unavailable')
    return {
      kind: 'unavailable',
      operation: PUT,
      reason: `media: ${failure.dependency} is unavailable${failure.reason === undefined ? '' : `: ${failure.reason}`}`,
    }
  if (failure.kind === 'outcome-unknown')
    return {
      kind: 'unknown',
      operation: PUT,
      reason: 'media did not say whether the product was stored',
    }
  return (REFUSALS[failure.kind] as (failure: PutFailure) => ToolPrimitiveFailure)(failure)
}

type HoldRefusal = Extract<Awaited<ReturnType<Custody['hold']>>, { failure: unknown }>['failure']

function holdRefusalOf(failure: HoldRefusal): ToolPrimitiveFailure {
  switch (failure.kind) {
    case 'invalid-reference':
      return { kind: 'invalid', reason: 'the reference is not a medium of this tenant' }
    case 'unavailable':
      return {
        kind: 'unavailable',
        operation: HOLD,
        reason: `media: ${failure.dependency} is unavailable`,
      }
    case 'outcome-unknown':
      return { kind: 'unknown', operation: HOLD, reason: 'media did not say whether it holds it' }
  }
}

function readRefusalOf(
  failure: VariantFailure | Readonly<{ kind: 'unavailable'; dependency: string }>,
): ToolPrimitiveFailure {
  switch (failure.kind) {
    case 'invalid-reference':
      return { kind: 'invalid', reason: NOT_A_MEDIUM }
    case 'material-unavailable':
      return { kind: 'unavailable', operation: READ, reason: NOT_READABLE_YET }
    case 'too-large':
      return { kind: 'too-large', reason: 'the original is over what media reads in one piece' }
    case 'unavailable':
      return {
        kind: 'unavailable',
        operation: READ,
        reason: `media: ${failure.dependency} is unavailable`,
      }
  }
}

async function* once(bytes: Uint8Array): AsyncIterable<Uint8Array> {
  yield bytes
}

const ABSENT = (operation: string) =>
  ({ failure: { kind: 'unavailable', operation, reason: 'media is not there' } }) as const

/** Stores for Tool what a call produced: custody takes it and holds it for the call in one step;
 * or holds for the call a product that was stored by another owner. */
export function createToolMediaStore<P>(
  custody: () => Pick<Custody, 'put' | 'hold'> | undefined,
  variants: () => Pick<Variants, 'open'> | undefined,
): ToolMediaStore<P> {
  return {
    async put({ tenant, holder, mediaType, bytes, declaredBytes }) {
      const media = custody()
      if (media === undefined) return ABSENT(PUT)
      const stored = await media.put({
        tenant,
        mediaType,
        bytes: bytes instanceof Uint8Array ? once(bytes) : bytes,
        ...(declaredBytes === undefined ? {} : { declaredBytes }),
        holder,
      })
      return 'ok' in stored ? stored : { failure: refusalOf(stored.failure) }
    },
    async hold({ tenant, holder, ref }) {
      const media = custody()
      if (media === undefined) return ABSENT(HOLD)
      const held = await media.hold({ tenant, ref, holder })
      return 'ok' in held
        ? { ok: { ref, facts: held.ok.facts } }
        : { failure: holdRefusalOf(held.failure) }
    },
    async read({ tenant, ref }) {
      const media = variants()
      if (media === undefined) return ABSENT(READ)
      const opened = await media.open({ tenant, ref, target: null })
      return 'ok' in opened
        ? { ok: { mediaType: opened.ok.mediaType, bytes: opened.ok.bytes } }
        : { failure: readRefusalOf(opened.failure) }
    },
  }
}
