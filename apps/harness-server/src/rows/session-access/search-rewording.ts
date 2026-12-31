import type { Context } from '@deepseek-ai/cordis'
import { REASONING_EFFORTS, type Ranking } from '@omne-harness/model-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SearchRereading, SearchRewording } from '@omne-harness/session-access'
import { rewordedBy, rewordingOf, snippetText, type ModelAsk } from '@omne-harness/session-search'
import { z } from 'zod'
import { searchRewordingPrincipalsKey } from '../../entry/search-rewording-principals.ts'
import { askerOf } from '../model-tools/asker.ts'
import { modelToolsHolder } from '../model-tools/holder.ts'

const whole = z.int().positive()

/** Which model gives other words for a search in the history, and within what. Null: none is asked. */
export const searchRewordingConfig = z
  .strictObject({
    model: z.string().min(1).default('anthropic/claude-haiku-5.5'),
    /** What a model thinks takes from its output, so it is named, except where the model has none. */
    effort: z.enum(REASONING_EFFORTS).nullable().default('low'),
    waitMs: whole.default(15_000),
    maxOutputTokens: whole.default(4_000),
    /** Languages it is asked for at most, and words for each. */
    languages: whole.default(8),
    words: whole.default(16),
  })
  .nullable()
  .prefault({})
export type SearchRewordingConfig = z.output<typeof searchRewordingConfig>

/** Which rerank model puts the first hits in order, for whoever turns that on, and how many. Null: nobody can. */
export const searchRereadingConfig = z
  .strictObject({
    model: z.string().min(1).default('mongodb/rerank-3'),
    waitMs: whole.default(15_000),
    hits: whole.default(30),
  })
  .nullable()
  .prefault({})
export type SearchRereadingConfig = z.output<typeof searchRereadingConfig>

const ASKER = 'history-search'

/** The caller as the tenant of the person who searches: a login makes no call itself. */
function askerFor(ctx: Context) {
  const { asking } = modelToolsHolder(ctx)
  const work = ctx.get(searchRewordingPrincipalsKey, false)
  if (asking === null || work === undefined) return undefined
  return (tenant: TenantId) => {
    const principal = work.forTenant(tenant)
    if (principal === undefined) return undefined
    return askerOf(ctx, asking, { principal, tenant }, { work: ASKER, asker: ASKER })
  }
}

const refused = (ctx: Context, model: string, why: string) =>
  ctx.logger(ASKER).warn('%s was not asked for a search: %s', model, why)

/** A deployment without that model has no other words. */
export function searchRewording(
  ctx: Context,
  config: SearchRewordingConfig,
): SearchRewording | undefined {
  const askers = askerFor(ctx)
  if (config === null || askers === undefined) return undefined
  const { model, effort, waitMs, maxOutputTokens } = config
  const thinking = effort === null ? {} : { reasoningEffort: effort }
  return {
    async reword({ text, languages, tenant }) {
      const ask: ModelAsk = rewordingOf(text, languages, config)
      const input = { model, ...ask, maxOutputTokens, ...thinking }
      const answer = await askers(tenant)?.ask('chat', input, waitMs)
      if (answer?.kind === 'done')
        return rewordedBy((answer.value as { reply: string }).reply, text, config)
      if (answer?.kind !== 'refused') return null
      refused(ctx, model, answer.why)
      return { words: [], said: [] }
    },
  }
}

export function searchRereading(
  ctx: Context,
  config: SearchRereadingConfig,
  isOn: (tenant: TenantId) => Promise<boolean>,
): SearchRereading | undefined {
  const askers = askerFor(ctx)
  if (config === null || askers === undefined) return undefined
  const { model, waitMs, hits } = config
  return {
    reads: async tenant => ((await isOn(tenant)) ? hits : 0),
    async reread({ tenant, text, passages }) {
      const input = { model, query: text, documents: passages.map(snippetText) }
      const answer = await askers(tenant)?.ask('rerank', input, waitMs)
      if (answer?.kind === 'done')
        return (answer.value as { ranking: Ranking }).ranking.map(({ document }) => document)
      if (answer?.kind === 'refused') refused(ctx, model, answer.why)
      return null
    },
  }
}
