import { createIndependentToolScope, executeTool } from '@omne-harness/tool'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  markProgramCall,
  type ToolExecutionScope,
  type ToolImplementation,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'

export async function run<E>(
  implementation: ToolImplementation<E, ToolMessageContentBlock>,
  command: string,
  args: unknown,
  environment: E,
  signal = new AbortController().signal,
) {
  const answer = await runRaw(implementation, command, args, environment, signal)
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
  if ('failure' in parsed) throw new Error(JSON.stringify(parsed.failure))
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
  const answer = await executeTool(
    parsed.ok,
    operation.author.executor,
    environment,
    attached(scope.ok),
  )
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return answer.ok as unknown
}

export function value<T>(answer: { ok: T } | { failure: unknown }): T {
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return answer.ok
}
