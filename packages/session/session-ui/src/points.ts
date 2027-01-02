import {
  defineFunctionPoint,
  defineKeyedPoint,
  definePoint,
  defineRenderPoint,
  type ClientGuestForm,
  type FunctionPoint,
  type KeyedPoint,
  type Point,
  type PointCodec,
  type RenderPoint,
} from '@omne-harness/shell-contract'
import type { SaidMention } from './model/said-mentions.ts'
import type { BlockRead } from './model/block-reads.ts'

export type SessionSubject = Readonly<{ session: string }>

const sessionSubject: PointCodec<SessionSubject> = {
  encode: value => value.session,
  decode: text => ({ session: text }),
}

export const SESSION_DOCK = 'session.dock'
export const SESSION_AGENT_SIDE = 'session.agent-side'
export const SESSION_SIDE = 'session.side'
export const SESSION_STATUS = 'session.status'

export const sessionDock: Point<SessionSubject> = definePoint({
  name: SESSION_DOCK,
  title: '对话上方',
  summary: 'What stands above the composer of the open session, one under another.',
  subject: sessionSubject,
})

export const sessionSide: Point<SessionSubject> = definePoint({
  name: SESSION_SIDE,
  title: '会话的侧边页签',
  summary: 'The tabs of the side area of the open session.',
  subject: sessionSubject,
})

export const sessionAgentSide: KeyedPoint<SessionSubject> = defineKeyedPoint({
  name: SESSION_AGENT_SIDE,
  title: '会话的专属侧边页签',
  key: 'the exact name of the agent definition adopted by the open session',
  summary:
    'Tabs for sessions of this agent definition. Where the side area docks, it opens on the first matching tab until the person chooses.',
  subject: sessionSubject,
})

export const sessionAgentSideForm: ClientGuestForm = {
  takes: {
    kind: 'object',
    says: 'an attached tab for sessions of the agent definition named by key',
    fields: {
      id: { shape: { kind: 'text' }, says: 'this tab among the others here' },
      order: { shape: { kind: 'number' }, says: 'where it sits among them, smaller first' },
      label: {
        shape: { kind: 'text' },
        optional: true,
        says: 'what a person sees the tab called',
      },
      anchor: {
        shape: { kind: 'text' },
        optional: true,
        says: 'session.agent-side:<key> when written out',
      },
      render: {
        shape: {
          kind: 'function',
          takes: [
            {
              name: 'given',
              shape: {
                kind: 'object',
                fields: {
                  scope: { shape: { kind: 'text' }, says: 'the tenant now shown' },
                  subject: { shape: { kind: 'text' }, says: 'the open session id' },
                },
              },
            },
          ],
          gives: { kind: 'opaque', name: 'an element', says: 'what React draws' },
        },
        says: 'draws the tab body',
      },
    },
  },
  trial:
    'Publish it, then open a session using that agent definition: the tab appears in the session side area.',
  example: [
    '{"point":"session.agent-side","key":"coding","id":"notes","rank":20,"module":"notes.js","export":"notes"}',
    'notes.js:',
    "export const notes = ({ React }) => ({ id: 'notes', order: 20, label: '笔记',",
    "  render: ({ subject }) => React.createElement('div', null, subject) })",
  ].join('\n'),
  form(given, { key }) {
    if (!key || typeof given !== 'object' || given === null)
      throw new Error('An agent tab needs a definition key and a contribution.')
    const { id, order, label, render, anchor: declared } = given as Record<string, unknown>
    if (
      typeof id !== 'string' ||
      !id ||
      !Number.isFinite(order) ||
      typeof render !== 'function' ||
      (label !== undefined && typeof label !== 'string')
    )
      throw new Error('An agent tab needs an id, order and renderer.')
    const anchor = SESSION_AGENT_SIDE + ':' + key
    if (declared !== undefined && declared !== anchor)
      throw new Error('The agent tab does not match the declared definition.')
    return { id, order, label, render, anchor }
  },
}

export const SESSION_VERBS = 'session.verbs'
export const SESSION_NEW_CHOICES = 'session.new-choices'

export const sessionVerbs: Point<SessionSubject> = definePoint({
  name: SESSION_VERBS,
  title: '会话「⋯」里的动作',
  summary:
    'What a person can do to the open session from its `⋯`, beside what the session module puts there: items of a menu.',
  subject: sessionSubject,
})

export const sessionNewChoices: Point<Readonly<Record<string, never>>> = definePoint({
  name: SESSION_NEW_CHOICES,
  title: '下一个新会话的选项',
  summary: 'What a person chooses for the next new session beside its agent and its place.',
  subject: { encode: () => '', decode: () => ({}) },
})

export const SESSION_MENTION_OPEN = 'session.mention-open'

export type MentionOpened = 'opened' | 'gone' | 'cannot'
type MentionGiven = Readonly<{ tenant: string; session: string; mention: SaidMention }>
export type FileCopy = Readonly<{
  name: string
  bytes: number
  read: (to?: number) => Promise<Uint8Array>
}>
export type MentionOpener = Readonly<{
  open: (given: MentionGiven) => Promise<MentionOpened>
  copy?: (given: MentionGiven) => Promise<FileCopy | null>
}>

const saidAs = (says: string) => ({ shape: { kind: 'text' }, says }) as const
const MENTION_GIVEN = [
  {
    name: 'given',
    shape: {
      kind: 'object',
      fields: {
        tenant: saidAs('the tenant now shown'),
        session: saidAs('the session the message is in'),
        mention: {
          shape: { kind: 'json' },
          says: 'what was pointed at: source, identity, version, shown, at, lines',
        },
      },
    },
  },
] as const

export const sessionMentionOpen: FunctionPoint<MentionOpener> = defineFunctionPoint({
  name: SESSION_MENTION_OPEN,
  title: '打开点名的东西',
  summary:
    'Opens what a person pointed at in a message, when they press it there: one opener for each source of such things.',
  key: 'the name of the source, as it is on session.mention-sources of the server',
  gives: 'the tenant, the session and the mention: source, identity, version, shown, lines',
  onError: 'the person is told that this kind cannot be opened now',
  trial:
    'Publish it, point at something of that source in a message and send it, then press it in the conversation: it opens.',
  example: [
    '{"point":"session.mention-open","key":"<plugin>.notes","module":"open.js","export":"opener"}',
    'open.js:',
    'export const opener = () => ({',
    "  open: async ({ mention }) => (mention.identity === '' ? 'gone' : 'opened') })",
  ].join('\n'),
  functions: {
    open: {
      shape: {
        kind: 'function',
        takes: MENTION_GIVEN,
        gives: {
          kind: 'opaque',
          name: "a Promise of 'opened', 'gone' or 'cannot'",
          says: "'gone' also when it may not be seen",
        },
      },
      says: 'opens it as it is now',
    },
    copy: {
      optional: true,
      shape: {
        kind: 'function',
        takes: MENTION_GIVEN,
        gives: {
          kind: 'opaque',
          name: 'a Promise of { name, bytes, read }, or of null',
          says: 'read(to?) answers a Uint8Array of what is in it now, and throws when that cannot be read; null for what is no one file',
        },
      },
      says: 'what a file has in it now, so that the person can send a copy of it instead of pointing at it',
    },
  },
})

export const sessionMentionOpenForm: ClientGuestForm = {
  takes: sessionMentionOpen.contract.item.shape,
  example: sessionMentionOpen.contract.example,
  trial: sessionMentionOpen.contract.trial,
  form(given) {
    const { open, copy } = (given ?? {}) as Readonly<Record<string, unknown>>
    if (typeof open !== 'function') throw new Error('An opener needs a function open.')
    if (copy !== undefined && typeof copy !== 'function')
      throw new Error('What an opener copies with is a function.')
    return { open, ...(copy === undefined ? {} : { copy }) }
  },
}

export const sessionStatus: Point<SessionSubject> = definePoint({
  name: SESSION_STATUS,
  title: '会话的状态行',
  summary: 'The quiet facts in the status line of the open session.',
  subject: sessionSubject,
})

/** A call of a session: the session and the call reference Session listed it by. */
export type SessionCallSubject = Readonly<{ session: string; call: string }>

const sessionCallSubject: PointCodec<SessionCallSubject> = {
  encode: value => JSON.stringify([value.session, value.call]),
  decode: text => {
    const [session, call] = JSON.parse(text) as [string, string]
    return { session, call }
  },
}

export const SESSION_CALL_DETAIL = 'session.call-detail'

// Under each call in the background; the session module does not know what goes here.
export const sessionCallDetail: Point<SessionCallSubject> = definePoint({
  name: SESSION_CALL_DETAIL,
  title: '工具调用的详情',
  summary:
    'What is shown under one background call of a session, by the domain that owns its output.',
  subject: sessionCallSubject,
})

function jsonSubject<S>(holds: (value: Record<string, unknown>) => boolean): PointCodec<S> {
  return {
    encode: value => JSON.stringify(value),
    decode: text => {
      try {
        const value: unknown = JSON.parse(text)
        const read = typeof value === 'object' && value !== null && !Array.isArray(value)
        return read && holds(value as Record<string, unknown>) ? (value as S) : undefined
      } catch {
        return undefined
      }
    },
  }
}
const texts = (value: Record<string, unknown>, names: readonly string[]): boolean =>
  names.every(name => typeof value[name] === 'string')

/** The message being written in a session: `draft` changes when it is sent or dropped. */
export type SessionDraftSubject = Readonly<{ session: string; draft: string }>
/** One block of a message that is not words, with the block as the history holds it. */
export type SessionBlockSubject = Readonly<{
  session: string
  message: string
  block: string
  content: unknown
  /** Which representation the model read of this block in its latest request, when known. */
  read?: BlockRead
  openPreview?: () => void
}>

const BLOCK_EXAMPLE = [
  '{"point":"session.block-render","key":"image","module":"image-block.js","export":"block"}',
  'image-block.js:',
  'export const block = ({ React }) => ({ subject, generic }) =>',
  "  React.createElement('figure', null, generic(), React.createElement('figcaption', null, subject.block))",
].join('\n')

const TOOL_CALL_EXAMPLE = [
  '{"point":"session.tool-call","key":"mytool__run","module":"card.js","export":"card"}',
  'card.js:',
  '// Open a specific session in AppView with page: "conversation" and subject: "<session id>".',
  '// Export a function that returns the drawing function ({ subject, generic }) => element directly (or { render }).',
  'export const card = ({ React }) => ({ subject, generic }) => {',
  "  if (subject.state !== 'completed') return generic()",
  '  const { total } = JSON.parse(subject.result) // the run of mytool__run returned { total }',
  "  return React.createElement('div', null, 'Total: ' + total)",
  '}',
].join('\n')

export const SESSION_COMPOSER_ATTACHMENTS = 'session.composer-attachments'
export const SESSION_BLOCK_RENDER = 'session.block-render'
export const SESSION_TOOL_CALL = 'session.tool-call'

export const TOOL_NAMES = 'tool.tools'

export const sessionComposerAttachments: Point<SessionDraftSubject> = definePoint({
  name: SESSION_COMPOSER_ATTACHMENTS,
  title: '输入框里随话带上的东西',
  summary: 'What a draft of the composer carries beside its words.',
  subject: jsonSubject(value => texts(value, ['session', 'draft'])),
})

export const sessionBlockRender: RenderPoint<SessionBlockSubject> = defineRenderPoint({
  name: SESSION_BLOCK_RENDER,
  title: '对话里一块内容的画法',
  key: 'the kind of the block, such as image, file or voice',
  summary:
    'How a block of a message that is not text is drawn in the conversation, by its kind: an image, a file, a voice note; and the view of a tool result, by the kind omne.result-view, below the line of its call.',
  subject:
    'one block of a message: session, message and block, its ids; content, the block as the history holds it, or for omne.result-view { view, result, call }: the text of that block, the words of the result, and the id of the call; read, which form of it the model read last (original, fitted, derived or transcript), when known',
  example: BLOCK_EXAMPLE,
})

export type SaidFromDrawing =
  | Readonly<{ kind: 'sent' | 'unknown' }>
  | Readonly<{ kind: 'failed'; reason: string }>

/** One call of a tool, as the transcript holds it. */
export type SessionToolCallSubject = Readonly<{
  session: string
  call: string | null
  callId: string | null
  name: string
  startedAtMs: number | null
  arguments: unknown
  state: 'writing' | 'working' | 'completed' | 'failed' | 'no-result'
  why: 'denied' | 'cancelled' | 'ended' | null
  result: string | null
  brief: string | null
  forDrawing: readonly Readonly<{ block: string; text: string }>[] | null
  gathered: readonly SessionToolCallSubject[] | null
  say: (words: string) => Promise<SaidFromDrawing>
}>

export const sessionToolCall: RenderPoint<SessionToolCallSubject> = defineRenderPoint({
  name: SESSION_TOOL_CALL,
  revision: 6,
  title: '对话里工具调用的画法',
  key: 'the name of the tool, as the server holds it on tool.tools: OmneExtensionPoints show tool.tools lists the names',
  summary:
    'How a call of one tool is drawn in the conversation: the card of the call, by the tool.',
  keysFrom: TOOL_NAMES,
  subject:
    'one call of the tool: session; call, its reference, or null before it has one; callId (from revision 5), the name its message has for it, or null while it is written; name; startedAtMs (from revision 5), a time it did not begin before, in milliseconds, or null while that is not known; arguments, which while the call is being written are as far as they are written; state, which is writing, working, completed, failed or no-result; why (from revision 3), for a call with no result: denied, when the person or a permission refused it, cancelled, or ended, when its turn ended before it, and else null; result, what the tool answered, as text and with nothing around it, however it was called: for a tool of a plugin that returns a value, the JSON of that value; for an action of an MCP endpoint, the words the endpoint gave (a failed one says why), or null; brief (from revision 4), what the tool says the call came to in one short line for a person, or null; forDrawing (from revision 6), the texts the result holds for a drawing to read and no one else, each { block, text } by the id of its block, or null while something may still come of the call, and for one whose turn was over before its tool answered; gathered (from revision 5), all the calls of one reply that are drawn as one, this one first, or null for a call on its own; say(words) (from revision 3), which says words in this session as the person, and only right after they clicked or pressed a key in the drawing: the page shows them, and whether they were sent, as it does words typed below, so a drawing shows and keeps nothing of it. It answers { kind: sent | unknown } or { kind: failed, reason }',
  example: TOOL_CALL_EXAMPLE,
  carries: {
    writing: {
      shape: { kind: 'boolean' },
      says: 'true to draw the call while the model is still writing it too; without it the drawing is asked once the arguments are whole',
    },
    gathers: {
      shape: {
        kind: 'function',
        takes: [
          { name: 'call', shape: { kind: 'json' }, says: 'the subject of one call, gathered null' },
        ],
        gives: { kind: 'boolean' },
      },
      says: 'answers true for a call that is drawn together with the others of the same reply it answers true for: the drawing is asked once for all of them, where the first stands, and what they came to in the background is in their result and nowhere else',
    },
  },
})

export type SessionRunFailureSubject = Readonly<{
  session: string
  cause: string
  detail: string | null
  fault: Readonly<{ cause: string; upstreamStatus: string | null; throttled: boolean }> | null
}>

const textOrNull = (value: unknown): boolean => value === null || typeof value === 'string'

function faultShape(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const fault = value as Record<string, unknown>
  return (
    typeof fault['cause'] === 'string' &&
    textOrNull(fault['upstreamStatus']) &&
    typeof fault['throttled'] === 'boolean'
  )
}

export const SESSION_RUN_FAILURE = 'session.run-failure'

export const sessionRunFailure: Point<SessionRunFailureSubject> = definePoint({
  name: SESSION_RUN_FAILURE,
  title: '一轮失败时的说明',
  summary:
    'What is shown under the reason of a failed run of a session, by the domain that knows why it failed and how to set it right. The subject carries the kind of the failure, its diagnosis, and what Model said of a failed call.',
  subject: jsonSubject(
    value =>
      texts(value, ['session', 'cause']) &&
      textOrNull(value['detail']) &&
      (value['fault'] === null || faultShape(value['fault'])),
  ),
})
