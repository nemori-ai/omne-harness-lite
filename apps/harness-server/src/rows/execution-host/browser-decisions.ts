import type { Context } from '@deepseek-ai/cordis'
import type { BrowserDecisionOracle } from '@omne-harness/browser'
import type { OutlineItem } from '@omne-harness/execution-environment-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { DecisionAnswer } from '@omne-harness/model-contract'
import { createNetworkResources, type NetworkResources } from '@omne-harness/pi-ai-transport'
import { createDecisions, type Decisions } from '@omne-harness/pi-ai-transport/decisions'
import { providerRoutes } from '../../assets/model-providers.ts'
import { providerKeyOf, type ProviderKey } from '../../assets/provider-keys.ts'
import { settingsSecretCustodyKey } from '../secret-custody/index.ts'

export const DEFAULT_BROWSER_DECISIONS_MODEL = 'typesafe/jev-1.14'
const DEFAULT_TIMEOUT_MS = 8_000
const MAX_CANDIDATES = 32
const MAX_REQUEST_BYTES = 32_768
const RESPONSE_LIMITS = Object.freeze({
  maxBytes: 65_536,
  maxDepth: 8,
  maxItems: 256,
  maxMembers: 64,
  maxStringLength: 8_192,
  maxNumberLength: 32,
})

export type BrowserDecisionsConfig = Readonly<{
  model?: string
  timeoutMs?: number
  decisions?: Decisions
}>

const OPENROUTER_ROUTE = providerRoutes({})['openrouter']

function usableKey(key: ProviderKey): string | undefined {
  return key.kind === 'key' && key.value.trim() !== '' ? key.value : undefined
}

function clientOf(
  readKey: () => ProviderKey,
  network: NetworkResources,
  timeoutMs: number,
): Decisions | null {
  if (OPENROUTER_ROUTE === undefined) return null
  return createDecisions({
    network,
    route: OPENROUTER_ROUTE,
    credential: {
      read() {
        const value = usableKey(readKey())
        return value === undefined ? undefined : new Map([['apiKey', value]])
      },
    },
    timeoutMs,
    maxRequestBytes: MAX_REQUEST_BYTES,
    maxQuestions: 4,
    responseLimits: RESPONSE_LIMITS,
  })
}

function buildCriteria(candidates: readonly OutlineItem[]) {
  const criteria: Record<string, string> = {}
  const refById: Record<string, string> = {}
  const items = candidates.map((candidate, index) => {
    const id = `e${String(index + 1)}`
    refById[id] = candidate.ref
    criteria[id] = `${candidate.role}: ${candidate.name}`
    return { id, role: candidate.role, name: candidate.name }
  })
  criteria['none'] = 'None matches the query'
  return { criteria, refById, items }
}

function rankedRefsOf(
  answer: DecisionAnswer | undefined,
  refById: Readonly<Record<string, string>>,
  limit: number,
): readonly string[] | null {
  if (answer === undefined || answer.type !== 'choice') return null
  const ids =
    answer.probabilities !== undefined
      ? Object.entries(answer.probabilities)
          .filter(([key]) => key !== 'none')
          .toSorted((a, b) => b[1] - a[1])
          .slice(0, Math.max(1, limit))
          .map(([key]) => key)
      : answer.choice !== 'none'
        ? [answer.choice]
        : []
  return ids.map(id => refById[id]).filter((ref): ref is string => ref !== undefined)
}

/** Semantic candidate reranking over pi-ai-transport Decisions using the tenant's OpenRouter key. */
export function createBrowserDecisionsOracle(
  readKey: () => ProviderKey,
  network: NetworkResources,
  config: BrowserDecisionsConfig = {},
): BrowserDecisionOracle {
  const model = config.model ?? DEFAULT_BROWSER_DECISIONS_MODEL
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const client = config.decisions ?? clientOf(readKey, network, timeoutMs)

  return {
    async rerank({ query, role, candidates, limit }) {
      if (client === null || candidates.length < 2) return null
      if (config.decisions === undefined && usableKey(readKey()) === undefined) return null
      const { criteria, refById, items } = buildCriteria(candidates.slice(0, MAX_CANDIDATES))
      const result = await client.decide(
        {
          model,
          state: {
            task: 'Select the best matching web UI element for the user query.',
            query,
            preferred_role: role ?? 'any',
            candidates: items,
          },
          questions: {
            best: {
              type: 'choice',
              instructions: `Select the candidate element id that best matches query "${query}".`,
              criteria,
            },
          },
        },
        AbortSignal.timeout(timeoutMs),
      )
      return 'ok' in result ? rankedRefsOf(result.ok.answers['best'], refById, limit) : null
    },
  }
}

const MISSING_KEY: ProviderKey = Object.freeze({ kind: 'missing' })

export function browserDecisionsFor(
  ctx: Context,
  config: BrowserDecisionsConfig = {},
): (tenant: string) => BrowserDecisionOracle | undefined {
  const network = createNetworkResources({
    maxConnections: 8,
    idleConnectionTimeoutMs: 30_000,
  })
  ctx.effect(() => () => void network.close(), 'execution-host.browser-decisions-network')
  return (tenantText: string) => {
    const decoded = tenantCodec.parse(tenantText)
    if (!decoded.ok) return undefined
    const tenant: TenantId = decoded.value
    return createBrowserDecisionsOracle(
      () => {
        const custody = ctx.get(settingsSecretCustodyKey, false)
        return custody === undefined ? MISSING_KEY : providerKeyOf('openrouter', custody)(tenant)
      },
      network,
      config,
    )
  }
}
