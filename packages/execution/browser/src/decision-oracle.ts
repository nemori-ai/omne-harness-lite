import type { OutlineItem } from '@omne-harness/execution-environment-contract'

/** Optional narrow port for semantic candidate reranking and untrusted-content safety screening. */
export type BrowserDecisionOracle = Readonly<{
  rerank?(input: {
    readonly query: string
    readonly role: string | null
    readonly candidates: readonly OutlineItem[]
    readonly limit: number
  }): Promise<readonly string[] | null>
  screenInjection?(input: { readonly url: string; readonly excerpt: string }): Promise<{
    readonly injection: boolean
    readonly confidence: number
  } | null>
}>

let activeOracle: BrowserDecisionOracle | null = null

export function setBrowserDecisionOracle(oracle: BrowserDecisionOracle | null): () => void {
  const previous = activeOracle
  activeOracle = oracle
  return () => {
    activeOracle = previous
  }
}

export const currentBrowserDecisionOracle = (): BrowserDecisionOracle | null => activeOracle
