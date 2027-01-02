import type { Context } from '@deepseek-ai/cordis'
import type { DraftsOnly, ImExchanges, ImRead } from '@omne-harness/im-contract'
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
  of: (im: ImExchanges) => (tenant: string) => Promise<ImRead<ListedWork>>,
): Promise<SupplyAnswer<ListedWork>> {
  const text = tenantCodec.encode(tenant)
  const im = ctx.get(imExchangesKey, false)?.exchanges
  const read = text.ok && im !== undefined ? await of(im)(text.value) : undefined
  return read?.kind === 'read' ? { kind: 'value', value: read.value } : { kind: 'unavailable' }
}
const lines = (read: ImRead<readonly string[]>): ImRead<ListedWork> =>
  read.kind === 'read'
    ? { kind: 'read', value: read.value.map(line => ({ line, says: null })) }
    : read

/** The need the condition of `follow` reads: the conversations that spoke first somewhere, where it is not over. */
export const ASKED_NEED = 'im.asked'
export const askedSessions = (ctx: Context) =>
  listedWorkContribution({
    key: ASKED_NEED,
    need: ASKED_NEED,
    purpose: 'The conversations that asked a colleague something on the company IM',
    read: tenant => listed(ctx, tenant, im => async text => lines(await im.sessions(text, 'work'))),
  })

/** The need the conditions of answering read: the conversations opened to answer colleagues in the name of the person. */
export const ANSWERING_NEED = 'im.answering'
export const answeringSessions = (ctx: Context) =>
  listedWorkContribution({
    key: ANSWERING_NEED,
    need: ANSWERING_NEED,
    purpose: 'The conversations that answer colleagues on the company IM in the name of the person',
    read: tenant => listed(ctx, tenant, im => async text => lines(await im.answering(text))),
  })

/** The need the condition of `give` reads: the conversations that make something for a colleague. */
export const WORKING_NEED = 'im.working'
export const workingSessions = (ctx: Context) =>
  listedWorkContribution({
    key: WORKING_NEED,
    need: WORKING_NEED,
    purpose: 'The conversations that make something for a colleague on the company IM',
    read: tenant => listed(ctx, tenant, im => async text => lines(await im.working(text))),
  })

/** Why nothing goes there that the person did not read, whatever they let go by itself. */
const DRAFTS_ONLY: Readonly<Record<DraftsOnly, string>> = {
  outsiders:
    'somebody from outside the company, or whom nobody knows, reads along: the user reads every message first, so use IM propose',
  made: 'something is being made for colleagues in the workspace you answer from, and the user has not read it yet: they read the answer first, so use IM propose',
  late: 'this was said while nobody was here to answer: the user reads the answer first, so use IM propose',
}
export const DRAFTS_NEED = 'im.drafts-only'
export const draftsOnlySessions = (ctx: Context) =>
  listedWorkContribution({
    key: DRAFTS_NEED,
    need: DRAFTS_NEED,
    purpose: 'The conversations that may say nothing to colleagues the person did not read',
    read: tenant =>
      listed(ctx, tenant, im => async text => {
        const read = await im.draftsOnly(text)
        return read.kind === 'read'
          ? {
              kind: 'read',
              value: read.value.map(({ session, why }) => ({
                line: session,
                says: DRAFTS_ONLY[why],
              })),
            }
          : read
      }),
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
  'im-working': {
    when: [{ listed: WORKING_NEED }],
    says: 'only a conversation the user let make something for a colleague has this command',
  },
  'im-may-reply': {
    when: [{ notListed: DRAFTS_NEED }],
    says: 'the user reads every message first here: use IM propose',
  },
  'im-not-answering': {
    when: [{ notListed: ANSWERING_NEED }],
    says: 'this conversation answers colleagues for the user, and reaches nobody else: answer with IM propose',
  },
  'im-not-working': {
    when: [{ notListed: WORKING_NEED }],
    says: 'this conversation makes something for a colleague, and reaches them with IM give alone: the user reads it first',
  },
} as const
