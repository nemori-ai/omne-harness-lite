import type { Context } from '@deepseek-ai/cordis'
import type { ImExchanges, ImRead } from '@omne-harness/im-contract'
import { imExchangesKey } from '@omne-harness/im-cordis-contract/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SupplyAnswer } from '@omne-harness/runtime-context-contract'
import {
  listedWorkContribution,
  type ListedWork,
} from '@omne-harness/session-cordis-contract/cordis'

async function listed(
  ctx: Context,
  tenant: TenantId,
  of: (im: ImExchanges) => (tenant: string) => Promise<ImRead<readonly string[]>>,
): Promise<SupplyAnswer<ListedWork>> {
  const text = tenantCodec.encode(tenant)
  const im = ctx.get(imExchangesKey, false)?.exchanges
  const read = text.ok && im !== undefined ? await of(im)(text.value) : undefined
  return read?.kind === 'read'
    ? { kind: 'value', value: read.value.map(line => ({ line, says: null })) }
    : { kind: 'unavailable' }
}

/** The need the condition of `follow` reads: the conversations that spoke first somewhere, where it is not over. */
export const ASKED_NEED = 'im.asked'
export const askedSessions = (ctx: Context) =>
  listedWorkContribution({
    key: ASKED_NEED,
    need: ASKED_NEED,
    purpose: 'The conversations that asked a colleague something on the company IM',
    read: tenant => listed(ctx, tenant, im => text => im.sessions(text, 'work')),
  })

/** The need the conditions of answering read: the conversations opened to answer colleagues in the name of the person. */
export const ANSWERING_NEED = 'im.answering'
export const answeringSessions = (ctx: Context) =>
  listedWorkContribution({
    key: ANSWERING_NEED,
    need: ANSWERING_NEED,
    purpose: 'The conversations that answer colleagues on the company IM in the name of the person',
    read: tenant => listed(ctx, tenant, im => im.answering),
  })

/** When a command that names it can be used: data the one who takes the calls judges. */
export const imConditions = {
  'im-asked': {
    when: [{ listed: ASKED_NEED }],
    says: 'this conversation has nothing going on with a colleague: speak first with IM send',
  },
  'im-answering': {
    when: [{ listed: ANSWERING_NEED }],
    says: 'only a conversation opened to answer colleagues for the user has this command',
  },
  'im-not-answering': {
    when: [{ notListed: ANSWERING_NEED }],
    says: 'this conversation answers colleagues for the user, and reaches nobody else: answer with IM propose',
  },
} as const
