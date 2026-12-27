import type {
  DispatchSessions,
  InputToSend,
  PortRead,
  SendAnswer,
  SessionRow,
} from '@omne-harness/dispatch'
import type { SessionRef } from '@omne-harness/dispatch-contract'
import type { TenantId as LegalTenant } from '@omne-harness/legal-identity'
import {
  MAX_SESSION_DEPTH,
  relationToReference,
  standingOf,
  type DirectoryStanding,
  type RelationToReference,
  type SessionId,
  type WorkSent,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { messageText, reminderInput, reportText, unreportedText, type Said } from './inputs.ts'
import type { SessionCalls } from './ports.ts'
import { DISPATCH_SOURCES, legalTenantOf } from './sources.ts'
import { UNAVAILABLE, modesOf, read, sessionId, workOf } from './support.ts'

const NOT_SENT: SendAnswer = Object.freeze({ kind: 'refused', reason: 'no-such-session' })
const refOf = (session: SessionId): SessionRef => session as string as SessionRef

function standing(work: WorkSnapshot): DirectoryStanding {
  const { relation, tree } = standingOf(work)
  return {
    session: work.session,
    parent: relation.kind === 'child' ? relation.parent : null,
    origin: relation.kind === 'handoff' ? relation.origin : null,
    root: tree.root,
    depth: tree.depth,
  }
}

function outcomeText({ failure, from, dispatch, text }: InputToSend): string {
  if (failure === undefined) return reportText(from, text)
  const ended = unreportedText(from, dispatch ?? 'unknown', failure)
  return text === '' ? ended : `${ended}\n\n${text}`
}

function wordsOf(
  input: InputToSend,
  source: 'report' | 'message',
  relation: RelationToReference | null,
): Readonly<{ text: string; said: Said }> {
  const { failure } = input
  const text =
    source === 'message' ? messageText(input.from, relation, input.text) : outcomeText(input)
  const said: Said = {
    from: input.from.session,
    agent: input.from.agent ?? 'unknown',
    relation: relation ?? 'unknown',
    text: failure === undefined ? input.text : `${failure.cause}: ${failure.detail}`,
    ...(input.dispatch === undefined ? {} : { dispatch: input.dispatch }),
  }
  return { text, said }
}

/** Session refuses an input that names a medium this tenant does not hold ready: the refusal names that block. */
const MEDIUM = /\.blocks\[\d+\]: (?<reason>.*)$/su

function sendAnswer(sent: WorkSent): SendAnswer {
  if (sent.kind === 'arrived') return { kind: 'sent' }
  if (sent.kind !== 'refused') return { kind: 'unknown' }
  const { reason, detail } = sent
  if (reason === 'archived' || reason === 'frozen') return { kind: 'refused', reason: 'archived' }
  if (reason === 'denied') return NOT_SENT
  const medium = MEDIUM.exec(detail)?.groups?.['reason']
  return medium === undefined
    ? { kind: 'unknown' }
    : { kind: 'refused', reason: 'media-unreadable', detail: medium }
}

/** The rows of sessions, and the inputs sent to one. */
export function createSending(
  calls: SessionCalls,
): Pick<DispatchSessions, 'row' | 'modelOf' | 'send'> {
  async function relationOf(
    tenant: LegalTenant,
    from: SessionRef,
    to: SessionRef,
  ): Promise<RelationToReference | null> {
    const [sender, receiver] = await Promise.all([
      workOf(calls, tenant, from),
      workOf(calls, tenant, to),
    ])
    if (sender.kind !== 'read' || receiver.kind !== 'read') return null
    if (sender.value === null || receiver.value === null) return null
    return relationToReference(standing(sender.value), standing(receiver.value))
  }

  async function rowOf(tenant: LegalTenant, work: WorkSnapshot): Promise<PortRead<SessionRow>> {
    const session = refOf(work.session)
    const modes = await modesOf(calls, tenant, session)
    if (modes.kind !== 'read') return UNAVAILABLE
    return read({
      session,
      room: MAX_SESSION_DEPTH - standingOf(work).tree.depth,
      archived: work.lifecycle === 'archived',
      agent: work.definition.name,
      permission: modes.value.permission,
    })
  }

  return {
    async row(tenant, session): Promise<PortRead<SessionRow | null>> {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return read(null)
      const work = await workOf(calls, legal, session)
      if (work.kind !== 'read') return UNAVAILABLE
      return work.value === null ? read(null) : rowOf(legal, work.value)
    },

    async modelOf(tenant, session) {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return read(null)
      return calls
        .modelSelection({ tenant: legal, session: sessionId(session) })
        .catch(() => UNAVAILABLE)
    },

    async send(tenant, input: InputToSend): Promise<SendAnswer> {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return NOT_SENT
      const source = input.source === 'dispatch.report' ? 'report' : 'message'
      // A report comes from the session its dispatch made under the receiver: no read says what it is.
      const relation =
        source === 'report' ? 'child' : await relationOf(legal, input.from.session, input.to)
      const { text, said } = wordsOf(input, source, relation)
      const extra = { media: input.media, said, sender: sessionId(input.from.session) }
      return sendAnswer(
        await calls.send({
          tenant: legal,
          session: sessionId(input.to),
          source: DISPATCH_SOURCES[source],
          request: input.input,
          ...(input.call === undefined ? {} : { about: input.call }),
          input: (id, opening) =>
            reminderInput(source, id, opening === null ? text : `${opening}\n\n${text}`, extra),
        }),
      )
    },
  }
}
