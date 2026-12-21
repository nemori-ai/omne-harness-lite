import type { OutlineItem } from '@omne-harness/execution-environment-contract'

/** Optional narrow port for semantic candidate reranking when lexical lookup is empty or ambiguous. */
export type BrowserDecisionOracle = Readonly<{
  rerank?(input: {
    readonly query: string
    readonly role: string | null
    readonly candidates: readonly OutlineItem[]
    readonly limit: number
  }): Promise<readonly string[] | null>
}>
