import { Tiktoken } from 'js-tiktoken/lite'
import type { TokenizerDefinition } from '@omne-harness/model-contract'
import type {
  TokenizationFailure,
  TokenizationSegment,
} from '@omne-harness/model-contract/provider'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { adoptionProblem } from './adoption.ts'
import type { NativePieceCacheInstance, NativeTokenizerBinding } from './native-operator.ts'
import { createRanksOrdinaryCounter } from './ordinary-counter.ts'
import type { TiktokenResources } from './resources.ts'
import type { PieceCachePort } from './piece-cache.ts'
import { frozenDefinition } from './definition.ts'

type Count = Outcome<Readonly<{ tokens: string }>, TokenizationFailure>

export type WorkerTokenizer = Readonly<{
  definition: TokenizerDefinition
  count(
    input: readonly TokenizationSegment[],
    lease: number,
    cache: PieceCachePort,
    cancelled: () => void,
    cancellationBytes?: Uint8Array,
  ): Count
}>

export type WorkerTokenizerOptions = Readonly<{
  binding?: NativeTokenizerBinding | null
  nativeCache?: NativePieceCacheInstance
}>

function unavailable(diagnostic: string): Outcome<never, TokenizationFailure> {
  return fail({ kind: 'unavailable', diagnostic })
}

function nativeTextCounter(
  nativeCache: NativePieceCacheInstance,
  countOffsets: NonNullable<ReturnType<typeof createRanksOrdinaryCounter>['countOffsets']>,
  patStr: string,
): (lease: number, text: string, cancellationBytes?: Uint8Array) => number {
  let openedPattern: RegExp | undefined
  return (lease, text, cancellationBytes) => {
    if (text === '') return 0
    openedPattern ??= new RegExp(patStr, 'ug')
    openedPattern.lastIndex = 0
    const boundaries: number[] = []
    for (const match of text.matchAll(openedPattern))
      boundaries.push(match.index, match.index + match[0].length)
    if (boundaries.length === 0) return 0
    return countOffsets(nativeCache, lease, text, boundaries, cancellationBytes)
  }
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
  options?: WorkerTokenizerOptions,
): Outcome<WorkerTokenizer, TokenizationFailure> {
  const mismatch = adoptionProblem(resources)
  if (mismatch !== undefined) return unavailable(mismatch)
  const { patStr, specialTokens, bpeRanks } = resources.ranks
  const binding = options?.binding
  const ordinary = createRanksOrdinaryCounter(
    resources.ranks,
    () =>
      new Tiktoken({
        pat_str: patStr,
        special_tokens: { ...specialTokens },
        bpe_ranks: bpeRanks,
      }),
    binding,
  )
  const nativeCache = options?.nativeCache
  const nativeText =
    nativeCache === undefined || ordinary.countOffsets === undefined
      ? undefined
      : nativeTextCounter(nativeCache, ordinary.countOffsets, patStr)
  const allowed: ReadonlySet<string> = new Set(Object.keys(resources.specialTokens))
  const tokenizer: WorkerTokenizer = {
    definition: frozenDefinition(resources.definition),
    count: (input, lease, cache, cancelled, cancellationBytes) => {
      if (nativeText !== undefined)
        return countSegments(text => nativeText(lease, text, cancellationBytes), allowed, input)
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
