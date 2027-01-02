import type { Said } from '@omne-harness/guardian-contract'
import { askedIn, blocksOf, exitOf, type Block } from '@omne-harness/session-reading'
import { answersIn, fieldsOf } from './answers.ts'
import { changedByOthers, NO_FILES, touched, type Files } from './made.ts'
import type { ChangedIn, LogEntry } from './ports.ts'

/** The one source by which a person sends their own words. What an extension sends in their name has another. */
const PERSON = 'session.member'
const AGENTS: ReadonlySet<string> = new Set(['dispatch.instruction', 'dispatch.message'])
export const KINDS = [
  'message.user',
  'message.system_reminder',
  'message.assistant',
  'message.tool',
  'intake.routed',
  'session.created',
] as const

type Call = Readonly<{ tool: string; arguments: unknown }>
export type Uttered = Said & Readonly<{ entry: string; atMs: number | null }>
type Pending = Readonly<{ id: string; text: string; atMs: number | null }>
/** What one log holds for a review, up to an entry. It only grows. */
export type LogRead = Readonly<{
  through: string | null
  sinceMs: number | null
  said: readonly Uttered[]
  drafted: readonly string[]
  inputs: ReadonlySet<string>
  agent: string
  pending: Pending | null
  calls: ReadonlyMap<string, Call>
  wrote: ReadonlySet<string>
  files: Files
  lastTest: Readonly<{ command: string; exit: number }> | null
}>
export const UNREAD: LogRead = {
  through: null,
  sinceMs: null,
  said: [],
  drafted: [],
  inputs: new Set(),
  agent: '',
  pending: null,
  calls: new Map(),
  wrote: new Set(),
  files: NO_FILES,
  lastTest: null,
}

type Shown = Block & Readonly<{ origin?: unknown; visibility?: unknown }>
const isTheirs = ({ kind, origin, visibility }: Shown): boolean =>
  kind === 'text' && origin === undefined && fieldsOf(visibility)['toHuman'] !== false
const textsOf = (blocks: readonly Block[]): readonly string[] =>
  (blocks as readonly Shown[])
    .filter(isTheirs)
    .flatMap(({ text }) => (typeof text === 'string' ? [text] : []))
const isToldToModel = ({ visibility }: Block): boolean => visibility?.toModel !== false
const WORDLESS = '（只有图片、文件或录音，没有文字）'

const SHORT = 24
const ANSWERED = 400
const answering = (text: string, agent: string) =>
  text.length <= SHORT && agent !== '' ? { answering: agent.slice(-ANSWERED) } : {}

/** The person wrote instead of deciding on a card: this is what comes before their words, and only the engine marks a result as denied. */
const GUIDANCE = 'The person answered the approval card with guidance instead of a decision.'
const TESTS =
  /\b(?:vitest|jest|mocha|pytest|unittest|cargo\s+(?:nextest|test)|go\s+test|ctest|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test)\b/u
const WRITES: ReadonlySet<unknown> = new Set(['write', 'edit', 'patch'])

export const paramsOf = (given: unknown) => {
  const args = fieldsOf(given)
  return 'params' in args ? fieldsOf(args['params']) : args
}
export function pathsIn(given: unknown): readonly string[] {
  const { path, edits } = paramsOf(given)
  const all = [path, ...(Array.isArray(edits) ? edits.map(each => fieldsOf(each)['path']) : [])]
  return all.filter(each => typeof each === 'string')
}
/** The files an act on files writes; none for any other. */
export const pathsWritten = ({ tool, arguments: given }: Call): readonly string[] =>
  tool === 'Files' && WRITES.has(fieldsOf(given)['command']) ? pathsIn(given) : []

type Draft = {
  said: Uttered[]
  drafted: string[]
  inputs: Set<string>
  calls: Map<string, Call>
  wrote: Set<string>
} & { -readonly [K in 'agent' | 'pending' | 'lastTest' | 'sinceMs' | 'files']: LogRead[K] }

function routed(draft: Draft, payload: unknown, changedIn: ChangedIn): void {
  const { pending } = draft
  const { source, input } = fieldsOf(payload)
  const name = fieldsOf(source)['name']
  if (pending === null || typeof input !== 'string' || typeof name !== 'string') return
  // Handed on into the next segment, an input stands in the log twice.
  if (draft.inputs.has(input)) return
  draft.inputs.add(input)
  const { id: entry, atMs, text } = pending
  const changed = changedIn(name, text)
  if (changed !== null) draft.files = changedByOthers(draft.files, changed)
  if (name === PERSON)
    draft.said.push({ entry, atMs, text: text || WORDLESS, ...answering(text, draft.agent) })
  else if (AGENTS.has(name) && text !== '') draft.drafted.push(text)
}

function answered(draft: Draft, { id: entry, atMs, payload }: LogEntry): void {
  const [head, ...rest] = blocksOf({ payload })
  if (head?.kind !== 'tool_result' || typeof head.callId !== 'string') return
  const call = draft.calls.get(head.callId)
  if (call === undefined) return
  const [first = '', ...more] = textsOf(rest.filter(isToldToModel))
  const outcome = fieldsOf(head)['outcome']
  if (outcome === 'denied') {
    if (first.includes(GUIDANCE) && more.length > 0)
      draft.said.push({ entry, atMs, text: more.join('\n') })
    return
  }
  if (call.tool === 'Ask' && outcome === undefined)
    for (const said of answersIn(call.arguments, first)) draft.said.push({ entry, atMs, ...said })
  for (const path of pathsWritten(call)) draft.wrote.add(path)
  if (call.tool === 'Files' && outcome === undefined)
    draft.files = touched(draft.files, fieldsOf(call.arguments)['command'], pathsIn(call.arguments))
  const { script } = paramsOf(call.arguments)
  const exit = call.tool === 'Shell' ? exitOf([first, ...more].join('\n')) : null
  if (typeof script === 'string' && TESTS.test(script) && exit !== null)
    draft.lastTest = { command: script, exit }
}

/** The log read on from where it was read to. */
export function readOn(
  known: LogRead,
  entries: readonly LogEntry[],
  changedIn: ChangedIn,
): LogRead {
  const draft: Draft = {
    ...known,
    said: [...known.said],
    drafted: [...known.drafted],
    inputs: new Set(known.inputs),
    calls: new Map(known.calls),
    wrote: new Set(known.wrote),
  }
  for (const entry of entries) {
    const { kind, id, atMs, payload } = entry
    const blocks = blocksOf({ payload })
    if (kind === 'intake.routed') routed(draft, payload, changedIn)
    // Only an entry right before `intake.routed` is the message of that input.
    draft.pending =
      kind === 'message.user' || kind === 'message.system_reminder'
        ? { id, atMs, text: textsOf(blocks).join('\n').trim() }
        : null
    if (kind === 'session.created') draft.sinceMs ??= atMs
    if (kind === 'message.assistant') {
      const words = textsOf(blocks).join('\n').trim()
      if (words !== '') draft.agent = words
      for (const { ref, tool, arguments: given } of askedIn(blocks))
        draft.calls.set(ref, { tool, arguments: given })
    }
    if (kind === 'message.tool') answered(draft, entry)
  }
  return { ...draft, through: entries.at(-1)?.id ?? known.through }
}
