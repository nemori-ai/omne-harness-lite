import { succeed, type Outcome } from '@omne-harness/operation-result'
import type { ModelTextTokenizer, TokenizationFailure, TokenizerDefinition } from './tokenizer.ts'

/** Where the tokenizer of a definition is lent from; what is lent is given back when the counting is done. */
export interface TokenizerSource {
  acquire(
    definition: TokenizerDefinition,
    signal: AbortSignal,
  ): Outcome<
    Readonly<{ tokenizer: ModelTextTokenizer; release(): Promise<unknown> }>,
    TokenizationFailure
  >
}

/** The tokens of each text by one tokenizer, in the order given; an unpaired surrogate counts as what stands for it when sent. */
export async function countTexts(
  source: TokenizerSource,
  definition: TokenizerDefinition,
  texts: readonly string[],
): Promise<Outcome<readonly number[], TokenizationFailure>> {
  const lent = source.acquire(definition, new AbortController().signal)
  if ('failure' in lent) return lent
  try {
    const counts: number[] = []
    for (const text of texts) {
      if (text === '') {
        counts.push(0)
        continue
      }
      const counted = await lent.ok.tokenizer.count([{ kind: 'text', text: text.toWellFormed() }])
      if ('failure' in counted) return counted
      counts.push(Number(counted.ok.tokens))
    }
    return succeed(counts)
  } finally {
    await lent.ok.release()
  }
}
