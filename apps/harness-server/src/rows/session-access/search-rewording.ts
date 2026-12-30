import type { Context } from '@deepseek-ai/cordis'
import { REASONING_EFFORTS } from '@omne-harness/model-contract'
import type { SearchRewording } from '@omne-harness/session-access'
import { rewordedBy, rewordingOf } from '@omne-harness/session-search'
import { z } from 'zod'
import { searchRewordingPrincipalsKey } from '../../entry/search-rewording-principals.ts'
import { askerOf } from '../model-tools/asker.ts'
import { modelToolsHolder } from '../model-tools/holder.ts'

const whole = z.int().positive()

/** Which model gives other words for a search in the history, and within what. Null: none is asked. `effort`: what a model thinks takes from its output, so it is named, except where the model has none. */
export const searchRewordingConfig = z
  .strictObject({
    model: z.string().min(1).default('anthropic/claude-haiku-5.5'),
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

const ASKER = 'history-search'

/** A model asked for the tenant of the person who searches: a login makes no call itself. A deployment without that model has no other words. */
export function searchRewording(
  ctx: Context,
  config: SearchRewordingConfig,
): SearchRewording | undefined {
  const { asking } = modelToolsHolder(ctx)
  const work = ctx.get(searchRewordingPrincipalsKey, false)
  if (config === null || asking === null || work === undefined) return undefined
  const { model, effort, waitMs, maxOutputTokens } = config
  const thinking = effort === null ? {} : { reasoningEffort: effort }
  return {
    async reword({ text, languages, tenant }) {
      const principal = work.forTenant(tenant)
      if (principal === undefined) return null
      const asker = askerOf(ctx, asking, { principal, tenant }, { work: ASKER, asker: ASKER })
      const { system, prompt, output } = rewordingOf(text, languages, config)
      const chat = { model, system, prompt, output, maxOutputTokens, ...thinking }
      const asked = await asker.ask('chat', chat, waitMs)
      if (asked.kind === 'done')
        return rewordedBy((asked.value as { reply: string }).reply, text, config)
      if (asked.kind !== 'refused') return null
      ctx.logger(ASKER).warn('no other words for a search from %s: %s', model, asked.why)
      return { words: [], said: [] }
    },
  }
}
