import type { Context } from '@deepseek-ai/cordis'
import type { AnswerOf, Principal } from '@omne-harness/access-cordis-contract'
import {
  accessCallsKey,
  type AccessCallsService,
} from '@omne-harness/access-cordis-contract/cordis'
import {
  humanInterventionProtocol,
  type HumanInterventionProtocol,
} from '@omne-harness/human-intervention-protocol'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  decodeToolInvocationRef,
  readToolInvocationRef,
} from '@omne-harness/tool-contract/provider'
import { toolRuntimeKey } from '@omne-harness/tool-cordis-contract/cordis'
import { HANDED_BACK, type CardWaits } from '@omne-harness/tool-definitions/authoring'
import { principalFacts } from '../session-access/principal-facts.ts'

/** Whether the call that handed something to a person still waits for them, told by the token the thing has of it. */
export function cardWaitsOf(ctx: Context) {
  return async (principal: unknown, tenant: TenantId, token: string): Promise<CardWaits> => {
    const reference = decodeToolInvocationRef(token)
    const runtime = ctx.get(toolRuntimeKey, false)
    if (runtime === undefined || 'failure' in reference) return 'unknown'
    const contact = await runtime.queries
      .contact({ principal, tenant, reference: reference.ok })
      .catch(() => undefined)
    if (contact === undefined || 'failure' in contact) return 'unknown'
    if (contact.ok.kind === 'holding') return 'yes'
    return contact.ok.kind === 'unknown' ? 'unknown' : 'no'
  }
}

type Operations = HumanInterventionProtocol['operations']
type Perform = <K extends 'list-cards' | 'submit-reply'>(
  operation: K,
  body: Readonly<Record<string, unknown>>,
  id: string,
) => Promise<AnswerOf<Operations[K]> | undefined>
/** `waits`: the card is there still and could not be answered so; `gone`: nobody waits for it any more. */
export type Said = 'answered' | 'gone' | 'waits' | 'unknown'

const PAGE = 50

/** The card of a call that still waits for its person, looked for among those that do. */
async function cardOf(perform: Perform, tenant: TenantId, call: string, id: string) {
  let cursor: string | null = null
  for (;;) {
    const filter = { states: ['pending'], originKind: 'tool' }
    const page: AnswerOf<Operations['list-cards']> | undefined = await perform(
      'list-cards',
      { tenant, filter, cursor, limit: PAGE },
      `${id}/list`,
    )
    if (page?.outcome !== 'succeeded') return undefined
    const found = page.body.items.find(({ origin }) => origin.toolCallRef === call)
    if (found !== undefined) return found.card
    if (page.body.next === null) return null
    cursor = page.body.next
  }
}

/** Gives a thing back as the answer to the card it was given with, the way the person's own click on that card does. */
export async function answerCard(
  perform: Perform,
  waits: () => Promise<'yes' | 'no' | 'unknown'>,
  input: Readonly<{ tenant: TenantId; call: string; did: 'done' | 'cannot'; id: string }>,
): Promise<Said> {
  const { tenant, call, did, id } = input
  const card = await cardOf(perform, tenant, call, id)
  if (card === undefined) return 'unknown'
  if (card === null) {
    const waiting = await waits()
    return waiting === 'no' ? 'gone' : waiting === 'yes' ? 'waits' : 'unknown'
  }
  const answer = await perform(
    'submit-reply',
    {
      tenant,
      card: card.ref,
      expectedRevision: card.revision,
      reply: { kind: 'selection', optionId: HANDED_BACK[did] },
      replyId: id,
    },
    id,
  )
  if (answer?.outcome === 'conflict') return 'waits'
  if (answer?.outcome !== 'succeeded') return 'unknown'
  return answer.body.kind === 'invalidated' ? 'gone' : 'answered'
}

export type HandOverCards = Readonly<{
  answer: (
    principal: Principal,
    tenant: TenantId,
    token: string,
    did: 'done' | 'cannot',
  ) => Promise<Said>
}>
/** `of`: the name of the thing in the identity of the answer, so that no two kinds have one. */
export function handOverCardsOf(ctx: Context, of: string): HandOverCards {
  return {
    async answer(principal, tenant, token, did) {
      const calls = ctx.get(accessCallsKey, false) as AccessCallsService | undefined
      const reference = decodeToolInvocationRef(token)
      const facts = principalFacts.describe(principal)
      const text = tenantCodec.encode(tenant)
      if (calls === undefined || 'failure' in reference || facts === undefined || !text.ok)
        return 'unknown'
      const perform: Perform = async (operation, body, id) => {
        const { name, major } = humanInterventionProtocol
        const answer = await calls.call({
          protocol: { name, major },
          operation,
          body,
          login: facts.login,
          tenant: text.value,
          id,
        })
        return answer.kind === 'answered' ? (answer as never) : undefined
      }
      const { call } = readToolInvocationRef(reference.ok)
      return answerCard(perform, () => cardWaitsOf(ctx)(principal, tenant, token), {
        tenant,
        call,
        did,
        id: `${of}/${call}/${did}`,
      })
    },
  }
}
