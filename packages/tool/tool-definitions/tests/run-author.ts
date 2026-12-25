import { createIndependentToolScope, executeTool } from '@omne-harness/tool'
import type { ToolResult } from '@omne-harness/tool-contract'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  callFailureText,
  markProgramCall,
  ToolCallError,
  type CallFailure,
  type ToolExecutionScope,
  type ToolExecutor,
  type ToolImplementation,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'

/** A failure as an author names it, with the words its caller reads as the message. */
export function toldFailure(command: string, failure: CallFailure): ToolCallError {
  const error = new ToolCallError(failure)
  error.message = callFailureText(command, failure)
  return error
}
/** What the caller of a call reads, whether it gave an answer or failed. */
export async function told(call: () => Promise<unknown>): Promise<unknown> {
  try {
    return await call()
  } catch (error) {
    if (error instanceof ToolCallError) return error.message
    throw error
  }
}

export async function run<E>(
  implementation: ToolImplementation<E, ToolMessageContentBlock>,
  command: string,
  args: unknown,
  environment: E,
  signal = new AbortController().signal,
) {
  const answer = await told(() => runRaw(implementation, command, args, environment, signal))
  const text = typeof answer === 'string' ? answer : Reflect.get(Object(answer), 'text')
  if (typeof text !== 'string') throw new Error('Expected readable text')
  return text
}

/** The failure of a call, as its author named it. */
export async function failureOf(call: () => Promise<unknown>): Promise<CallFailure> {
  try {
    await call()
  } catch (error) {
    if (error instanceof ToolCallError) return error.failure
    throw error
  }
  throw new Error('Expected a failed call')
}

/** What the author returned for a call a program made: its text and, when it has one, its value. */
export async function runForProgram<E>(
  implementation: ToolImplementation<E, ToolMessageContentBlock>,
  command: string,
  args: unknown,
  environment: E,
) {
  const answer = await runRaw(implementation, command, args, environment, undefined, true)
  return answer as { text: string; data?: unknown }
}

/** What a command that gives blocks gave; the words of a failure stand in one block of text. */
export async function runBlocks<E>(
  ...call: Parameters<typeof runRaw<E>>
): Promise<ToolResult<ToolMessageContentBlock>> {
  const answer = await told(() => runRaw(...call))
  const content = [{ kind: 'text', text: answer }]
  return (typeof answer === 'string' ? { content } : answer) as ToolResult<ToolMessageContentBlock>
}

/** What the author of the command returned, before any rendering. */
export async function runRaw<E>(
  implementation: ToolImplementation<E, ToolMessageContentBlock>,
  command: string,
  args: unknown,
  environment: E,
  signal = new AbortController().signal,
  fromProgram = false,
  attached: (scope: ToolExecutionScope) => ToolExecutionScope = scope => scope,
) {
  const registration = readToolRegistration(implementation)
  if (registration?.kind !== 'commands') throw new Error('Expected commands')
  const operation = registration.operations.find(([name]) => name === command)?.[1]
  if (operation === undefined) throw new Error('Missing command')
  const text = JSON.stringify(args)
  const parsed = operation.author.parameters.parse({
    original: text,
    effective: text,
    complete: true,
  })
  if ('failure' in parsed) {
    const { problems } = parsed.failure
    if (problems === undefined) throw new Error(JSON.stringify(parsed.failure))
    throw toldFailure(command, { kind: 'invalid', problems })
  }
  const scope = createIndependentToolScope({
    limits: {
      authorBufferBytes: 65536,
      authorBufferItems: 100,
      authorWaitHistoryBytes: 65536,
      authorWaitHistoryItems: 100,
    },
    signal,
    process: null,
    waits: null,
  })
  if ('failure' in scope) throw new Error(JSON.stringify(scope.failure))
  if (fromProgram) markProgramCall(scope.ok)
  const { executor } = operation.author
  if (!('execute' in executor)) throw new Error('Expected a command that runs at once')
  return executeNamed(command, executor, parsed.ok, environment, attached(scope.ok))
}

/** Runs an author as Tool does; what it named as its failure comes back in the words its caller reads. */
export async function executeNamed<A, R, E>(
  command: string,
  executor: ToolExecutor<A, R, E>,
  args: A,
  environment: E,
  scope: ToolExecutionScope,
): Promise<R> {
  let named: ToolCallError | undefined
  const execute: typeof executor.execute = async (...call) => {
    try {
      return await executor.execute(...call)
    } catch (error) {
      if (error instanceof ToolCallError) named = error
      throw error
    }
  }
  const answer = await executeTool(args, { execute }, environment, scope)
  if (named !== undefined) throw toldFailure(command, named.failure)
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return answer.ok
}

export function value<T>(answer: { ok: T } | { failure: unknown }): T {
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return answer.ok
}
