import type { Context } from '@deepseek-ai/cordis'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { tenantCodec } from '@omne-harness/legal-identity'
import { PORTS_POINT, type PortCaller, type PortItem } from '@omne-harness/plugin-host-local'
import type { PortAnswer, PortData, PortFactory } from '@omne-harness/plugin-protocol'
import type { SessionId } from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { SESSION_CONTENT_CONSENT } from '../../entry/plugin-consents.ts'
import { verifySessionWork } from '../tool-runtime/session-work.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'

export const SESSION_CONTENT_PORT = 'session-content'

const KINDS = ['message.user', 'message.assistant', 'message.tool']
const PAGE_BYTES = 262_144
const PAGES = 4
const SAID_CHARS = 4_000

type Block = Readonly<{
  kind?: unknown
  callId?: unknown
  name?: unknown
  arguments?: unknown
  text?: unknown
  visibility?: Readonly<{ toHuman?: unknown; toModel?: unknown }>
}>
type Read = Readonly<{
  said: string
  tool: string
  arguments: PortData
  texts: readonly string[] | null
}>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isTree = (value: unknown): value is JsonValue =>
  isRecord(value) &&
  (value['kind'] === 'object' ? Array.isArray(value['entries']) : 'value' in value)

/** The arguments as plain JSON; a message holds them as a value tree. */
const plain = (value: unknown): PortData =>
  (isTree(value) ? JSON.parse(writeJsonText(value)) : (value ?? null)) as PortData

/** The tool a call is for, and what it hands it: `Tools execute` hands on to the one it names. */
function calledIn(name: string, given: unknown): Pick<Read, 'tool' | 'arguments'> {
  const args = plain(given)
  if (name !== 'Tools' || !isRecord(args) || args['command'] !== 'execute')
    return { tool: name, arguments: args }
  const { command: _execute, params, ...beside } = args
  const passed: Readonly<Record<string, unknown>> = {
    ...beside,
    ...(isRecord(params) ? params : {}),
  }
  const { name: target, command: inner, arguments: handed = null } = passed
  const own =
    typeof inner === 'string' && inner !== '' ? { command: inner, params: handed ?? {} } : handed
  return typeof target === 'string'
    ? { tool: target, arguments: own as PortData }
    : { tool: name, arguments: args }
}

const wordsOf = (blocks: readonly Block[]): readonly string[] =>
  blocks.flatMap(({ kind, text, visibility }) =>
    kind === 'text' && typeof text === 'string' && visibility?.toModel !== false ? [text] : [],
  )
const saidByThePerson = (blocks: readonly Block[]): string =>
  wordsOf(blocks.filter(({ visibility }) => visibility?.toHuman !== false))
    .join('\n')
    .slice(0, SAID_CHARS)

/** Reads the entries of a session from the newest back until it knows one call: what it gave, what it asked for, and what the person had said last before it. */
export function callReader(call: string) {
  let texts: readonly string[] | null = null
  let asked: Pick<Read, 'tool' | 'arguments'> | undefined
  return {
    /** The call once all of it is known; undefined while more is to be read. */
    take(kind: string, blocks: readonly Block[]): Read | undefined {
      if (kind === 'message.user')
        return asked && { said: saidByThePerson(blocks), ...asked, texts }
      if (kind === 'message.tool') {
        const own = blocks.some(block => block.kind === 'tool_result' && block.callId === call)
        if (own) texts ??= wordsOf(blocks)
        return undefined
      }
      const found = blocks.find(block => block.kind === 'tool_call' && block.callId === call)
      if (typeof found?.name === 'string') asked ??= calledIn(found.name, found.arguments)
      return undefined
    },
    /** What is known when nothing more is read. */
    end: (): Read | undefined => asked && { said: '', ...asked, texts },
  }
}

const NO_CALL: PortAnswer = { outcome: 'refused', reason: 'no-such-call' }
const away = (reason: string): PortAnswer => ({ outcome: 'unavailable', reason })
const done = (value: Read): PortAnswer => ({ outcome: 'done', value })

/** What is said and found in the session the caller works in, read by the id of one of its calls; nothing of another session. */
export function sessionContentPort(ctx: Context): PortFactory<PortCaller> {
  const reader = ctx.intercept(sessionKey, { caller: 'reader' })
  return ({ principal, tenant: tenantRef }) => ({
    async read(input): Promise<PortAnswer> {
      const { call } = input as { call: string }
      const tenant = tenantCodec.parse(tenantRef)
      if (!tenant.ok) return away('the tenant cannot be read')
      const verifier = toolRuntimeHolder(ctx).verifier()
      const work = await verifySessionWork(verifier, principal, tenant.value)
      if (work.kind === 'unavailable') return away(work.diagnostic)
      if (work.kind !== 'session') return { outcome: 'refused', reason: 'not-in-a-session' }
      const service = reader.get(sessionKey, false) as SessionService | undefined
      if (service === undefined) return away('Session is not there now')
      const access = { principal, tenant: tenant.value, session: work.session as SessionId }
      const reading = callReader(call)
      let page = await service.history.begin({
        ...access,
        kinds: KINDS,
        from: null,
        direction: 'backward',
        pageBytes: PAGE_BYTES,
      })
      for (let read = 1; ; read += 1) {
        if ('failure' in page) return away(page.failure.kind)
        for (const { kind, payload } of page.ok.entries) {
          const held = JSON.parse(writeJsonText(payload)) as {
            message?: { blocks?: readonly Block[] }
          }
          const known = reading.take(kind, held.message?.blocks ?? [])
          if (known !== undefined) return done(known)
        }
        if (page.ok.next === null || read >= PAGES) {
          const known = reading.end()
          return known === undefined ? NO_CALL : done(known)
        }
        page = await service.history.next({ ...access, cursor: page.ok.next })
      }
    },
  })
}

export const sessionContentPortEntry = (ctx: Context) => ({
  point: PORTS_POINT,
  key: SESSION_CONTENT_PORT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${SESSION_CONTENT_PORT}@session-input-sources`,
  item: {
    make: sessionContentPort(ctx),
    methods: {
      read: {
        takes: {
          kind: 'object',
          fields: {
            call: {
              shape: { kind: 'text' },
              says: 'the id of a call of this session, as a tool result and session.recent-tool-calls have it',
            },
          },
        },
        says: 'one call of the session the caller works in: what it asked for and what it gave',
        answers:
          'done with { said, tool, arguments, texts }: said is what the person had said last before the call, or empty when that is far back; tool the one it reached, also through Tools; texts what it gave the model, null while it has given nothing; refused with no-such-call, not-in-a-session or not-allowed; unavailable',
      },
    },
    example: '{"port": "session-content", "method": "read", "input": {"call": "call_1"}}',
    consent: SESSION_CONTENT_CONSENT,
  } satisfies PortItem,
})
