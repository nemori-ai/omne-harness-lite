import type { ExtensionInput, LoopExtensionImplementation } from '@omne-harness/agent-contract'

type Invoke = LoopExtensionImplementation['invoke']
type Answer = Awaited<ReturnType<Invoke>>

/** The session a call is made for, and whether work it handed out still runs; undefined when it cannot be told. */
export type WorkOf = (
  given: unknown,
) => Promise<Readonly<{ session: string; waiting: boolean }> | undefined>

/** The names a definition reaches these by. */
export const UPKEEP = [
  'research-write-first',
  'research-second-reader-say',
  'research-second-reader',
] as const
type Name = (typeof UPKEEP)[number]

/** How much looking the user may lose who looks in or stops it now, and how many batches are held before it gives way. Minutes, not calls: some sources take a second and some a minute, and some models ask for ten at once. */
export const UNWRITTEN_MINUTES = 10
/** What took less than this the user can go over again themselves, so a second reader would cost more than it guards. */
export const RETRACED_MINUTES = 10
export const HELD_BATCHES = 4
/** More than the inquiries one process leads at once; the one used least lately goes. */
const INQUIRIES = 512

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
/** A write this long is the text itself, not a correction in it. */
const WHOLE = 1500

type Inquiry = {
  /** When the first look-up came in that the file does not hold yet. */
  since: number | null
  /** When the first look-up for this question came in. */
  began: number | null
  held: number
  batch: string
  holding: boolean
  file: string | null
  /** Order of the last whole text, and of the last work handed out. */
  written: number
  handed: number
  order: number
  readonly asked: Set<string>
}
const begun = (): Inquiry => ({
  since: null,
  began: null,
  held: 0,
  batch: '',
  holding: false,
  file: null,
  written: 0,
  handed: 0,
  order: 0,
  asked: new Set(),
})

const AS_IT_IS: Answer = { kind: 'output', value: { kind: 'observed' } }
const veto = (reason: string): Answer => ({ kind: 'output', value: { kind: 'veto', reason } })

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
  return {
    tool,
    command,
    text,
    files: paths.filter(path => typeof path === 'string'),
  }
}

const nameOf = (path: string): string => path.split('/').at(-1)!
const stemOf = (path: string): string => nameOf(path).replace(/\.\w+$/u, '')
/** The evidence beside an answer carries its name and more: it belongs to the answer and is not another one. */
const beside = (path: string, file: string | null): boolean =>
  file !== null && stemOf(path) !== stemOf(file) && stemOf(path).startsWith(`${stemOf(file)}-`)

/** The user's file this call changes; notes stand for it only while there is none. */
function changedBy(call: Call, file: string | null): string | null {
  if (call.tool === 'Files' && WRITES.has(call.command)) {
    const texts = call.files.filter(path => !PROGRAM.test(path))
    const theirs = texts.find(path => !NOTES.test(path))
    if (theirs !== undefined) return beside(theirs, file) ? file : theirs
    return file === null ? (texts[0] ?? null) : null
  }
  const name = file === null ? undefined : nameOf(file)
  return SCRIPTS.has(call.tool) && name !== undefined && writes(call.text, name) ? file : null
}

const writes = (script: string, name: string): boolean =>
  script.includes(name) &&
  (BY_SCRIPT.test(script) ||
    [...script.matchAll(REDIRECTED)].some(([, target]) => target!.endsWith(name)))

/** Writing notes or a program brings nothing in, nor does reading the answer again. */
const looksUp = ({ tool, command, files }: Call, file: string | null): boolean =>
  !STEERING.has(tool) &&
  !(tool === 'Files' && (WRITES.has(command) || files.some(path => path === file)))

const due = (looking: number): string =>
  `For ${String(looking)} minutes you have been looking things up, and the answer was not written down since. What you found is not the user's until it is in their file. Bring the file up to date first, from what you already have: the whole answer as you would give it now, within the length you set for its reader, with the marks for what is unchecked or open. It need not be right yet, you will change it. If they want no file, keep it in your notes folder. Then look this up.`

const unread = (file: string): string =>
  `Before you hand over: count the words of ${file}. Where it is longer than its reader will read, cut it; proof may go into an evidence file beside it, unless the user wants one file or set the form. And nobody but you has opened the sources it rests on. Give one research-reader the file, without your reasons, and have it open the sources behind the claims the answer depends on; then correct in place what it finds. If the user wanted it quick, or it rests on no source, leave that out.`

const minutes = (from: number | null, now: number): number =>
  from === null ? 0 : Math.floor((now - from) / 60_000)

function beforeAction(inquiry: Inquiry, subject: ExtensionInput['subject'], now: number): Answer {
  if (!('effectiveArguments' in subject)) return AS_IT_IS
  const call = callOf(subject.original.name, subject.effectiveArguments)
  inquiry.order += 1
  const changed = changedBy(call, inquiry.file)
  if (changed !== null) {
    if (!NOTES.test(changed)) inquiry.file = changed
    if (call.command === 'write' && call.text.length > WHOLE) inquiry.written = inquiry.order
    inquiry.since = null
    inquiry.held = 0
    inquiry.holding = false
    return AS_IT_IS
  }
  if (call.tool === 'Agents' && call.command === 'dispatch') inquiry.handed = inquiry.order
  if (!looksUp(call, inquiry.file)) return AS_IT_IS
  const batch = JSON.stringify(subject.batch)
  if (batch !== inquiry.batch) {
    inquiry.batch = batch
    inquiry.holding = minutes(inquiry.since, now) >= UNWRITTEN_MINUTES
    if (inquiry.holding) inquiry.held += 1
    if (inquiry.held > HELD_BATCHES) {
      inquiry.held = 0
      inquiry.holding = false
      inquiry.since = null
    }
  }
  if (inquiry.holding) return veto(due(minutes(inquiry.since, now)))
  inquiry.since ??= now
  inquiry.began ??= now
  return AS_IT_IS
}

/** What was found goes to the user with this answer, and the next question starts anew. */
const handsOver = (subject: ExtensionInput['subject'], waiting: boolean): boolean =>
  !waiting && 'proposed' in subject && subject.proposed.kind === 'complete'

/** The file to ask about at this end: written whole after the last work was handed out, long in the making, and not asked about before. */
function unreadFile(
  inquiry: Inquiry,
  subject: ExtensionInput['subject'],
  waiting: boolean,
  now: number,
): string | null {
  if (!handsOver(subject, waiting)) return null
  if (minutes(inquiry.began, now) < RETRACED_MINUTES) return null
  const { file, written, handed, asked } = inquiry
  return file !== null && written > handed && !asked.has(file) ? file : null
}

function told({ passage }: ExtensionInput, text: string): Answer {
  const id = String(passage)
    .replace(/[^\w-]/gu, '')
    .slice(-40)
  return {
    kind: 'output',
    value: {
      kind: 'inject',
      message: {
        id: `msg_${id}`,
        role: 'system_reminder',
        blocks: [
          { kind: 'text', id: `blk_${id}`, visibility: { toHuman: false, toModel: true }, text },
        ],
      },
    },
  } as Answer
}

const ANSWERS: Readonly<
  Record<Name, (given: ExtensionInput, inquiry: Inquiry, waiting: boolean, now: number) => Answer>
> = {
  'research-write-first': ({ subject }, inquiry, _, now) => beforeAction(inquiry, subject, now),
  // What is injected reaches the model; the reason of a veto at the end does not. So the first says it and the second holds.
  'research-second-reader-say': (given, inquiry, waiting, now) => {
    if (handsOver(given.subject, waiting)) inquiry.since = null
    const file = unreadFile(inquiry, given.subject, waiting, now)
    return file === null ? AS_IT_IS : told(given, unread(file))
  },
  'research-second-reader': ({ subject }, inquiry, waiting, now) => {
    const file = unreadFile(inquiry, subject, waiting, now)
    if (file === null) {
      if (handsOver(subject, waiting)) inquiry.began = null
      return AS_IT_IS
    }
    inquiry.asked.add(file)
    return veto('nobody else has opened the sources of the file')
  },
}

/** The two things an inquiry has to keep up and does not by being told: its file holds what was found, and someone else opened the sources. */
export function createUpkeep(
  clock: () => number = () => Date.now(),
): (name: Name, workOf: WorkOf) => Invoke {
  const inquiries = new Map<string, Inquiry>()
  const inquiryOf = (session: string): Inquiry => {
    const inquiry = inquiries.get(session) ?? begun()
    inquiries.delete(session)
    inquiries.set(session, inquiry)
    for (const oldest of inquiries.keys()) {
      if (inquiries.size <= INQUIRIES) break
      inquiries.delete(oldest)
    }
    return inquiry
  }
  return (name, workOf) => async given => {
    const work = await workOf(given)
    return work === undefined
      ? AS_IT_IS
      : // A definition writes its extensions on the points of Agent, never on a point of a loop.
        ANSWERS[name](given as ExtensionInput, inquiryOf(work.session), work.waiting, clock())
  }
}
