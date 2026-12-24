import type { Context } from '@deepseek-ai/cordis'
import type { Principal } from '@omne-harness/access-cordis-contract'
import {
  accessCallsKey,
  type AccessCallsService,
} from '@omne-harness/access-cordis-contract/cordis'
import type { HandoffCards } from '@omne-harness/browser-access'
import { HANDED_BACK } from '@omne-harness/browser-tools'
import {
  humanInterventionProtocol,
  type HumanInterventionProtocol,
} from '@omne-harness/human-intervention-protocol'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { AnswerOf } from '@omne-harness/access-cordis-contract'
import {
  decodeToolInvocationRef,
  readToolInvocationRef,
} from '@omne-harness/tool-contract/provider'
import { principalFacts } from '../session-access/index.ts'
import { cardWaitsOf } from './tool-bindings.ts'

type Operations = HumanInterventionProtocol['operations']
type Perform = <K extends 'list-cards' | 'submit-reply'>(
  operation: K,
  body: Readonly<Record<string, unknown>>,
  id: string,
) => Promise<AnswerOf<Operations[K]> | undefined>
type Said = Awaited<ReturnType<HandoffCards['answer']>>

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

/** Gives the tab back as the answer to the card it was given with, the way the person's own click on that card does. */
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

export function handoffCardsOf(ctx: Context): HandoffCards {
  return {
    async answer(principal: Principal, tenant, token, did) {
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
        id: `browser-return/${call}/${did}`,
      })
    },
  }
}
