import type { ExtensionInput, LoopExtensionImplementation } from '@omne-harness/agent-contract'

type Invoke = LoopExtensionImplementation['invoke']
type Answer = Awaited<ReturnType<Invoke>>

/** The name the researcher's definition reaches it by. */
export const WRITE_FIRST = 'research-write-first'
/** How much looking the user may lose who looks in or stops it now, and how many batches are held before it gives way. Minutes, not calls: some sources take a second and some a minute, and some models ask for ten at once. */
export const UNWRITTEN_MINUTES = 10
export const HELD_BATCHES = 4
/** More than the turns one process leads at once; the one used least lately goes. */
const TURNS = 512

/** Tools that steer the work and bring nothing in. Every other one reads a source: a page, a service, the user's own files, code, and data. */
const STEERING = new Set([
  'Agents',
  'Ask',
  'BkgToolCalls',
  'DynamicWorkflow',
  'Models',
  'Skills',
  'Tools',
])
const SCRIPTS = new Set(['Code', 'Shell'])
const WRITES = new Set(['write', 'edit', 'patch'])
const NOTES = /(?:^|\/)(?:\.?[\w-]*notes|raw|scratch|sources|tmp)(?:\.\w+)?(?:\/|$)/u
/** A program it writes to work something out is not what the user reads. */
const PROGRAM = /\.(?:[cm]?[jt]s|[jt]sx|py|rb|sh|sql|r|jl|go|rs)$/iu
const BY_SCRIPT = /write_text|writeFile|sed -i|,\s*\\*["'][aw]|Files\.(?:edit|patch|write)/u
const REDIRECTED = />>?\s*\\*["']?([^\s"'\\;|&]+)/gu

type Turn = {
  /** When the first look-up came in that the file does not hold yet. */
  since: number | null
  /** What it writes for the user: the answer, and what stands beside it. */
  readonly files: Set<string>
  held: number
  batch: string
  holding: Promise<boolean>
}
const NO = Promise.resolve(false)

type Call = Readonly<{ tool: string; command: string; text: string; files: readonly string[] }>
type Arguments = Readonly<{
  command?: unknown
  params?: Readonly<{ path?: unknown; edits?: readonly Readonly<{ path?: unknown }>[] }>
}>

function callOf(tool: string, text: string): Call {
  let read: Arguments = {}
  try {
    read = JSON.parse(text) as Arguments
  } catch {
    // Arguments that are not JSON name no command; the admission refuses the call by itself.
  }
  const command = typeof read.command === 'string' ? read.command : ''
  const edits = Array.isArray(read.params?.edits) ? read.params.edits : []
  const paths = [read.params?.path, ...edits.map(edit => edit.path)]
  return { tool, command, text, files: paths.filter(path => typeof path === 'string') }
}

const nameOf = (path: string): string => path.split('/').at(-1)!

const writes = (script: string, name: string): boolean =>
  script.includes(name) &&
  (BY_SCRIPT.test(script) ||
    [...script.matchAll(REDIRECTED)].some(([, target]) => target!.endsWith(name)))

/** Whether this call puts what was found into the user's files; notes stand for them only while there are none. */
function writesDown(call: Call, files: Set<string>): boolean {
  if (call.tool === 'Files' && WRITES.has(call.command)) {
    const texts = call.files.filter(path => !PROGRAM.test(path))
    const theirs = texts.filter(path => !NOTES.test(path))
    for (const path of theirs) files.add(path)
    return theirs.length > 0 || (files.size === 0 && texts.length > 0)
  }
  return SCRIPTS.has(call.tool) && [...files].some(path => writes(call.text, nameOf(path)))
}

/** Writing notes or a program brings nothing in, nor does reading the answer again. */
const looksUp = ({ tool, command, files }: Call, theirs: Set<string>): boolean =>
  !STEERING.has(tool) &&
  !(tool === 'Files' && (WRITES.has(command) || files.some(path => theirs.has(path))))

const due = (minutes: number): string =>
  `For ${String(minutes)} minutes you have been looking things up, and the answer was not written down since. What you found is not the user's until it is in their file. Bring the file up to date first, from what you already have: the whole answer as you would give it now, within the length you set for its reader, with the marks for what is unchecked or open. It need not be right yet, you will change it. If they want no file, keep it in your notes folder. Then look this up.`

const minutesOf = ({ since }: Turn, now: number): number =>
  since === null ? 0 : Math.floor((now - since) / 60_000)

/** Opens a batch: it is held whole or not at all, and after some held ones in a row it gives way. */
function open(turn: Turn, now: number, isLed: () => Promise<boolean>): void {
  turn.holding = NO
  if (minutesOf(turn, now) < UNWRITTEN_MINUTES) return
  if (turn.held === HELD_BATCHES) {
    turn.since = null
    turn.held = 0
    return
  }
  turn.held += 1
  turn.holding = isLed()
}

/**
 * Holds back more looking-up until what was found is in the user's file: told to, a model agrees and looks up one thing more.
 * `isLed`: whether the researcher leads the session the call is made for. What it sends out passes here too, and writes no answer.
 */
export function writeFirst(
  isLed: (given: unknown) => Promise<boolean>,
  clock: () => number = () => Date.now(),
): Invoke {
  const turns = new Map<string, Turn>()
  const turnOf = (execution: string): Turn => {
    const turn = turns.get(execution) ?? {
      since: null,
      files: new Set<string>(),
      held: 0,
      batch: '',
      holding: NO,
    }
    turns.delete(execution)
    turns.set(execution, turn)
    if (turns.size > TURNS) turns.delete(turns.keys().next().value!)
    return turn
  }
  const veto = async (given: ExtensionInput): Promise<string | null> => {
    const { execution, subject } = given
    if (!('effectiveArguments' in subject)) return null
    const [turn, now] = [turnOf(execution), clock()]
    const call = callOf(subject.original.name, subject.effectiveArguments)
    if (writesDown(call, turn.files)) {
      Object.assign(turn, { since: null, held: 0, holding: NO })
      return null
    }
    if (!looksUp(call, turn.files)) return null
    const batch = JSON.stringify(subject.batch)
    if (batch !== turn.batch) {
      turn.batch = batch
      open(turn, now, () => isLed(given))
    }
    if (await turn.holding) return due(minutesOf(turn, now))
    turn.since ??= now
    return null
  }
  return async given => {
    const reason = await veto(given as ExtensionInput)
    return {
      kind: 'output',
      value: reason === null ? { kind: 'observed' } : { kind: 'veto', reason },
    } satisfies Answer
  }
}
