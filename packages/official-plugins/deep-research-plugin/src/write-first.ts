import type { ExtensionInput, LoopExtensionImplementation } from '@omne-harness/agent-contract'

type Invoke = LoopExtensionImplementation['invoke']
type Answer = Awaited<ReturnType<Invoke>>

export const WRITE_FIRST = 'research-write-first'
/** How much looking the user may lose who stops it now. Minutes, not calls: some sources take a second and some a minute. */
export const UNWRITTEN_MINUTES = 10
export const HELD_BATCHES = 2
const TURNS_KEPT = 512

/** These bring nothing in. Every other tool reads a source: a page, a service, the user's own files, code, and data. */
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
const NOTES = /(?:^|\/)(?:\.?(?:[\w-]+-)?notes|raw|scratch|sources|tmp)\/|(?:^|\/)notes\.\w+$/u
const BY_SCRIPT = /write_text|writeFile|sed -i|,\s*\\*["'][aw]|Files\.(?:edit|patch|write)/u
const SCRIPT_TARGETS = [
  />>?\s*\\*["']?([^\s"'\\;|&]+)/gu,
  /(?:open|Path)\(\s*\\*["']([^"'\\]+)\\*["']\s*(?:,\s*\\*["'][aw]|\)\.write)/gu,
  /(?:to_(?:csv|excel|json|markdown)|writeFile(?:Sync)?|save)\(\s*\\*["']([^"'\\]+)/gu,
]

type Turn = {
  since: number | null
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
    // The admission refuses arguments that are not JSON by itself.
  }
  const command = typeof read.command === 'string' ? read.command : ''
  const edits = Array.isArray(read.params?.edits) ? read.params.edits : []
  const paths = [read.params?.path, ...edits.map(edit => edit.path)]
  return { tool, command, text, files: paths.filter(path => typeof path === 'string') }
}

const nameOf = (path: string): string => path.split('/').at(-1)!

const targetsOf = (script: string): readonly string[] =>
  SCRIPT_TARGETS.flatMap(target => [...script.matchAll(target)].map(([, path]) => path!)).filter(
    path => /\.\w+$/u.test(path),
  )

/** Notes stand for the user's files only while there are none. */
function writesDown(call: Call, files: Set<string>): boolean {
  const byScript = SCRIPTS.has(call.tool)
  if (!byScript && !(call.tool === 'Files' && WRITES.has(call.command))) return false
  const written = byScript ? targetsOf(call.text) : call.files
  const theirs = written.filter(path => !NOTES.test(path))
  const isNamed = BY_SCRIPT.test(call.text) && [...files].some(at => call.text.includes(nameOf(at)))
  for (const path of theirs) files.add(path)
  return theirs.length > 0 || (byScript && isNamed) || (files.size === 0 && written.length > 0)
}

const looksUp = ({ tool, command, files }: Call, theirs: Set<string>): boolean =>
  !STEERING.has(tool) &&
  !(tool === 'Files' && (WRITES.has(command) || files.some(path => theirs.has(path))))

const due = (minutes: number): string =>
  `For ${String(minutes)} minutes you have been looking things up, and the answer was not written down since. What you found is not the user's until it is in their file. Bring the file up to date first, from what you already have: the whole answer as you would give it now, in the form they asked for, with the marks for what is unchecked or open. It need not be right yet, you will change it. If they want no file, or none yet, keep it in your notes folder. Then look this up.`

const minutesOf = ({ since }: Turn, now: number): number =>
  since === null ? 0 : Math.floor((now - since) / 60_000)

function open(turn: Turn, now: number, isNamed: () => Promise<boolean>): void {
  turn.holding = NO
  if (minutesOf(turn, now) < UNWRITTEN_MINUTES) return
  if (turn.held === HELD_BATCHES) {
    turn.since = null
    turn.held = 0
    return
  }
  turn.held += 1
  turn.holding = isNamed()
}

/** The user may look in or stop it at any time. `isNamed`: what such an agent sends out passes here too, and writes no answer. */
export function writeFirst(
  isNamed: (given: unknown) => Promise<boolean>,
  clock: () => number = () =>
    /* wall-clock: operation-timing -- how long a turn looked things up without writing them down */ Date.now(),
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
    if (turns.size > TURNS_KEPT) turns.delete(turns.keys().next().value!)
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
    if (call.tool === 'Ask') turn.since = null
    if (!looksUp(call, turn.files)) return null
    const batch = JSON.stringify(subject.batch)
    if (batch !== turn.batch) {
      turn.batch = batch
      open(turn, now, () => isNamed(given))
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
