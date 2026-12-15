import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { judgeMessage } from '@omne-harness/message'
import { PORTS_POINT, type PortCaller, type PortItem } from '@omne-harness/plugin-host-local'
import type { PortFactory } from '@omne-harness/plugin-protocol'
import {
  parseInputSourceName,
  sourceRequestIdentities,
  type InputId,
  type InputSourceName,
  type RoutedInput,
  type SessionFailure,
  type SessionId,
} from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'

export const SESSIONS_PORT = 'sessions'

export type SessionsPortDeps = Readonly<{
  /** Session's own intake of now, as the intake caller class; undefined while Session is not there. */
  accept(): SessionService['work']['accept'] | undefined
}>

export type Send = Readonly<{
  source: InputSourceName
  session: SessionId
  text: string
  request: string
  wake?: boolean
}>

const SHAPE = 'the input is { source, session, text, request, wake? }'
const text = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** What a call asks, or why it is no send: every field is checked before Session is asked. */
function sendOf(input: unknown, plugin: string): Send | Readonly<{ refused: string }> {
  if (typeof input !== 'object' || input === null) return { refused: `invalid: ${SHAPE}` }
  const { source, session, text: words, request, wake } = input as Record<string, unknown>
  const name = parseInputSourceName(source)
  if (name === null) return { refused: 'invalid: source is <plugin>.<name>' }
  if (!name.startsWith(`${plugin}.`))
    return { refused: `not-its-source: ${name} is not a source of ${plugin}` }
  if (!text(session)) return { refused: 'invalid: session is the id of a session' }
  if (!text(words)) return { refused: 'invalid: text is a text that is not empty' }
  if (!text(request)) return { refused: 'invalid: request is a text that is not empty' }
  if (wake !== undefined && typeof wake !== 'boolean')
    return { refused: 'invalid: wake is true or false' }
  const sent = { source: name, session: session as SessionId, text: words, request }
  return wake === undefined ? sent : { ...sent, wake }
}

/** The one input a request is: its ids and words come from the request alone, so sending it again is the same input. */
export function sourceInputOf(
  owner: string,
  send: Send,
  input: InputId,
): Extract<RoutedInput, { kind: 'ordinary' }> | Readonly<{ refused: string }> {
  const id = createHash('sha256').update(`plugin-sessions/1:message/${input}`).digest('hex')
  const message = judgeMessage({
    id: `msg_${id.slice(0, 40)}`,
    role: 'user',
    blocks: [
      {
        kind: 'text',
        id: `blk_${id.slice(0, 32)}`,
        visibility: { toHuman: true, toModel: true },
        text: send.text,
      },
    ],
  })
  if (!('ok' in message)) return { refused: `invalid: text makes no message: ${message.rejected}` }
  const origin = { owner, record: send.request, revision: '1' }
  return {
    kind: 'ordinary',
    input,
    message: message.ok,
    origin: { ...origin, digest: `sha256:${id}` },
    source: send.source,
    ...(send.wake === undefined ? {} : { wake: send.wake }),
  }
}

export function refusalOf(failure: SessionFailure): string {
  if (failure.kind === 'invalid') return `invalid: ${failure.field}: ${failure.reason}`
  if (failure.kind === 'limited') return `limited: ${failure.resource} (${failure.limit})`
  return failure.kind
}

/** Session's intake lent to plugins: one input to a session of the tenant, as the caller, under a source of this plugin. */
export function sessionsPort(deps: SessionsPortDeps): PortFactory<PortCaller> {
  return ({ principal, tenant, plugin }) => ({
    async send(input: unknown) {
      const send = sendOf(input, plugin)
      if ('refused' in send) return { outcome: 'refused', reason: send.refused }
      const legal = tenantCodec.parse(tenant)
      const accept = deps.accept()
      if (!legal.ok || accept === undefined)
        return { outcome: 'unavailable', reason: 'Session is not there now' }
      const ids = sourceRequestIdentities({ ...send, tenant: legal.value })
      const value = sourceInputOf(`plugin:${plugin}`, send, ids.input)
      if ('refused' in value) return { outcome: 'refused', reason: value.refused }
      const request = { principal, tenant: legal.value, session: send.session, value }
      const answer = await accept({ ...request, operation: ids.accept })
      if ('ok' in answer) return { outcome: 'done', value: { input: ids.input } }
      const { failure } = answer
      if (failure.kind === 'commit-unknown') return { outcome: 'unknown' }
      if (failure.kind === 'unavailable')
        return { outcome: 'unavailable', reason: `${failure.owner}: ${failure.diagnostic}` }
      if (failure.kind === 'quarantined') return { outcome: 'unavailable', reason: failure.kind }
      return { outcome: 'refused', reason: refusalOf(failure) }
    },
  })
}

/** The intake as this release has it: Session's face for the intake caller class, read at each call. */
export function sessionsPortDeps(ctx: Context): SessionsPortDeps {
  const intake = ctx.intercept(sessionKey, { caller: 'intake' })
  return {
    accept() {
      const work = (intake.get(sessionKey, false) as SessionService | undefined)?.work
      return work && (request => work.accept(request))
    },
  }
}

/** Where an input is now, as the intake caller class reads it; undefined while Session is not there. It is not lent to plugins. */
export function inputFateRead(
  ctx: Context,
): () => SessionService['work']['readInputFate'] | undefined {
  const intake = ctx.intercept(sessionKey, { caller: 'intake' })
  return () => {
    const work = (intake.get(sessionKey, false) as SessionService | undefined)?.work
    return work && (request => work.readInputFate(request))
  }
}

export const sessionsPortEntry = (ctx: Context) => ({
  point: PORTS_POINT,
  key: SESSIONS_PORT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${SESSIONS_PORT}@session-input-sources`,
  item: {
    make: sessionsPort(sessionsPortDeps(ctx)),
    methods: {
      send: {
        takes: {
          kind: 'object',
          fields: {
            source: {
              shape: { kind: 'text' },
              says: '<plugin>.<name>, a source this plugin declares on session.input-sources',
            },
            session: { shape: { kind: 'text' } },
            text: { shape: { kind: 'text' } },
            request: {
              shape: { kind: 'text' },
              says: 'your own id of this send: the same request is the same input',
            },
            wake: {
              shape: { kind: 'boolean' },
              optional: true,
              says: 'only if the source wakes as requested',
            },
          },
        },
        says: 'one input to a session of this tenant, as the person who calls',
        answers:
          'done with { input }, the id of the input, the same for the same request; refused with the reason Session gives (denied when the caller is not a person of the tenant, not-its-source, invalid with the field); unavailable; unknown',
      },
    },
    example:
      '{"port": "session-input", "method": "send", "input": {"source": "notes.inbox", "session": "ses_…", "text": "a new mail arrived", "request": "send-1"}}',
  } satisfies PortItem,
})
