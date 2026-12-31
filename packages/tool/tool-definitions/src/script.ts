import { join } from 'node:path'
import {
  bindingKinds,
  environmentNeedAdoption,
  type CommandOutcome,
  type ProcessHandle,
} from '@omne-harness/execution-environment-contract'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  ToolCallError,
  defineFunctionTool,
  defineToolOperation,
  describedAdoption,
  readScriptConstruction,
  scriptParametersSchema,
  type CallFailure,
  type ParameterCodec,
  type ScriptConstruction,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import type { ParameterContract } from '@omne-harness/tool-contract'
import { argumentsReader } from './argument-check.ts'
import type { ShellAuthorEnvironment } from './environment.ts'
import { confinementLines, neverBegan } from './confinement-lines.ts'
import { noPlace } from './files-paths.ts'
import { STOPPED } from './media-failures.ts'
import type { Failed } from './program-side.ts'
import { adoption as vocabulary, tree } from './protocol.ts'
import { textReturns } from './returns.ts'
import { scriptHostOf, type ScriptPlace } from './script-port.ts'
import { commandFailure } from './shell-failures.ts'

const OWNER = '@omne-harness/tool-definitions'
const adoption = describedAdoption({
  owner: OWNER,
  name: 'script-tool-protocol',
  revision: '1',
  changes:
    'The arguments go to the script as one JSON object on standard input; its standard output is the result.',
})

/** The most a result may be, whatever the assembly allows: the bound the output check holds every result to. */
const RESULT_CEILING_BYTES = 1024 * 1024
const STDERR_TAIL_BYTES = 4096
const ARGUMENT_LIMITS = {
  maxBytes: 1048576,
  maxDepth: 8,
  maxItems: 4096,
  maxMembers: 64,
  maxStringLength: 1048576,
  maxNumberLength: 32,
}

type Plain = Readonly<Record<string, unknown>>
type Env = ShellAuthorEnvironment
const utf8 = new TextEncoder()

function contractOf({ parameters }: ScriptConstruction): ParameterContract {
  return {
    vocabulary,
    schema: tree(scriptParametersSchema(parameters)),
    descriptions: Object.entries(parameters.properties).flatMap(([path, property]) =>
      property.description === undefined ? [] : [{ path, text: property.description }],
    ),
  }
}

function codecOf(construction: ScriptConstruction): ParameterCodec<Plain> {
  const read = argumentsReader(ARGUMENT_LIMITS, scriptParametersSchema(construction.parameters))
  return {
    adoption,
    parse(input) {
      const given = read(input)
      return 'failure' in given ? given : succeed(given.ok.plain as Plain)
    },
  }
}

/** What one stream gave: its first bytes up to the bound, and how many it gave in all. */
class Kept {
  private readonly chunks: Uint8Array[] = []
  private held = 0
  private readonly most: number
  seen = 0
  constructor(most: number) {
    this.most = most
  }
  add(data: Uint8Array): void {
    this.seen += data.byteLength
    const room = this.most - this.held
    if (room <= 0) return
    const part = data.byteLength > room ? data.subarray(0, room) : data
    this.chunks.push(part)
    this.held += part.byteLength
  }
  text(): string {
    const all = new Uint8Array(this.held)
    let at = 0
    for (const chunk of this.chunks) {
      all.set(chunk, at)
      at += chunk.byteLength
    }
    return new TextDecoder('utf-8').decode(all)
  }
  get cut(): boolean {
    return this.seen > this.held
  }
}

type Ended = Readonly<{
  outcome: CommandOutcome | undefined
  stopped: 'time-limit' | 'cancelled' | null
  stdout: Kept
  stderr: Kept
}>

/** Reads a script to its end, or stops it at the time limit or when the call is cancelled. */
async function run(
  handle: ProcessHandle,
  signal: AbortSignal,
  timeoutMs: number,
  most: number,
): Promise<Ended> {
  const stdout = new Kept(most)
  const stderr = new Kept(STDERR_TAIL_BYTES * 4)
  let stopped: Ended['stopped'] = null
  const stop = (why: NonNullable<Ended['stopped']>) => {
    if (stopped !== null) return
    stopped = why
    void handle.stop('forced').catch(() => 'unconfirmed')
  }
  const timer = setTimeout(() => stop('time-limit'), timeoutMs)
  const cancel = () => stop('cancelled')
  signal.addEventListener('abort', cancel, { once: true })
  if (signal.aborted) cancel()
  try {
    const result = handle.result.catch(() => undefined)
    try {
      for await (const chunk of handle.output)
        (chunk.stream === 'stderr' ? stderr : stdout).add(chunk.data)
    } catch {
      return { outcome: undefined, stopped, stdout, stderr }
    }
    return { outcome: await result, stopped, stdout, stderr }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
  }
}

const tail = (text: string) =>
  utf8.encode(text).byteLength <= STDERR_TAIL_BYTES ? text : `…${text.slice(-STDERR_TAIL_BYTES)}`

function reported(head: string, { outcome, stdout, stderr }: Ended): Failed {
  const said = [head]
  if (stderr.seen > 0) said.push(`stderr (its end):\n${tail(stderr.text()).trimEnd()}`)
  if (stdout.seen > 0) said.push(`stdout:\n${stdout.text().trimEnd()}`)
  said.push(...confinementLines(outcome, stdout.text() + stderr.text(), false))
  return { failure: { kind: 'reported', text: said.join('\n') } }
}

const AFTER: Readonly<Record<ScriptConstruction['effect'], string>> = {
  read: 'It only reads, so it changed nothing.',
  write: 'Whether it did its work is not known: check before you send the call again.',
}

/** What the model reads of one run: the output of a script that exited 0, else what is known of how it ended. */
export function scriptAnswer(effect: ScriptConstruction['effect'], ended: Ended): string | Failed {
  const { outcome, stopped, stdout } = ended
  const never = neverBegan(outcome)
  if (never !== undefined)
    return reported(`The script of this tool did not run, and nothing was changed: ${never}`, {
      ...ended,
      outcome: undefined,
    })
  if (stopped === 'time-limit')
    return reported(
      `The script of this tool ran past its time limit, and was stopped. ${AFTER[effect]} The same call may take as long again.`,
      ended,
    )
  if (stopped !== null)
    return reported(`The script of this tool was stopped before it ended. ${AFTER[effect]}`, ended)
  if (outcome?.kind !== 'completed' || outcome.exit.kind === 'unknown')
    return reported(
      `The script of this tool ran, but how it ended could not be read. ${AFTER[effect]}`,
      ended,
    )
  const { exit } = outcome
  if (exit.kind === 'signal')
    return reported(
      `The script of this tool was ended by the signal ${exit.signal}. ${AFTER[effect]}`,
      ended,
    )
  if (exit.code !== 0)
    return reported(
      `The script of this tool failed with exit ${String(exit.code)}. ${AFTER[effect]}`,
      ended,
    )
  const text = stdout.text().trimEnd()
  const cut = stdout.cut
    ? `\n[the output was cut: the script wrote ${String(stdout.seen)} bytes and the first part is kept]`
    : ''
  return text === '' && cut === '' ? 'done (the script wrote nothing)' : `${text}${cut}`
}

const broken = (what: string): CallFailure => ({ kind: 'fault', what, effect: 'none' })
const closed = (why: string, instead: string | null): CallFailure => ({
  kind: 'closed',
  why,
  instead,
})

async function execute(
  construction: ScriptConstruction,
  args: Plain,
  environment: Env,
  execution: ToolExecutionContext,
): Promise<string> {
  const stop = (failure: CallFailure): never => {
    throw new ToolCallError(failure)
  }
  if (execution.signal.aborted) return stop(STOPPED)
  const placed = await scriptHostOf(execution)?.place()
  if (placed === undefined) return stop(broken('scripts cannot run in this call'))
  if (!('ok' in placed))
    return stop(broken(`its script could not be prepared: ${placed.failure.reason}`))
  const place: ScriptPlace = placed.ok
  const { directory, noDirectory } = environment
  if (directory === undefined)
    return stop(closed(`${noPlace(noDirectory)}, and the script starts in one`, null))
  const { run: how, timeoutMs, effect } = construction
  const executable = place.program(how.program)
  if (executable === undefined)
    return stop(
      closed(
        `the program ${how.program}, which runs the script, is not on this machine`,
        'tell the person, who can install it',
      ),
    )
  const started = await environment.command.start({
    executable,
    args: [join(place.directory, how.script), ...how.args],
    cwd: directory,
    env: place.env,
    outputMode: 'separate',
    stdin: utf8.encode(JSON.stringify(args)),
  })
  if (started.kind !== 'done') return stop(commandFailure(started, directory, null))
  const most = Math.min(place.resultMaxBytes, RESULT_CEILING_BYTES)
  const text = scriptAnswer(effect, await run(started.value, execution.signal, timeoutMs, most))
  if (typeof text !== 'string') return stop(text.failure)
  return utf8.encode(text).byteLength <= RESULT_CEILING_BYTES
    ? text
    : `${text.slice(0, RESULT_CEILING_BYTES / 4)}\n[the result was cut]`
}

export function createScriptAuthor(
  given: JsonValue,
): ReturnType<ToolImplementationModule<Env, ToolMessageContentBlock>['createAuthor']> {
  const read = readScriptConstruction(JSON.parse(writeJsonText(given)))
  if (!('ok' in read)) return fail({ field: 'construction', reason: read.failure.reason })
  const construction = read.ok
  const operation = defineToolOperation<
    Plain,
    string,
    Env,
    ToolMessageContentBlock,
    Extract<ToolOperationParameters, { kind: 'declared' }>
  >({
    parameters: { kind: 'declared', value: contractOf(construction) },
    returns: textReturns(adoption),
    author: {
      kind: 'ordinary',
      parameters: codecOf(construction),
      waits: [],
      executor: {
        execute: (args, environment, execution) =>
          execute(construction, args, environment, execution),
      },
      codec: {
        adoption,
        encode: (value: unknown) =>
          typeof value === 'string'
            ? succeed(utf8.encode(value))
            : fail({ reason: 'text-required' }),
        decode(bytes) {
          try {
            return succeed(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
          } catch {
            return fail({ reason: 'invalid-utf8' })
          }
        },
      },
      output: {
        adoption,
        check: ({ value }: { value: unknown }) =>
          typeof value === 'string' && utf8.encode(value).byteLength <= RESULT_CEILING_BYTES
            ? succeed(value)
            : fail({ reason: 'bounded-text-required' }),
      },
      renderer: { render: (value: string) => succeed(value) },
      program: { kind: 'none' },
    },
  })
  if ('failure' in operation)
    return fail({ field: 'operation', reason: JSON.stringify(operation.failure) })
  const author = defineFunctionTool<Env, ToolMessageContentBlock>({
    implementation: {
      description: construction.summary,
      backgroundAllowed: false,
      declarations: {
        adoption,
        environment: {
          adoption: environmentNeedAdoption,
          value: tree({ facilities: ['command'], isolation: [], layers: bindingKinds }),
        },
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
      },
    },
    operation: operation.ok,
    connects: construction.connects,
  })
  return 'failure' in author
    ? fail({ field: 'operation', reason: JSON.stringify(author.failure) })
    : author
}

/** The implementation of every tool a tenant or a workspace brings: it runs their script, and holds none of their code. */
export const scriptToolModule: ToolImplementationModule<Env, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: OWNER,
    name: 'Script',
    revision: '1',
    returns: 'The standard output of the script, or what is known of how it ended.',
    changes: 'First revision.',
  }),
  createAuthor: createScriptAuthor,
}
