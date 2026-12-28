import { LIVE_ERRAND } from './sources.ts'

/** What a session said while a call was open, for the front of that call. `settles`: the errands of the call this is the end of. */
export type LineSaid = Readonly<{ text: string; speak: boolean; settles: readonly string[] }>
export type LineEntry = Readonly<{ id: string; kind: string; payload: unknown }>

export const LINE_KINDS: readonly string[] = Object.freeze([
  'message.user',
  'message.assistant',
  'intake.routed',
  'intake.released',
  'intake.dropped',
  'intake.taken-back',
  'run.started',
  'run.batch-taken',
  'run.terminal',
  'session.opened',
])

type Fields = Readonly<Record<string, unknown>>
type Run = Readonly<{ initial: readonly string[]; replied: boolean }>

export type LineState = Readonly<{
  /** The errands of the call that nothing settled yet, by their input. */
  open: ReadonlyMap<string, Readonly<{ errand: string; taken: boolean }>>
  run: Run
  /** The words of the message whose input is routed next. */
  typed: string
}>

const NO_RUN: Run = Object.freeze({ initial: Object.freeze([]), replied: false })
export const LINE_START: LineState = Object.freeze({ open: new Map(), run: NO_RUN, typed: '' })

const fields = (value: unknown): Fields =>
  typeof value === 'object' && value !== null ? (value as Fields) : {}
const texts = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter(each => typeof each === 'string') : []
const blocksOf = (message: unknown): readonly Fields[] => {
  const { blocks } = fields(message)
  return Array.isArray(blocks) ? blocks.map(fields) : []
}
const wordsOf = (blocks: readonly Fields[]): string =>
  blocks
    .flatMap(({ kind, text, visibility }) =>
      kind === 'text' && typeof text === 'string' && fields(visibility)['toHuman'] === true
        ? [text]
        : [],
    )
    .join('\n')
    .trim()

/** The last thing an agent said to the person, of entries the newest first. */
export function lastWords(entries: readonly LineEntry[]): string {
  const said = entries.filter(({ kind }) => kind === 'message.assistant')
  return (
    said.map(({ payload }) => wordsOf(blocksOf(fields(payload)['message']))).find(Boolean) ?? ''
  )
}

type Step = Readonly<{ state: LineState; said: LineSaid | null }>
const quiet = (state: LineState): Step => ({ state, said: null })
const aside = (text: string): LineSaid | null =>
  text === '' ? null : { text, speak: false, settles: [] }

function settle(state: LineState, over: (input: string, taken: boolean) => boolean) {
  const gone = [...state.open].filter(([input, { taken }]) => over(input, taken))
  const open = new Map([...state.open].filter(([input, { taken }]) => !over(input, taken)))
  return { state: { ...state, open }, settles: gone.map(([, { errand }]) => errand) }
}

function assistant(state: LineState, { message }: Fields): Step {
  const blocks = blocksOf(message)
  const text = wordsOf(blocks)
  if (blocks.some(({ kind }) => String(kind).startsWith('tool_call')))
    return { state, said: aside(text) }
  if (text === '') return quiet(state)
  const { state: next, settles } = settle(state, (_input, taken) => taken)
  return {
    state: { ...next, run: { ...state.run, replied: true } },
    said: { text, speak: true, settles },
  }
}

function routed(state: LineState, front: string, { input, source, said }: Fields): Step {
  const { name, entry } = fields(source)
  const typed = { ...state, typed: '' }
  if (entry === 'login')
    return {
      state: typed,
      said: aside(state.typed && `The person typed in the session: ${state.typed}`),
    }
  const { errand, front: from } = fields(said)
  if (name !== LIVE_ERRAND || from !== front || typeof errand !== 'string') return quiet(typed)
  const open = new Map(state.open).set(String(input), { errand, taken: false })
  return quiet({ ...typed, open })
}

const NO_REPLY: Readonly<Record<string, string>> = {
  completed: 'The agent ended its round without a word to say.',
  cancelled: 'The agent was stopped before it answered.',
  failed: 'The round of the agent failed before it answered.',
}

function overWithout(
  state: LineState,
  outcome: string,
  over: (input: string, taken: boolean) => boolean,
): Step {
  const { state: next, settles } = settle(state, over)
  const silent = !state.run.replied || settles.length > 0
  const text = NO_REPLY[outcome]
  return {
    state: { ...next, run: NO_RUN },
    said: silent && text !== undefined ? { text, speak: false, settles } : null,
  }
}

/** A Run is over. One that handed off goes on in the next session with what it took; one that ends otherwise leaves no errand of its own open. */
function ended(state: LineState, { terminal }: Fields): Step {
  const outcome = String(fields(terminal)['outcome'])
  if (outcome === 'handed-off') return quiet({ ...state, run: NO_RUN })
  const { initial } = state.run
  return overWithout(
    state,
    outcome,
    (input, taken) => taken || (outcome !== 'completed' && initial.includes(input)),
  )
}

const TAKEN_BACK = 'What was asked on the call was taken back.'

function dropped(state: LineState, inputs: readonly string[]): Step {
  const { state: next, settles } = settle(state, input => inputs.includes(input))
  return {
    state: next,
    said: settles.length === 0 ? null : { text: TAKEN_BACK, speak: false, settles },
  }
}

function taken(state: LineState, { batch }: Fields): Step {
  const ordered = texts(fields(batch)['ordered'])
  const open = new Map(
    [...state.open].map(([input, each]) => [
      input,
      ordered.includes(input) ? { ...each, taken: true } : each,
    ]),
  )
  return quiet({ ...state, open })
}

export function lineAfter(state: LineState, front: string, { kind, payload }: LineEntry): Step {
  const entry = fields(payload)
  switch (kind) {
    case 'message.user':
      return quiet({ ...state, typed: wordsOf(blocksOf(entry['message'])) })
    case 'message.assistant':
      return assistant(state, entry)
    case 'intake.routed':
      return routed(state, front, entry)
    case 'run.started':
      return quiet({ ...state, run: { initial: texts(entry['initial']), replied: false } })
    case 'run.batch-taken':
      return taken(state, entry)
    case 'run.terminal':
      return ended(state, entry)
    case 'session.opened':
      return entry['goesOn'] === null
        ? overWithout(state, 'failed', (_input, each) => each)
        : quiet(state)
    case 'intake.released':
      return dropped(state, texts(entry['inputs']))
    case 'intake.dropped':
    case 'intake.taken-back':
      return dropped(state, texts([entry['input']]))
    default:
      return quiet(state)
  }
}
