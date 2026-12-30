import type { Context } from '@deepseek-ai/cordis'
import { REASONING_EFFORTS } from '@omne-harness/model-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SearchRereading, SearchRewording } from '@omne-harness/session-access'
import {
  rereadBy,
  rereadingOf,
  rewordedBy,
  rewordingOf,
  type ModelAsk,
} from '@omne-harness/session-search'
import { z } from 'zod'
import { searchRewordingPrincipalsKey } from '../../entry/search-rewording-principals.ts'
import { askerOf } from '../model-tools/asker.ts'
import { modelToolsHolder } from '../model-tools/holder.ts'

const whole = z.int().positive()

const asked = {
  model: z.string().min(1).default('anthropic/claude-haiku-5.5'),
  /** What a model thinks takes from its output, so it is named, except where the model has none. */
  effort: z.enum(REASONING_EFFORTS).nullable().default('low'),
  waitMs: whole.default(15_000),
  maxOutputTokens: whole.default(4_000),
}

/** Which model gives other words for a search in the history, and within what. Null: none is asked. */
export const searchRewordingConfig = z
  .strictObject({
    ...asked,
    /** Languages it is asked for at most, and words for each. */
    languages: whole.default(8),
    words: whole.default(16),
  })
  .nullable()
  .prefault({})
export type SearchRewordingConfig = z.output<typeof searchRewordingConfig>

/** Which model reads the first hits to put them in order, for whoever turns that on, and how many. Null: nobody can. */
export const searchRereadingConfig = z
  .strictObject({ ...asked, hits: whole.default(30) })
  .nullable()
  .prefault({})
export type SearchRereadingConfig = z.output<typeof searchRereadingConfig>

const ASKER = 'history-search'

/** A model asked for the tenant of the person who searches: a login makes no call itself. A reply, or why there is none. */
function smallModel(
  ctx: Context,
  config: Omit<NonNullable<SearchRewordingConfig>, 'languages' | 'words'>,
) {
  const { asking } = modelToolsHolder(ctx)
  const work = ctx.get(searchRewordingPrincipalsKey, false)
  if (asking === null || work === undefined) return undefined
  const { model, effort, waitMs, maxOutputTokens } = config
  const thinking = effort === null ? {} : { reasoningEffort: effort }
  return async (tenant: TenantId, ask: ModelAsk) => {
    const principal = work.forTenant(tenant)
    if (principal === undefined) return 'none' as const
    const asker = askerOf(ctx, asking, { principal, tenant }, { work: ASKER, asker: ASKER })
    const answer = await asker.ask('chat', { model, ...ask, maxOutputTokens, ...thinking }, waitMs)
    if (answer.kind === 'done') return { reply: (answer.value as { reply: string }).reply }
    if (answer.kind !== 'refused') return 'none' as const
    ctx.logger(ASKER).warn('%s was not asked for a search: %s', model, answer.why)
    return 'refused' as const
  }
}

/** A deployment without that model has no other words. */
export function searchRewording(
  ctx: Context,
  config: SearchRewordingConfig,
): SearchRewording | undefined {
  const ask = config === null ? undefined : smallModel(ctx, config)
  if (config === null || ask === undefined) return undefined
  return {
    async reword({ text, languages, tenant }) {
      const answer = await ask(tenant, rewordingOf(text, languages, config))
      if (answer === 'none') return null
      return answer === 'refused' ? { words: [], said: [] } : rewordedBy(answer.reply, text, config)
    },
  }
}

export function searchRereading(
  ctx: Context,
  config: SearchRereadingConfig,
  isOn: (tenant: TenantId) => Promise<boolean>,
): SearchRereading | undefined {
  const ask = config === null ? undefined : smallModel(ctx, config)
  if (config === null || ask === undefined) return undefined
  return {
    reads: async tenant => ((await isOn(tenant)) ? config.hits : 0),
    async reread({ tenant, text, passages }) {
      const answer = await ask(tenant, rereadingOf(text, passages))
      return typeof answer === 'string' ? null : rereadBy(answer.reply, [...passages.keys()])
    },
  }
}
