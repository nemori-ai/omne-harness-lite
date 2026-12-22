import type { OutlineItem } from '@omne-harness/browser-contract'

/** Optional narrow port for semantic candidate reranking when lexical lookup is empty or ambiguous. */
export type BrowserDecisionOracle = Readonly<{
  rerank?(input: {
    /** The scope the tabs belong to: whose work the rerank is. */
    readonly scope: string
    readonly query: string
    readonly role: string | null
    readonly candidates: readonly OutlineItem[]
    readonly limit: number
  }): Promise<readonly string[] | null>
}>
