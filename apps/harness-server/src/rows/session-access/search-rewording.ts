import type { Context } from '@deepseek-ai/cordis'
import type { SearchRewording } from '@omne-harness/session-access'
import { rewordingOf, wordsOf } from '@omne-harness/session-search'
import { z } from 'zod'
import { searchRewordingPrincipalsKey } from '../../entry/search-rewording-principals.ts'
import { askerOf } from '../model-tools/asker.ts'
import { modelToolsHolder } from '../model-tools/holder.ts'

const whole = z.int().positive()

/** Which model gives other words for a search in the history, and within what. Null: none is asked. */
export const searchRewordingConfig = z
  .strictObject({
    model: z.string().min(1).default('anthropic/claude-haiku-5.5'),
    waitMs: whole.default(8_000),
    maxOutputTokens: whole.default(600),
    titles: whole.default(18),
    words: whole.default(24),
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
  const { model, waitMs, maxOutputTokens } = config
  return {
    async wordsFor({ text, titles, tenant }) {
      const principal = work.forTenant(tenant)
      if (principal === undefined) return null
      const asker = askerOf(ctx, asking, { principal, tenant }, { work: ASKER, asker: ASKER })
      const { system, prompt, output } = rewordingOf(text, titles, config)
      const chat = { model, system, prompt, output, maxOutputTokens }
      const asked = await asker.ask('chat', chat, waitMs)
      if (asked.kind === 'done')
        return wordsOf((asked.value as { reply: string }).reply, text, config)
      if (asked.kind !== 'refused') return null
      ctx.logger(ASKER).warn('no other words for a search from %s: %s', model, asked.why)
      return []
    },
  }
}
