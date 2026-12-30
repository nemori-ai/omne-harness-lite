import type { Context } from '@deepseek-ai/cordis'
import { PORTS_POINT, type PortCaller, type PortItem } from '@omne-harness/plugin-host-local'
import type { PortAnswer, PortFactory } from '@omne-harness/plugin-protocol'
import { SESSION_CONTENT_CONSENT } from '../../entry/plugin-consents.ts'
import { calledIn, readBack, wordsOf, type Asked, type Block } from './session-reading.ts'

export const SESSION_CONTENT_PORT = 'session-content'

const SAID_CHARS = 4_000

type Read = Asked & Readonly<{ said: string; texts: readonly string[] | null }>

const saidByThePerson = (blocks: readonly Block[]): string =>
  wordsOf(blocks.filter(({ visibility }) => visibility?.toHuman !== false))
    .join('\n')
    .slice(0, SAID_CHARS)

/** Reads the entries of a session from the newest back until it knows one call: what it gave, what it asked for, and what the person had said last before it. */
export function callReader(call: string) {
  let texts: readonly string[] | null = null
  let asked: Asked | undefined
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
const done = (value: Read): PortAnswer => ({ outcome: 'done', value })

/** What is said and found in the session the caller works in, read by the id of one of its calls; nothing of another session. */
export function sessionContentPort(ctx: Context): PortFactory<PortCaller> {
  return caller => ({
    async read(input): Promise<PortAnswer> {
      const { call } = input as { call: string }
      const reading = callReader(call)
      let known: Read | undefined
      const stopped = await readBack(ctx, caller, ({ kind, blocks }) => {
        known = reading.take(kind, blocks)
        return known !== undefined
      })
      if (stopped !== undefined) return stopped
      known ??= reading.end()
      return known === undefined ? NO_CALL : done(known)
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
