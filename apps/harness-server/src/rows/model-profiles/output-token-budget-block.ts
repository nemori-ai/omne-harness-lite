import type { Context } from '@deepseek-ai/cordis'
import {
  chatNeedOf,
  OUTPUT_TOKEN_BUDGET_KEY,
  outputTokenBudgetDescriptor,
  outputTokenBudgetOf,
  outputTokenBudgetSchema,
  type OutputTokenBudget,
} from '@omne-harness/model-contract'
import { modelProfilesKey } from '@omne-harness/model-cordis-contract/cordis'
import type { Adoption, SessionAccess } from '@omne-harness/session-contract'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import { REPLY_CAPACITY_BYTES } from '../../reply-limits.ts'
import { z } from 'zod'
import { contentDigest } from '../agent-adoptions/definition-mappings.ts'
import { outputTokenBudgetProducer } from './output-token-budget-producer.ts'

export const outputTokenBudgetBlock = Object.freeze({
  key: OUTPUT_TOKEN_BUDGET_KEY,
  producer: outputTokenBudgetProducer,
  declaration: outputTokenBudgetDescriptor,
})

export const MODEL_OUTPUT_TOKEN_BUDGET_BLOCK: Adoption = Object.freeze({
  owner: '@omne-harness/harness-server',
  name: 'model.output-token-budget-block',
  revision: '1',
  digest: contentDigest(z.toJSONSchema(outputTokenBudgetSchema)),
})

export async function outputTokenBudgetFor(
  ctx: Context,
  access: SessionAccess<unknown>,
): Promise<OutputTokenBudget | null | undefined> {
  const session = ctx.intercept(sessionKey, { caller: 'maintainer' }).get(sessionKey, false)
  const saved = await session?.work.readModelSelection(access)
  if (saved === undefined || !('ok' in saved)) return undefined
  const resolved = await ctx.get(modelProfilesKey, false)?.resolve({
    principal: access.principal,
    tenant: access.tenant,
    route: saved.ok.selection.name,
    required: chatNeedOf({ modalities: ['text'], source: saved.ok.source }),
  })
  if (resolved === undefined || !('ok' in resolved)) return undefined
  if (resolved.ok.kind !== 'resolved') return null
  return outputTokenBudgetOf(resolved.ok.profile.definition.context, REPLY_CAPACITY_BYTES)
}

/** The block as the release puts it on `session.context-blocks`. */
export const outputTokenBudgetSessionBlock = (ctx: Context) => ({
  born: outputTokenBudgetBlock,
  read: (access: SessionAccess<unknown>) => outputTokenBudgetFor(ctx, access),
})
