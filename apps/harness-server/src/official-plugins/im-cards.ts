import type { Context } from '@deepseek-ai/cordis'
import type {
  Card,
  CommandResult,
  GetCard,
  ListPool,
  SubmitReply,
} from '@omne-harness/human-intervention'
import { hitlReplyIdentity } from '@omne-harness/human-intervention-access'
import { standingPrincipalRef, type ActingForTenantPrincipal } from '@omne-harness/identity'
import { outsideAccountsKey, principalIssuerKey } from '@omne-harness/identity/cordis'
import type { ImHost } from '@omne-harness/im-plugin/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { createHitlEntryPrincipals } from '../entry/hitl-entry-principals.ts'
import { hitlFacesOfCall } from '../rows/human-intervention-access/faces.ts'
import { toolHitlHolder } from '../rows/tool-hitl/holder.ts'
import { HITL_LOCATION } from '../rows/tool-hitl/host.ts'
import { saidOf, waitingOf } from './im-card-words.ts'

type Cards = ReturnType<ImHost['cards']>
type Given = Parameters<Cards['answer']>[1]
type Answered = Awaited<ReturnType<Cards['answer']>>
type End = Extract<Answered, Readonly<{ kind: 'decided' | 'void' }>>

const PROTOCOL = 'hitl/1'
const PAGE = 100
const AWAY = { kind: 'unavailable' } as const
const ANSWERED = { kind: 'decided', said: '答过了' } as const

const cardRefOf = (tenantRef: string, card: string) => {
  const [requestId, cardId] = JSON.parse(card) as [string, string]
  return { request: { tenantRef, requestId }, cardId }
}
const endOf = (card: Card): End | null => {
  if (card.kind === 'pending') return null
  return card.kind === 'decided'
    ? { kind: 'decided', said: saidOf(card, card.decision) }
    : { kind: 'void' }
}

/** What an answer that was not taken means to whoever pressed. */
function refusedOf(
  result: Exclude<CommandResult<'submitReply'>, Readonly<{ kind: 'decided' | 'already-decided' }>>,
): Answered {
  switch (result.kind) {
    case 'unknown':
      return result
    case 'invalidated':
    case 'conflict':
      return { kind: 'void' }
    case 'denied':
      return { kind: result.reason === 'not-answerable-outside' ? 'not-here' : 'void' }
    case 'invalid-input':
      return { kind: 'not-here' }
    case 'limited':
    case 'unavailable':
      return AWAY
  }
}

type Faces = ReturnType<typeof hitlFacesOfCall>
/** Every card that waits, or undefined where they cannot all be read now. */
async function pendingOf(
  faces: Faces,
  principal: ActingForTenantPrincipal,
  tenant: string,
  of: Readonly<{ sessionRef?: string }> = {},
): Promise<readonly Card[] | undefined> {
  const waiting: Card[] = []
  let cursor: string | null = null
  do {
    const page = await faces.queries.listPool(principal, {
      protocol: PROTOCOL,
      tenantRef: tenant,
      locationRef: HITL_LOCATION,
      filter: { states: ['pending'], ...of },
      limit: PAGE,
      ...(cursor === null ? {} : { cursor }),
    } as unknown as ListPool)
    if (page.kind !== 'page') return undefined
    waiting.push(...page.items.map(({ card }) => card))
    cursor = page.next
  } while (cursor !== null)
  return waiting
}

const actingFor = async (
  ctx: Context,
  tenant: TenantId,
): Promise<ActingForTenantPrincipal | undefined> => {
  const issuer = ctx.get(principalIssuerKey)
  if (issuer === undefined) return undefined
  const entry = createHitlEntryPrincipals(issuer)
  const issued = await entry.issue({ account: tenant.account, tenant })
  return issued.kind === 'issued' ? issued.principal : undefined
}

/** A question that waits in the background holds no round up; only what asks to be let run does. */
export const waitsForRelease: ImHost['waitsForRelease'] = async (ctx, { tenant, session }) => {
  const text = tenantCodec.encode(tenant)
  const principal = await actingFor(ctx, tenant)
  if (!text.ok || principal === undefined) return undefined
  const of = { sessionRef: session }
  const waiting = await pendingOf(hitlFacesOfCall(ctx), principal, text.value, of)
  return waiting?.some(({ question }) => question.kind === 'release')
}

/** The cards of the person for the IM. The one place where an answer is signed for somebody who is not logged in: whoever is bound at that moment, and with where it came from written in. */
export function cardsOf(ctx: Context): Cards {
  const faces = hitlFacesOfCall(ctx)
  const watchers = new Map<string, Set<{ changed(): void; stop: (() => void) | null }>>()

  const readerOf = async (tenant: string): Promise<ActingForTenantPrincipal | undefined> => {
    const parsed = tenantCodec.parse(tenant)
    return parsed.ok ? actingFor(ctx, parsed.value) : undefined
  }
  /** The cards may be mounted after the IM, and again: whoever watches is joined at the next look. */
  function joins(tenant: string): void {
    const changes = toolHitlHolder(ctx).host?.changes
    for (const watcher of watchers.get(tenant) ?? [])
      watcher.stop ??=
        changes?.subscribe(tenant, {
          changed: () => watcher.changed(),
          closed() {
            watcher.stop = null
            watcher.changed()
          },
        }) ?? null
  }
  async function endedAs(principal: ActingForTenantPrincipal, tenant: string, card: string) {
    const query = { protocol: PROTOCOL, cardRef: cardRefOf(tenant, card) } as unknown as GetCard
    const found = await faces.queries.getCard(principal, query)
    if (found.kind === 'found') return { kind: 'read', value: endOf(found.item.card) } as const
    return found.kind === 'denied' ? ({ kind: 'read', value: { kind: 'void' } } as const) : AWAY
  }
  /** Who pressed is asked at the press, not taken from when the card was shown. */
  async function signs({ who }: Given, tenant: string) {
    const known = await ctx.get(outsideAccountsKey)?.recognize(who)
    if (known === undefined || known.kind === 'basis-unavailable') return AWAY
    if (known.kind === 'not-bound') return { kind: 'not-them' } as const
    const text = tenantCodec.encode(known.tenant)
    if (!text.ok || text.value !== tenant) return { kind: 'not-them' } as const
    const principal = await actingFor(ctx, known.tenant)
    return principal === undefined ? AWAY : ({ kind: 'signed', principal } as const)
  }

  return {
    async waiting(tenant) {
      joins(tenant)
      const principal = await readerOf(tenant)
      if (principal === undefined) return AWAY
      const waiting = await pendingOf(faces, principal, tenant)
      return waiting === undefined ? AWAY : { kind: 'read', value: waiting.map(waitingOf) }
    },
    async end(tenant, card) {
      const principal = await readerOf(tenant)
      return principal === undefined ? AWAY : endedAs(principal, tenant, card)
    },
    async answer(tenant, given) {
      const signed = await signs(given, tenant)
      if (signed.kind !== 'signed') return signed
      const { principal } = signed
      const { card, revision, answer, press, who } = given
      const command = {
        protocol: PROTOCOL,
        operation: {
          tenantRef: tenant,
          actorRef: standingPrincipalRef(principal),
          operationId: hitlReplyIdentity(tenant, press),
        },
        cardRef: cardRefOf(tenant, card),
        expectedRevision: revision,
        reply:
          answer.kind === 'option'
            ? { kind: 'selection', optionId: answer.id }
            : { kind: 'text', text: answer.text },
        from: { kind: 'outside', platform: who.platform },
      } as unknown as SubmitReply
      const result = await faces.commands.submitReply(principal, command).catch(() => null)
      if (result === null) return { kind: 'unknown' }
      if (result.kind !== 'decided' && result.kind !== 'already-decided') return refusedOf(result)
      const ended = await endedAs(principal, tenant, card).catch(() => AWAY)
      return (ended.kind === 'read' ? ended.value : null) ?? ANSWERED
    },
    watch(tenant, changed) {
      const watcher = { changed, stop: null }
      const of = watchers.get(tenant) ?? new Set()
      watchers.set(tenant, of.add(watcher))
      joins(tenant)
      return () => {
        ;(watcher.stop as (() => void) | null)?.()
        of.delete(watcher)
        if (of.size === 0) watchers.delete(tenant)
      }
    },
  }
}
