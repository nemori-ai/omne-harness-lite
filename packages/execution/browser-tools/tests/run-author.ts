import { createIndependentToolScope, executeTool } from '@omne-harness/tool'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  callFailureText,
  markProgramCall,
  ToolCallError,
  type CallFailure,
  type ToolExecutionScope,
  type ToolImplementation,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'

/** A failed call as its caller reads it; the host writes a failure the same way. */
export async function told(command: string, call: () => Promise<unknown>): Promise<unknown> {
  try {
    return await call()
  } catch (error) {
    if (!(error instanceof ToolCallError)) throw error
    return callFailureText(`Browser ${command}`, error.failure)
  }
}

/** What the author returned, or the failure as its caller reads it. */
export const runTold: typeof runRaw = (implementation, command, ...rest) =>
  told(command, () => runRaw(implementation, command, ...rest))

/** What a segment came to, as its caller reads it. */
export function segmentText(command: string, result: unknown): string {
  const failure: unknown = Reflect.get(Object(result), 'failure')
  if (failure !== undefined) return callFailureText(`Browser ${command}`, failure as CallFailure)
  const ok: unknown = Reflect.get(Object(result), 'ok')
  return Reflect.get(Object(ok), 'kind') === 'completed'
    ? String(Reflect.get(Object(ok), 'value'))
    : ''
}

export async function run<E>(
  implementation: ToolImplementation<E, ToolMessageContentBlock>,
  command: string,
  args: unknown,
  environment: E,
  signal = new AbortController().signal,
) {
  const answer = await told(command, () =>
    runRaw(implementation, command, args, environment, signal),
  )
  const text = typeof answer === 'string' ? answer : Reflect.get(Object(answer), 'text')
  if (typeof text !== 'string') throw new Error('Expected readable text')
  return text
}

/** What the author returned for a call of the model: its text and, were it there, a value. */
export const runAnswer = async <E>(
  implementation: ToolImplementation<E, ToolMessageContentBlock>,
  command: string,
  args: unknown,
  environment: E,
) => (await runRaw(implementation, command, args, environment)) as { text: string; data?: unknown }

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
    if (problems !== undefined) throw new ToolCallError({ kind: 'invalid', problems })
    throw new Error(JSON.stringify(parsed.failure))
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
  let named: ToolCallError | undefined
  const execute: typeof executor.execute = async (...call) => {
    try {
      return await executor.execute(...call)
    } catch (error) {
      if (error instanceof ToolCallError) named = error
      throw error
    }
  }
  const answer = await executeTool(parsed.ok, { execute }, environment, attached(scope.ok))
  if (named !== undefined) throw named
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return answer.ok as unknown
}

export function value<T>(answer: { ok: T } | { failure: unknown }): T {
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return answer.ok
}
