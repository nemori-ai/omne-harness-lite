import type { ContentReference, Media, Preprocess } from '@omne-harness/media-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'

// The answer is written in the shape a loop records; Agent's port takes it as it is, without this member knowing Agent.
type Plain =
  | null
  | boolean
  | number
  | string
  | readonly Plain[]
  | Readonly<{ [key: string]: Plain }>
type Tenant = Parameters<Media['custody']['describe']>[0]['tenant']
type Answer =
  | Readonly<{ kind: 'result'; data: Readonly<Record<string, Plain>> }>
  | Readonly<{ kind: 'failed'; reason: string }>
type Unavailable = Readonly<{ kind: 'unavailable'; owner: string; diagnostic: string }>

export type LoopMediaReads<P> = Readonly<{
  represent(
    input: Readonly<{
      principal: P
      tenant: Tenant
      ref: ContentReference
      as: 'original' | 'text'
    }>,
  ): Promise<Outcome<Answer, Unavailable>>
}>

const OWNER = 'media'
const down = (diagnostic: string) =>
  fail<Unavailable>({ kind: 'unavailable', owner: OWNER, diagnostic })
const plain = (value: unknown) =>
  JSON.parse(JSON.stringify(value)) as Readonly<Record<string, Plain>>

function textOf(state: Preprocess, ref: ContentReference): Answer {
  switch (state.kind) {
    case 'done': {
      const { representation } = state
      if (representation.outcome === 'inconvertible')
        return { kind: 'failed', reason: `inconvertible: ${representation.reason ?? 'unknown'}` }
      const { text } = representation
      return {
        kind: 'result',
        data: typeof text === 'string' ? { as: 'text', text } : { as: 'text', ref: plain(text) },
      }
    }
    case 'failed':
      return { kind: 'failed', reason: state.reason }
    case 'not-needed':
      return { kind: 'failed', reason: `no text: ${ref.mediaType} needs no conversion` }
    default:
      return { kind: 'failed', reason: `the text is ${state.kind}` }
  }
}

/** A medium as a loop node asks for it: the original's reference and facts, or its text, made once if not yet made. */
export function createLoopMedia<P>(
  media: () => Pick<Media, 'custody' | 'representations'> | undefined,
): LoopMediaReads<P> {
  return {
    async represent({ principal, tenant, ref, as }) {
      const face = media()
      if (face === undefined) return down('media is unavailable')
      if (as === 'original') {
        const described = await face.custody.describe({ tenant, ref })
        if ('failure' in described)
          return described.failure.kind === 'invalid-reference'
            ? succeed({ kind: 'failed', reason: 'invalid-reference' })
            : down(described.failure.kind)
        return succeed({
          kind: 'result',
          data: { as: 'original', ref: plain(ref), ...plain(described.ok) },
        })
      }
      const access = { tenant, principal }
      const made = await face.representations.ensure({
        access,
        ref,
        signal: new AbortController().signal,
      })
      if ('failure' in made)
        return made.failure.kind === 'invalid-reference'
          ? succeed({ kind: 'failed', reason: 'invalid-reference' })
          : down(made.failure.kind)
      return succeed(textOf(made.ok, ref))
    },
  }
}
