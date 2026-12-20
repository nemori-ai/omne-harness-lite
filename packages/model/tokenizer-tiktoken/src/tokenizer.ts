import { Tiktoken } from 'js-tiktoken/lite'
import type { TokenizerDefinition } from '@omne-harness/model-contract'
import type {
  TokenizationFailure,
  TokenizationSegment,
} from '@omne-harness/model-contract/provider'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { adoptionProblem } from './adoption.ts'
import { createRanksOrdinaryCounter } from './ordinary-counter.ts'
import type { TiktokenResources } from './resources.ts'
import type { PieceCache } from './piece-cache.ts'
import { frozenDefinition } from './definition.ts'

type Count = Outcome<Readonly<{ tokens: string }>, TokenizationFailure>

export type WorkerTokenizer = Readonly<{
  definition: TokenizerDefinition
  count(
    input: readonly TokenizationSegment[],
    lease: number,
    cache: PieceCache,
    cancelled: () => void,
    cancellationBytes?: Uint8Array,
  ): Count
}>

function unavailable(diagnostic: string): Outcome<never, TokenizationFailure> {
  return fail({ kind: 'unavailable', diagnostic })
}

function countSegments(
  textTokens: (text: string) => number,
  specialTokens: ReadonlySet<string>,
  input: readonly TokenizationSegment[],
): Count {
  let total = 0
  let run = ''
  for (const segment of input) {
    switch (segment.kind) {
      case 'text':
        if (!segment.text.isWellFormed())
          return fail({ kind: 'invalid', reason: 'a text segment is not well-formed Unicode' })
        run += segment.text
        break
      case 'special-token':
        if (!specialTokens.has(segment.name))
          return fail({ kind: 'unsupported-token', name: segment.name })
        total += textTokens(run) + 1
        run = ''
        break
      default: {
        const _exhaustive: never = segment
        return fail({ kind: 'invalid', reason: `unknown segment ${JSON.stringify(_exhaustive)}` })
      }
    }
  }
  total += textTokens(run)
  return succeed({ tokens: String(total) })
}

export function createWorkerTokenizer(
  resources: TiktokenResources,
): Outcome<WorkerTokenizer, TokenizationFailure> {
  const mismatch = adoptionProblem(resources)
  if (mismatch !== undefined) return unavailable(mismatch)
  const { patStr, specialTokens, bpeRanks } = resources.ranks
  const ordinary = createRanksOrdinaryCounter(
    resources.ranks,
    () =>
      new Tiktoken({
        pat_str: patStr,
        special_tokens: { ...specialTokens },
        bpe_ranks: bpeRanks,
      }),
  )
  const allowed: ReadonlySet<string> = new Set(Object.keys(resources.specialTokens))
  const tokenizer: WorkerTokenizer = {
    definition: frozenDefinition(resources.definition),
    count: (input, lease, cache, cancelled, cancellationBytes) => {
      const reuse = Object.assign(
        (piece: Readonly<{ text: string; calculate: () => number }>) =>
          cache.count(lease, piece.text, piece.calculate),
        {
          peek: (text: string) => cache.peek(lease, text),
          store: (text: string, tokens: number) => cache.recordMiss(lease, text, tokens),
        },
      )
      return countSegments(
        text => ordinary(text, reuse, cancelled, cancellationBytes),
        allowed,
        input,
      )
    },
  }
  return succeed(Object.freeze(tokenizer))
}
