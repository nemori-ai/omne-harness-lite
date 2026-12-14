import type { ContentBlock, ContentReference } from '@omne-harness/content-block'
import type { EngineAccess, Media } from '@omne-harness/media-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { takesNatively, type TakenAsItIs } from '@omne-harness/request-context-contract'
import { written } from './written.ts'

type Tenant = Parameters<Media['representations']['read']>[0]['tenant']
type Unavailable = Readonly<{ kind: 'unavailable'; owner: string; diagnostic: string }>
type Referring = Extract<ContentBlock, { ref: ContentReference }>
type Ensure = Pick<Media['representations'], 'ensure'>

// Written in the shape of Agent's adoption port, without this member knowing Agent.
export type ResultRepresentationReads<P> = Readonly<{
  prepare(
    input: Readonly<{
      principal: P
      tenant: Tenant
      blocks: readonly ContentBlock[]
      capability: TakenAsItIs
      signal: AbortSignal
    }>,
  ): Promise<Outcome<readonly ContentBlock[], Unavailable>>
}>

/** formal.md T2: a block the model sees, without a snapshot and not taken as it is, gets the representation made. */
function wanting(block: ContentBlock, capability: TakenAsItIs): block is Referring {
  return (
    'ref' in block &&
    block.visibility.toModel &&
    block.snapshot === undefined &&
    !takesNatively(capability, block)
  )
}

/** A failure is no fact: the block stays as it came, and the request gives a note in its place. */
async function represented(
  representations: Ensure,
  access: EngineAccess,
  block: Referring,
  signal: AbortSignal,
): Promise<ContentBlock> {
  const ensured = await representations.ensure({ access, ref: block.ref, signal })
  if ('failure' in ensured || ensured.ok.kind !== 'done') return block
  return { ...block, ...written(ensured.ok.representation) } as Referring
}

export function createResultRepresentations<P>(
  media: () => Readonly<{ representations: Ensure }> | undefined,
): ResultRepresentationReads<P> {
  return {
    async prepare({ principal, tenant, blocks, capability, signal }) {
      if (!blocks.some(block => wanting(block, capability))) return succeed(blocks)
      const face = media()
      if (face === undefined)
        return fail({
          kind: 'unavailable',
          owner: 'media',
          diagnostic: 'the custody of media is not there',
        })
      const access = { tenant, principal }
      const made: ContentBlock[] = []
      for (const block of blocks)
        made.push(
          wanting(block, capability)
            ? await represented(face.representations, access, block, signal)
            : block,
        )
      return succeed(made)
    },
  }
}
