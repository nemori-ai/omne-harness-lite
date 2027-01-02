import { createHash } from 'node:crypto'
import type { NotBegun, Opened, Talks } from '@omne-harness/im'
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

const sourceOf = (request: string): Source =>
  request.startsWith('im/message/') ? 'message' : 'notice'
const UNAVAILABLE = { kind: 'unavailable' } as const

/** Opens the conversation that answers in the name of the person, as whoever assembles this makes one. But for `unknown`, another try opens none either. `isApart`: where it works is a copy of its own. */
export type OpensTalk = (
  asked: Readonly<{
    tenant: TenantId
    session: SessionId
    operation: SessionOperationId
    title: string
    shows: Opened['shows']
    what: 'reply' | 'job'
    isApart: boolean
  }>,
) => Promise<'open' | NotBegun | 'unknown'>
export type LetsLand = (at: At) => Promise<'let' | 'unknown'>

type At = Readonly<{ tenant: TenantId; session: SessionId }>
/** Whether a call of this session waits for the person to let it run; undefined: that cannot be told now. */
export type WaitsForPerson = (at: At) => Promise<boolean | undefined>

const titled = (title: string): string =>
  Array.from(foldTitle(title) ?? '')
    .slice(0, TITLE_CHARACTERS)
    .join('')
    .trimEnd()

export function createTalks(
  work: Pick<WorkPort, 'standing' | 'send' | 'stop'>,
  opens: OpensTalk,
  { waitsForPerson, letsLand }: Readonly<{ waitsForPerson: WaitsForPerson; letsLand: LetsLand }>,
): Talks {
  const at = (tenant: string, session: string) => {
    const legal = tenantCodec.parse(tenant)
    return legal.ok ? { tenant: legal.value, session: session as SessionId } : null
  }
  const stand = (where: Readonly<{ tenant: TenantId; session: SessionId }>) =>
    work.standing(where).catch(() => UNAVAILABLE)
  const inputsOf = (where: At, requests: readonly string[]): readonly InputId[] =>
    requests.map(
      request =>
        sourceRequestIdentities({ ...where, source: IM_SOURCES[sourceOf(request)], request }).input,
    )

  async function opened(
    tenant: string,
    { request, title, shows }: Pick<Opened, 'request' | 'shows'> & Readonly<{ title: string }>,
    as: Pick<Parameters<OpensTalk>[0], 'what' | 'isApart'>,
  ): ReturnType<OpensTalk> {
    const legal = tenantCodec.parse(tenant)
    if (!legal.ok) return 'refused'
    const asked = { tenant: legal.value, source: IM_SOURCES.message, request }
    const { session, create: operation } = sourceRequestIdentities(asked)
    return opens({ tenant: legal.value, session, operation, title: titled(title), shows, ...as })
  }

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
      return { kind: 'read', value: inputsOf(where, requests).some(input => unread.has(input)) }
    },

    async callsOff(tenant, { session, unread }) {
      const where = at(tenant, session)
      if (where === null) return 'settled'
      const now = await stand(where)
      if (now.kind === 'unavailable') return 'unknown'
      if (now.kind === 'none' || now.work.run.kind !== 'active') return 'settled'
      const { run, pending } = now.work
      // A round that began with these words, or was handed them, has them in front of it.
      const isBehind =
        unread === null || inputsOf(where, unread).some(input => pending.includes(input))
      if (!isBehind) return 'settled'
      const waits = await waitsForPerson(where).catch(() => undefined)
      if (waits === undefined) return 'unknown'
      if (!waits) return 'going'
      const request = `im/off/${unread?.join(' ') ?? 'void'}`
      const ending = { ...where, request, run: run.run, urgency: 'graceful' } as const
      const stopped = await work.stop(ending).catch(() => 'later' as const)
      return stopped === 'later' ? 'unknown' : 'going'
    },

    named(tenant, request) {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) throw new TypeError('a conversation is opened for a tenant')
      return sourceRequestIdentities({ tenant: legal.value, source: IM_SOURCES.message, request })
        .session
    },

    async open(tenant, asked) {
      const answer = await opened(tenant, asked, { what: 'reply', isApart: false })
      return answer === 'open' || answer === 'unknown' ? answer : 'refused'
    },
    opensJob: (tenant, { isApart, ...asked }) => opened(tenant, asked, { what: 'job', isApart }),
    async letsLand(tenant, session) {
      const where = at(tenant, session)
      return where === null ? 'let' : letsLand(where)
    },

    async rests(tenant, session) {
      const where = at(tenant, session)
      if (where === null) return 'gone'
      const now = await stand(where)
      if (now.kind === 'unavailable') return 'unknown'
      if (now.kind === 'none' || now.stands === 'archived') return 'gone'
      if (now.stands === 'running' || now.stands === 'waiting') return 'going'
      const { run } = now.work
      const isBroken = run.kind === 'terminal' && run.terminal.outcome === 'failed'
      return now.stands === 'frozen' || isBroken ? 'failed' : 'rests'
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
