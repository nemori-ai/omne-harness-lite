import type {
  DispatchSessions,
  InputToSend,
  PortRead,
  SendAnswer,
  SessionRow,
} from '@omne-harness/dispatch'
import type { LineRef, SessionRef } from '@omne-harness/dispatch-contract'
import type { TenantId as LegalTenant } from '@omne-harness/legal-identity'
import {
  MAX_SESSION_DEPTH,
  lineOf,
  relationToReference,
  standingOf,
  type DirectoryStanding,
  type RelationToReference,
  type SessionId,
  type WorkSent,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { messageText, reminderInput, reportText, type Said } from './inputs.ts'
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

function wordsOf(
  input: InputToSend,
  source: 'report' | 'message',
  relation: RelationToReference | null,
): Readonly<{ text: string; said: Said }> {
  const text =
    source === 'report'
      ? reportText(input.from, input.text)
      : messageText(input.from, relation, input.text)
  const said: Said = {
    from: input.from.session,
    agent: input.from.agent ?? 'unknown',
    relation: relation ?? 'unknown',
    text: input.text,
    ...(input.dispatch === undefined ? {} : { dispatch: input.dispatch }),
  }
  return { text, said }
}

/** Session refuses an input that names a medium this tenant does not hold ready: the refusal names that block. */
const MEDIUM = /\.blocks\[\d+\]: (?<reason>.*)$/su

function sendAnswer(sent: WorkSent): SendAnswer {
  if (sent.kind === 'arrived') return { kind: 'sent', to: refOf(sent.session) }
  if (sent.kind !== 'refused') return { kind: 'unknown' }
  const { reason, detail } = sent
  if (reason === 'archived' || reason === 'frozen') return { kind: 'refused', reason: 'archived' }
  if (reason === 'denied') return NOT_SENT
  const medium = MEDIUM.exec(detail)?.groups?.['reason']
  return medium === undefined
    ? { kind: 'unknown' }
    : { kind: 'refused', reason: 'media-unreadable', detail: medium }
}

/** The rows of sessions, and the inputs sent to the work of one. */
export function createSending(
  calls: SessionCalls,
): Pick<DispatchSessions, 'row' | 'headRow' | 'modelOf' | 'send'> {
  /** The place of a session with each session of it named by its line: work that was handed on keeps what it was to others. */
  async function ofLines(
    tenant: LegalTenant,
    place: DirectoryStanding,
  ): Promise<DirectoryStanding | null> {
    const lines = new Map<SessionId, SessionId>()
    for (const session of [place.session, place.parent, place.origin, place.root]) {
      if (session === null || lines.has(session)) continue
      const line = await calls.lines.lineOf({ tenant, session })
      if (line.kind !== 'line') return null
      lines.set(session, line.line as string as SessionId)
    }
    const named = (id: SessionId) => lines.get(id) ?? id
    return {
      session: named(place.session),
      parent: place.parent === null ? null : named(place.parent),
      origin: place.origin === null ? null : named(place.origin),
      root: named(place.root),
      depth: place.depth,
    }
  }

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
    const [row, reference] = [standing(sender.value), standing(receiver.value)]
    if (lineOf(sender.value) === lineOf(receiver.value)) return relationToReference(row, reference)
    const [work, other] = await Promise.all([ofLines(tenant, row), ofLines(tenant, reference)])
    return work === null || other === null ? null : relationToReference(work, other)
  }

  async function rowOf(tenant: LegalTenant, work: WorkSnapshot): Promise<PortRead<SessionRow>> {
    const session = refOf(work.session)
    const modes = await modesOf(calls, tenant, session)
    if (modes.kind !== 'read') return UNAVAILABLE
    return read({
      session,
      line: lineOf(work) as string as LineRef,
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

    async headRow(tenant, session): Promise<PortRead<SessionRow | null>> {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return read(null)
      const at = await calls.lines.standing({ tenant: legal, session: sessionId(session) })
      if (at.kind === 'none') return read(null)
      return at.kind === 'work' ? rowOf(legal, at.work) : UNAVAILABLE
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
        await calls.lines.send({
          tenant: legal,
          address: sessionId(input.to),
          source: DISPATCH_SOURCES[source],
          request: input.input,
          input: id => reminderInput(source, id, text, extra),
        }),
      )
    },
  }
}
