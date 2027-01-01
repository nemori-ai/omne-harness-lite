import type {
  ProgramAnswer,
  ProgramCall,
  ProgramLimits,
  ProgramOutcome,
  ProgramRun,
} from '@omne-harness/execution-environment-contract'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  programToolsOf,
  type ProgramCallAnswer,
  type ProgramFunction,
  type ProgramTools,
} from '@omne-harness/tool-contract'
import {
  PROGRAM_FAILURE,
  actionPreview,
  describedAdoption,
  type CallFailure,
  type PersonText,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'
import { createAuthor, type CommandGates } from './author.ts'
import type { Answer, Failed } from './program-side.ts'
import { callsSummary, type AnsweredFailure } from './code-summary.ts'
import { keptChildren, WrittenPreviews } from './code-children.ts'
import { givenProgram, loadProgram, pickedSource } from './code-source.ts'
import { codeCommands } from './commands.ts'
import type { CodeAuthorEnvironment } from './environment.ts'
import { foregroundSettings } from './foreground-settings.ts'
import { limitField } from './pictures.ts'
import { parseConstruction, type Arguments } from './protocol.ts'
import { textBody } from './returns.ts'
import {
  OutputStage,
  STAGING_BATCH_MS,
  STAGING_MAX_BYTES,
  STAGING_START_AFTER_MS,
} from './shell-staging.ts'
import { externalData, type Undone } from './text.ts'

type Limits = ProgramLimits & Readonly<{ inFlight: number; sourceBytes: number }>

const CODE_GATES: CommandGates = {
  gates: [{ id: 'run', title: '运行程序', default: 'auto' }],
  of: { execute: 'run', help: 'run' },
}

const RULES = `Program
- code is the body of an async function, written in TypeScript. Top-level await and return work. Type annotations are erased before the run; enum, namespace and decorators are not accepted.
- The value you return is the result you receive, as JSON. console.log lines are returned too. Return only what you need: nothing else from the program reaches you.
- input (optional) is any JSON value, given as the value itself: an object as an object, not as a string that holds JSON. The program reads it as the constant input.

Calling tools
- Each callable tool is a global object named like the tool, and each of its commands is a function: await <Tool>.<command>({ ... }). A function takes one object and resolves to the declared value, not to text. The same objects are also on tools.
- Each call is a real tool call. It is permission-checked on its own and its effects are real.
- Always await a call, or pass the promises to Promise.all. Independent calls can run together with Promise.all.
- A call that does not complete throws ${PROGRAM_FAILURE} with kind, tool, command, effect and message. Catch it to continue. An uncaught error fails the program.

Not available
- No file system, network, timers, imports, require, process or fetch. Use the tools for files and the network.
- Nothing is kept between programs. Each execute starts empty.
- A failed program is never rerun. Calls that completed before the failure keep their effects, so check before you repeat them.
- Let the program count, sort and compute. Do not do that by reading.`

const PURPOSE = `Run a TypeScript program that calls tools as functions. Only what it returns enters the conversation.
Use it for exact computation or for many calls whose intermediate results you need not read: the same step on many items or pages, calls that feed each other, a large result you need a small part of, or branches and retries. Save a program you will run again to a file and run it by path.
Call tools directly when one or two small calls answer or a single batch action suffices, when you must read a result to decide the next step, or when you need the full text in the conversation.
- Flat call (no params wrapper): {"command":"execute","intent":"<why>","code":"..."}. Each programmable tool is a global called by its exact name, await <Tool>.<command>({ ... }).
- The functions of a tool and the fields they resolve to are not in its description. Read them before you write a call, unless already known or given: help says where.
- Await every call; use Promise.all for independent calls. No fs, network, timer or import; nothing persists.`

const FINDING = `Finding functions
- With Tools among your tools, search with programmable set to true lists the tools a program can call with their functions, the tools in your list too, and inspect with a tool name shows the functions of that tool. Tools itself is not callable in a program.
- Without it, take the commands and parameters from the usage of the tool itself, and return one result whole to see its fields before you rely on them.
- A program calls a tool by name; it needs no loading. Write the name of each tool you call in the program: a program is given the tools its text names.`

const BACKGROUND = `In the background
- run_in_background set to true starts the program in the background. A program in the foreground goes there by itself when it runs past the foreground time, or when the person moves it or sends something meanwhile. It is not restarted, and its outcome comes back later as a system reminder: do not run it again to get the outcome.
- In the background nobody can be asked. A call that needs approval is refused there: it throws ${PROGRAM_FAILURE} with kind denied, which the program can catch.
- Called through Tools, a program that calls tools must run in the foreground: in the background all its calls are refused.
- A program in the background runs at the same time as what you do next, and nothing orders the two. Do not change the same file or the same outside state from both.
- console.log lines go to the output of the call while the program runs. With BkgToolCalls among your tools, its output command reads them to see how far the program is; the outcome carries all of them either way.`

const GUIDE = `${RULES}

help gives the limits here.

${FINDING}`

const codeSettings = foregroundSettings({
  after:
    'Milliseconds a program waits in the foreground before it moves to the background. A program whose position waits on a person does not move, and that time does not count.',
  limit: 'Milliseconds the foreground waits for a program at most. Absent means no limit.',
  afterItem:
    'How long a program waits in the foreground before it moves to the background by itself.',
  limitItem:
    'How long the foreground waits for a program at most. When it passes, the program moves to the background.',
})

const limitsLine = (limits: Limits) =>
  `Limits: ${limits.computeMs / 1000} s of computing (waiting for a call does not count), ${Math.floor(limits.memoryBytes / 1048576)} MiB of memory, ${limits.calls} tool calls with at most ${limits.inFlight} at once, ${limits.outputBytes} bytes of result, ${limits.sourceBytes} bytes of program.`

const DECLARED = `declare class ${PROGRAM_FAILURE} extends Error { kind: string; tool: string; command: string | null; effect: "none" | "occurred" | "unknown" }\ndeclare const input: unknown`

const broken = (what: string): Failed => ({ failure: { kind: 'fault', what, effect: 'none' } })
const reported = (text: string, forPerson?: PersonText): Failed => ({
  failure: { kind: 'reported', text, ...(forPerson === undefined ? {} : { forPerson }) },
})
const NOT_ATTACHED = broken('programs cannot run in this call')
const FIND =
  'with Tools among your tools, search with programmable set to true lists the tools a program can call.'
const FIELDS =
  '\nIf a field was not there: return the result whole to see its fields, or, with Tools among your tools, inspect the tool to read what each function resolves to.'

const namesIn = (source: string): readonly string[] => [
  ...new Set(source.match(/[A-Za-z_$][A-Za-z0-9_$]*/gu) ?? []),
]

async function helpText(limits: Limits) {
  return `done Code help\n${RULES}\n\n${BACKGROUND}\n\n${limitsLine(limits)}\n\n${FINDING}\n${DECLARED}`
}

/** What the program receives for one call: the value, or an error it can catch by its kind. */
function answerOf(entry: string, answer: ProgramCallAnswer): ProgramAnswer {
  if (answer.kind === 'value') return { kind: 'value', value: answer.value ?? { kind: 'null' } }
  const { kind, effect, message } = answer.failure
  const text = (value: string | null): JsonValue =>
    value === null ? { kind: 'null' } : { kind: 'string', value }
  const [tool = entry, command = null] = entry.split('.')
  return {
    kind: 'failure',
    name: PROGRAM_FAILURE,
    message: message.startsWith(`${tool} `) ? message : `${entry}: ${message}`,
    properties: [
      { key: 'kind', value: text(kind) },
      { key: 'tool', value: text(tool) },
      { key: 'command', value: text(command) },
      { key: 'effect', value: text(effect) },
    ],
  }
}

const CALLS_UNREAD = 'what became of its calls could not be read'
const NOTE = 'Calls that completed keep their effects. The program is not rerun.'

const NOT_IN_PROGRAMS =
  'Tools is not open to programs. Call the programmable target directly as a global by its exact tool name (<Tool>.<command>(arguments) or <FunctionTool>(arguments)). With Tools among your tools, search with programmable set to true, outside the program, lists it.'

function notForPrograms(code: string, entries: Entries): string {
  const open = new Map<string, string[]>()
  for (const entry of entries) {
    const [tool = entry, command] = entry.split('.')
    open.set(tool, [...(open.get(tool) ?? []), ...(command === undefined ? [] : [command])])
  }
  const called = code.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)\s*\(/gu)
  const told = new Set<string>()
  for (const [, tool = '', command = ''] of called) {
    const commands = open.get(tool)
    if (commands !== undefined && commands.length > 0 && !commands.includes(command))
      told.add(
        `\nA program cannot call ${tool}.${command}. Call the tool ${tool} itself for it, outside the program, and give the program what it answered. A program can call ${commands.map(name => `${tool}.${name}`).join(', ')}.`,
      )
  }
  return [...told].join('')
}

function unnamed(
  outcome: Extract<ProgramOutcome, { kind: 'threw' }>,
  code: string,
  entries: Entries,
): string {
  if (outcome.name === 'ReferenceError')
    return outcome.message.startsWith('Tools is not defined')
      ? `\n${NOT_IN_PROGRAMS}`
      : `\nIf that is a tool: ${FIND}`
  if (outcome.name !== 'TypeError') return ''
  const closed = notForPrograms(code, entries)
  if (closed !== '') return closed
  return /\btools\s*\[/u.test(code)
    ? '\nWrite the name of each tool you call in the program: tools[name] with a computed name finds only the tools the text names.'
    : FIELDS
}
const consoleOf = (text: string) => (text.length === 0 ? '' : `\nconsole:\n${text}`)
const at = (line: number | null) => (line === null ? '' : ` line=${line}`)

function hint(message: string, code: string): string {
  if (/\b(import|export|require)\b/u.test(message))
    return '\nThere is nothing to import: each tool is a global object, called as await <Tool>.<command>({ ... }).'
  return !code.includes('\n') && code.includes('\\n')
    ? '\nThe code arrived as one line with the two characters \\n in it. Send real line breaks inside the JSON string.'
    : ''
}

const exceeded = (
  limits: ProgramLimits,
): Readonly<Record<Extract<ProgramOutcome, { kind: 'exceeded' }>['limit'], string>> => ({
  'compute-time': `a program may compute for ${String(limits.computeMs / 1000)} s, waiting for a call not counted. Do less in one program, or, with Shell among your tools, move heavy work to a script it runs.`,
  memory: `a program may use ${String(Math.floor(limits.memoryBytes / 1_048_576))} MiB of memory. Keep less at once: read and count in parts.`,
  calls: `a program may make ${String(limits.calls)} calls. Split the work over several programs.`,
  output: `a program may return and print ${String(limits.outputBytes)} bytes. Return only what you need, or write the rest to a file.`,
})

function failed(
  outcome: Exclude<ProgramOutcome, { kind: 'returned' }>,
  { source: code, entries }: Prepared,
  limits: ProgramLimits,
): string {
  switch (outcome.kind) {
    case 'syntax':
      return `Code execute failed kind=syntax${at(outcome.line)}\n${outcome.message}${hint(outcome.message, code)}\nNothing ran.`
    case 'threw':
      return `Code execute failed kind=threw${at(outcome.line)}\n${outcome.name}: ${outcome.message}${unnamed(outcome, code, entries)}\n${NOTE}${consoleOf(outcome.console)}`
    case 'exceeded':
      return `Code execute failed kind=exceeded limit=${outcome.limit}: ${exceeded(limits)[outcome.limit]}\n${NOTE}${consoleOf(outcome.console)}`
    case 'aborted':
      return `Code execute was stopped before the program ended.\n${NOTE}${consoleOf(outcome.console)}`
    case 'invalid-output':
      return `Code execute failed kind=invalid-output at=${outcome.path}\nThe returned value must be JSON: no undefined in arrays, functions, Map, Set, NaN, BigInt or cycles.\n${NOTE}${consoleOf(outcome.console)}`
  }
}

type Answered = {
  readonly failures: Map<number, AnsweredFailure>
  readonly previews: WrittenPreviews
  external: boolean
}

/** Hands each call of the program to the capability, no more than the limit at once, and answers it. */
function caller(
  tools: ProgramTools,
  limit: number,
  run: Promise<ProgramRun>,
  seen: Answered,
  functions: readonly ProgramFunction[],
) {
  let inFlight = 0
  const schemas = new Map(functions.map(one => [one.entry, one.parameters]))
  return (call: ProgramCall): void => {
    const { ordinal, entry } = call
    const answer = (given: ProgramCallAnswer) => {
      if (given.kind === 'failure') {
        const schema = schemas.get(entry) ?? null
        const preview = actionPreview(schema === null ? null : { schema }, call.argument)
        seen.failures.set(ordinal, { entry, failure: given.failure, preview })
      }
      if (given.kind === 'value' && given.external) seen.external = true
      void run.then(started => started.answer(ordinal, answerOf(entry, given)))
    }
    if (call.argument.kind === 'object')
      for (const { value } of call.argument.entries)
        if (value.kind === 'string') seen.previews.note(value.value)
    if (inFlight >= limit) {
      const message = `more than ${limit} calls at once; this one was not made. Await some before making more.`
      return answer({ kind: 'failure', failure: { kind: 'limit', effect: 'none', message } })
    }
    inFlight += 1
    void tools.call({ ordinal, entry, arguments: call.argument }).then(given => {
      inFlight -= 1
      answer(given)
    })
  }
}

/** The outcome of the program once it has stopped; stopping the call stops the program. */
async function outcomeOf(run: ProgramRun, signal: AbortSignal): Promise<ProgramOutcome> {
  const abort = () => run.abort()
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) abort()
  return run.outcome.finally(() => signal.removeEventListener('abort', abort))
}

type Ending = 'returned' | 'stopped' | 'failed'

/** TL-67, TL-69, TL-73: returned waits for its calls, stopped reads the table, failed closes it. */
async function closed(tools: ProgramTools, seen: Answered, ending: Ending = 'returned') {
  const table =
    ending === 'returned'
      ? await tools.settle()
      : await (ending === 'stopped' ? tools.table() : tools.abandon())
  return 'failure' in table
    ? table
    : { ok: callsSummary(table.ok, seen.failures, ending), made: keptChildren(table.ok, seen) }
}

/** The output of the program as the model reads it; marked whole when any call gave outside data. */
function shown(outcome: Extract<ProgramOutcome, { kind: 'returned' }>, external: boolean): string {
  const value =
    outcome.value === undefined ? '(the program returned nothing)' : writeJsonText(outcome.value)
  const body = `result:\n${value}${consoleOf(outcome.console)}`
  return external ? externalData(body) : body
}

const fileOf = (from: string) => (from === '' ? '' : `\n${from.trimEnd()}`)

const INPUT_NOTE =
  'note: input was a string that holds JSON, so the program read a string. To give an object or a list, give the value itself.\n'

function inputNote(input: JsonValue | undefined): string {
  if (input?.kind !== 'string' || !/^\s*[[{]/u.test(input.value)) return ''
  try {
    JSON.parse(input.value)
    return INPUT_NOTE
  } catch {
    return ''
  }
}

const EMPTY_INPUT =
  '\nnote: input arrived as an empty string, so the program read nothing from it. If you meant to give values, do not send them that way again: write them in the code, or to a file the program reads.'

const emptyInputNote = (input: JsonValue | undefined, code: string): string =>
  input?.kind === 'string' && input.value === '' && /\binput\b/u.test(code) ? EMPTY_INPUT : ''

type Entries = readonly ProgramFunction['entry'][]
type Picked = Exclude<ReturnType<typeof pickedSource>, Failed>
type Prepared = Readonly<{
  source: string
  from: string
  entries: Entries
  functions: readonly ProgramFunction[]
}>

const NO_FUNCTIONS = broken('the tools a program can call could not be read')

async function sourceOf(
  picked: Picked,
  tools: ProgramTools,
  sourceBytes: number,
  failures: Answered['failures'],
) {
  if ('code' in picked) return givenProgram(picked.code, sourceBytes)
  const reader = await tools.functions(['Files'])
  return 'failure' in reader
    ? NO_FUNCTIONS
    : loadProgram(picked.path, tools, reader.ok, sourceBytes, failures)
}

async function prepared(
  picked: Picked,
  tools: ProgramTools,
  sourceBytes: number,
  failures: Answered['failures'],
): Promise<Prepared | Failed> {
  const program = await sourceOf(picked, tools, sourceBytes, failures)
  if ('failure' in program) return program
  const { source, from } = program
  const named = await tools.functions(namesIn(source))
  if ('failure' in named) return NO_FUNCTIONS
  return { source, from, entries: named.ok.map(one => one.entry), functions: named.ok }
}

function notStarted(refused: Undone): CallFailure {
  if (refused.kind === 'rejected' && refused.reason === 'capacity')
    return {
      kind: 'busy',
      why: 'as many programs run on this machine as are allowed at once',
      again: 'later',
    }
  return refused.kind === 'unknown'
    ? { kind: 'unknown', what: 'the program started', look: null }
    : { kind: 'fault', what: 'this machine cannot run a program now', effect: 'none' }
}

async function execute(
  args: Arguments,
  environment: CodeAuthorEnvironment,
  execution: ToolExecutionContext,
  { inFlight, sourceBytes, ...limits }: Limits,
): Promise<Answer> {
  const picked = pickedSource(args)
  if ('failure' in picked) return picked
  const tools = programToolsOf(execution)
  if (tools === undefined) return NOT_ATTACHED
  const inHistory = 'code' in picked ? picked.code : picked.path
  const previews = new WrittenPreviews(inHistory)
  previews.note(inHistory)
  const seen: Answered = { failures: new Map(), previews, external: false }
  const ready = await prepared(picked, tools, sourceBytes, seen.failures)
  if ('failure' in ready) return ready
  const { source, from } = ready
  const handle = Promise.withResolvers<ProgramRun>()
  const input = args.fields.get('input')
  const stage = new OutputStage({
    writer: execution.body,
    representation: textBody,
    startAfterMs: STAGING_START_AFTER_MS,
    batchMs: STAGING_BATCH_MS,
    maxBytes: STAGING_MAX_BYTES,
  })
  const started = await environment.program.run({
    source,
    input: input ?? { kind: 'null' },
    entries: ready.entries,
    failures: [PROGRAM_FAILURE],
    limits,
    onCall: caller(tools, inFlight, handle.promise, seen, ready.functions),
    onIdle: () => {},
    onLine: line => stage.observe(`${line}\n`),
  })
  if (started.kind !== 'done') {
    await stage.finish()
    return { failure: notStarted(started) }
  }
  handle.resolve(started.value)
  const outcome = await outcomeOf(started.value, execution.signal)
  await stage.finish()
  if (outcome.kind === 'syntax') return reported(`${failed(outcome, ready, limits)}${fileOf(from)}`)
  const ending = outcome.kind === 'aborted' ? 'stopped' : 'failed'
  const calls = await closed(tools, seen, outcome.kind === 'returned' ? 'returned' : ending)
  if (outcome.kind !== 'returned') {
    const tail = 'ok' in calls ? calls.ok : CALLS_UNREAD
    return reported(
      `${failed(outcome, ready, limits)}${emptyInputNote(input, source)}\n${from}${tail}`,
      'ok' in calls ? calls.made : undefined,
    )
  }
  if ('failure' in calls)
    return reported(
      `Code execute: the program ended, but its result is not given, because ${CALLS_UNREAD}. ${NOTE} Check what they did before you run it again.`,
    )
  const text = `done Code execute\n${inputNote(input)}${from}${shown(outcome, seen.external)}\n${calls.ok}`
  return valued(text, outcome.value, calls.made)
}

// The value goes beside the text: a caller that is no reader takes it without parsing the text.
const valued = (text: string, value: JsonValue | undefined, forPerson?: PersonText): Answer => ({
  text,
  ...(value === undefined ? {} : { data: JSON.parse(writeJsonText(value)) as unknown }),
  ...(forPerson === undefined ? {} : { forPerson }),
})

export function createCodeAuthor(
  construction: JsonValue,
): ReturnType<
  ToolImplementationModule<CodeAuthorEnvironment, ToolMessageContentBlock>['createAuthor']
> {
  const parsed = parseConstruction(construction, [
    limitField('resultMaxBytes', 'Required positive safe integer for the complete returned text.'),
    limitField('computeMs', 'Required positive safe integer: milliseconds a program may compute.'),
    limitField('memoryBytes', 'Required positive safe integer: the memory of one program.'),
    limitField(
      'outputBytes',
      'Required positive safe integer: the return value and console of one program.',
    ),
    limitField('calls', 'Required positive safe integer: the tool calls of one program.'),
    limitField(
      'callsInFlight',
      'Required positive safe integer: the tool calls of one program at once.',
    ),
    limitField('sourceBytes', 'Required positive safe integer: the text of one program.'),
  ])
  if ('failure' in parsed) return fail({ field: 'construction', reason: parsed.failure.reason })
  const number = (name: string) => parsed.ok.number(name, 1)
  const limits: Limits = {
    computeMs: number('computeMs'),
    memoryBytes: number('memoryBytes'),
    outputBytes: number('outputBytes'),
    calls: number('calls'),
    inFlight: number('callsInFlight'),
    sourceBytes: number('sourceBytes'),
  }
  return succeed(
    createAuthor<CodeAuthorEnvironment>(
      'Code',
      PURPOSE,
      codeCommands,
      ['program'],
      number('resultMaxBytes'),
      GUIDE,
      (_command, args, environment, execution) => execute(args, environment, execution, limits),
      {
        encoding: 'flat',
        isolation: ['restricted-js'],
        layers: ['stateless_sandbox'],
        settings: codeSettings,
        gates: CODE_GATES,
        help: () => helpText(limits),
      },
    ),
  )
}

export const codeToolModule: ToolImplementationModule<
  CodeAuthorEnvironment,
  ToolMessageContentBlock
> = {
  executor: describedAdoption({
    owner: '@omne-harness/tool-definitions',
    name: 'Code',
    revision: '1',
    returns:
      'execute returns the value a program returned and its console lines; help returns text.',
    commands: codeCommands,
  }),
  createAuthor: createCodeAuthor,
}
