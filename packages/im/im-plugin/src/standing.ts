import type { Context } from '@deepseek-ai/cordis'
import { imExchangesKey } from '@omne-harness/im-cordis-contract/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SupplyAnswer } from '@omne-harness/runtime-context-contract'
import {
  listedWorkContribution,
  type ListedWork,
} from '@omne-harness/session-cordis-contract/cordis'

/** The need the condition of `follow` reads: the conversations that spoke first somewhere, where it is not over. */
export const ASKED_NEED = 'im.asked'
export const askedSessions = (ctx: Context) =>
  listedWorkContribution({
    key: ASKED_NEED,
    need: ASKED_NEED,
    purpose: 'The conversations that asked a colleague something on the company IM',
    async read(tenant: TenantId): Promise<SupplyAnswer<ListedWork>> {
      const text = tenantCodec.encode(tenant)
      const im = ctx.get(imExchangesKey, false)
      const read = text.ok ? await im?.exchanges.sessions(text.value, 'work') : undefined
      return read?.kind === 'read'
        ? { kind: 'value', value: read.value.map(line => ({ line, says: null })) }
        : { kind: 'unavailable' }
    },
  })

/** When a command that names it can be used: data the one who takes the calls judges. */
export const imConditions = {
  'im-asked': {
    when: [{ listed: ASKED_NEED }],
    says: 'this conversation has nothing going on with a colleague: speak first with IM send',
  },
} as const
