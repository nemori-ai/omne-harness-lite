import { createHash } from 'node:crypto'
import type { Opened, Talks } from '@omne-harness/im'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  foldTitle,
  inputSourceName,
  sourceRequestIdentities,
  type InputId,
  type InputSourceDeclaration,
  type RoutedInput,
  TITLE_CHARACTERS,
  type SessionId,
  type SessionOperationId,
  type WorkPort,
} from '@omne-harness/session-contract'

/** The sources by which words reach a session from an IM. The names are in the log. */
export const IM_SOURCES = Object.freeze({
  message: inputSourceName('im.message'),
  notice: inputSourceName('im.notice'),
})
type Source = keyof typeof IM_SOURCES
const LABELS: Readonly<Record<Source, string>> = {
  message: 'Company IM: colleagues said something',
  notice: 'Company IM: something changed',
}

/** The declarations to register with Session. They accept the system component of the IM and nobody else, so nothing that comes by them is ever taken for the words of the person. */
export function imInputSources(component: string): readonly InputSourceDeclaration[] {
  return (Object.keys(IM_SOURCES) as Source[]).map(key => ({
    name: IM_SOURCES[key],
    label: LABELS[key],
    accepts: { subject: 'system', component, screened: false },
    wake: 'always',
  }))
}

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
function reminder(about: Source, input: InputId, text: string): Ordinary {
  const id = createHash('sha256').update(`im-session/1:message/${input}`).digest('hex')
  const block = {
    kind: 'text',
    id: `blk_${id.slice(0, 32)}`,
    visibility: { toHuman: true, toModel: true },
    text,
  }
  return {
    kind: 'ordinary',
    input,
    message: {
      id: `msg_${id.slice(0, 40)}`,
      role: 'system_reminder',
      blocks: [block],
    } as unknown as Ordinary['message'],
    origin: {
      owner: '@omne-harness/im-session',
      record: input,
      revision: '1',
      digest: `sha256:${id}`,
    },
    source: IM_SOURCES[about],
  }
}

/** The part of a request that says which source it goes by. */
const sourceOf = (request: string): Source =>
  request.startsWith('im/message/') ? 'message' : 'notice'
const UNAVAILABLE = { kind: 'unavailable' } as const

/** Opens the conversation that answers in the name of the person, as whoever assembles this makes one. `refused`: another try opens none either. */
export type OpensTalk = (
  asked: Readonly<{
    tenant: TenantId
    session: SessionId
    operation: SessionOperationId
    title: string
    shows: Opened['shows']
  }>,
) => Promise<'open' | 'refused' | 'unknown'>

const titled = (title: string): string =>
  Array.from(foldTitle(title) ?? '')
    .slice(0, TITLE_CHARACTERS)
    .join('')
    .trimEnd()

export function createTalks(work: Pick<WorkPort, 'standing' | 'send'>, opens: OpensTalk): Talks {
  const at = (tenant: string, session: string) => {
    const legal = tenantCodec.parse(tenant)
    return legal.ok ? { tenant: legal.value, session: session as SessionId } : null
  }
  const stand = (where: Readonly<{ tenant: TenantId; session: SessionId }>) =>
    work.standing(where).catch(() => UNAVAILABLE)

  return {
    async say(tenant, { session, request, text, about }) {
      const where = at(tenant, session)
      if (where === null) return 'gone'
      const now = await stand(where)
      if (now.kind === 'unavailable') return 'unknown'
      if (now.kind === 'none' || now.stands === 'archived') return 'gone'
      const input = (id: InputId) => reminder(about, id, text)
      const sent = await work.send({ ...where, source: IM_SOURCES[about], request, input })
      if (sent.kind === 'arrived') return 'sent'
      return sent.kind === 'refused' ? 'gone' : 'unknown'
    },

    async unread(tenant, session, requests) {
      const where = at(tenant, session)
      if (where === null) return UNAVAILABLE
      const now = await stand(where)
      if (now.kind !== 'work') return UNAVAILABLE
      const { pending, handed, deliveredTail = [] } = now.work
      // What came in after the message this call is in waits outside the view of the model, or at the end of it.
      const unread = new Set<InputId>([...pending, ...handed, ...deliveredTail])
      const inputs = requests.map(
        request =>
          sourceRequestIdentities({ ...where, source: IM_SOURCES[sourceOf(request)], request })
            .input,
      )
      return { kind: 'read', value: inputs.some(input => unread.has(input)) }
    },

    named(tenant, request) {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) throw new TypeError('a conversation is opened for a tenant')
      return sourceRequestIdentities({ tenant: legal.value, source: IM_SOURCES.message, request })
        .session
    },

    async open(tenant, { request, title, shows }) {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) return 'refused'
      const asked = { tenant: legal.value, source: IM_SOURCES.message, request }
      const { session, create: operation } = sourceRequestIdentities(asked)
      return opens({ tenant: legal.value, session, operation, title: titled(title), shows })
    },

    async stands(tenant, session) {
      const where = at(tenant, session)
      if (where === null) return { kind: 'read', value: 'none' }
      const now = await stand(where)
      if (now.kind === 'unavailable') return now
      if (now.kind === 'none') return { kind: 'read', value: 'none' }
      return { kind: 'read', value: now.stands === 'archived' ? 'archived' : 'open' }
    },
  }
}
