import { textReturns } from './returns.ts'
import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { CommandTable } from '@omne-harness/tool-contract'
import {
  ToolCallError,
  commandGuide,
  defineCommandTool,
  defineToolOperation,
  describedAdoption,
  given,
  type CallFailure,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperation,
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import { oneProblem } from './argument-check.ts'
import { parseConstruction } from './protocol.ts'
import {
  todoItemsOf,
  type BoundTodoItems,
  type TodoAuthorFailure,
  type TodoAuthorItem,
  type TodoAuthorReply,
} from './todo-items-port.ts'
import {
  todoAdoption,
  todoCommand,
  todoCommandNames,
  todoParameterCodec,
  type TodoArguments,
} from './todo-items-protocol.ts'

const returns = textReturns(todoAdoption)
const guide =
  'Todo items belong to the current Session. Use stable item ids. Text is preserved and must be nonblank, at most 4096 UTF-8 bytes. list defaults to 50 items, with a maximum of 100. Pass the complete next cursor to continue. When the list changed since the page before, start again from the first page. An answer with recovered true is that of a change made before: it tells the item as it was then, not as it is now. When it is not known whether a change was made, read the list before you send it again. Changing text requires add then remove, which are separate operations. No automatic Context projection is provided.'
const menu: CommandTable = {
  name: 'TodoItems',
  encoding: 'wrapped',
  guide,
  commands: todoCommandNames.map(name => {
    const command = todoCommand(name)
    return {
      name,
      summary: command.summary,
      parameters: { kind: 'declared', value: command.parameters },
      returns,
    }
  }),
}
type Asked = Exclude<TodoArguments, { kind: 'help' }>
const LIST = 'TodoItems list'
const readsOnly = ({ kind }: Asked) => kind === 'list'
const closed = (why: string, instead: string | null): CallFailure => ({
  kind: 'closed',
  why,
  instead,
})
const TELL = 'tell the person, who can go on in another session'

function todoFailure(failure: TodoAuthorFailure, args: Asked): CallFailure {
  switch (failure.kind) {
    case 'denied':
      return { kind: 'denied', why: 'this session may not use its todo items', change: null }
    case 'invalid':
      return { kind: 'invalid', problems: oneProblem(failure.field, null, failure.reason) }
    case 'todo-not-found': {
      const takes = `no item of the list has this id; ${LIST} shows them`
      return { kind: 'invalid', problems: oneProblem('item', given(failure.item), takes) }
    }
    case 'conflict':
      return { kind: 'stale', why: 'the list changed at the same moment', now: null, read: LIST }
    case 'changed':
      return {
        kind: 'stale',
        why: 'the list changed since the page before',
        now: null,
        read: `${LIST} without after`,
      }
    case 'commit-unknown':
      return { kind: 'unknown', what: 'the change to the list was made', look: LIST }
    case 'not-ready':
      return { kind: 'busy', why: 'the session is still being opened', again: 'now' }
    case 'archived':
      return closed('this session is archived, and its list does not change any more', null)
    case 'frozen':
      return closed('this session is stopped for good, because a tool of it is gone', TELL)
    case 'quarantined':
      return closed('the record of this session is damaged, and its list cannot be used', TELL)
    case 'unavailable':
      return {
        kind: 'fault',
        what: `the list could not be reached: ${failure.diagnostic}`,
        effect: readsOnly(args) ? 'none' : 'unknown',
      }
  }
}
function run(args: Asked, todos: BoundTodoItems): Promise<TodoAuthorReply> {
  switch (args.kind) {
    case 'add':
      return todos.add({ text: args.text })
    case 'remove':
      return todos.remove({ item: args.item })
    case 'mark_complete':
      return todos.markComplete({ item: args.item })
    case 'list':
      return todos.list({ after: args.after, limit: args.limit })
  }
}
const itemOf = ({ id, text, status }: TodoAuthorItem) => ({ id, text, status })
/** What a call can go on from; where the session keeps the change, and whose it is, is not for the model. */
function toldOf(done: Extract<TodoAuthorReply, { ok: unknown }>['ok']): object {
  if ('item' in done)
    return { item: itemOf(done.item), ...(done.receipt.recovered && { recovered: true }) }
  const { items, next, left } = done
  return { items: items.map(itemOf), next, ...(left && { left }) }
}
const tooLarge = (args: Asked): CallFailure =>
  args.kind === 'list'
    ? {
        kind: 'invalid',
        problems: oneProblem(
          'limit',
          String(args.limit),
          'a page of so many items is larger than one result may be; ask for fewer',
        ),
      }
    : { kind: 'ungiven', why: 'its receipt is larger than one result may be', read: LIST }

async function execute(
  args: TodoArguments,
  execution: ToolExecutionContext,
  maximum: number,
): Promise<string> {
  if (args.kind === 'help')
    return `done TodoItems help${args.name === undefined ? '' : ` ${args.name}`}\n${commandGuide(menu, args.name)}`
  const todos = todoItemsOf(execution)
  if (todos === undefined) {
    const what = 'the list cannot be reached from this call'
    throw new ToolCallError({ kind: 'fault', what, effect: 'none' })
  }
  const answer = await run(args, todos)
  if ('failure' in answer) throw new ToolCallError(todoFailure(answer.failure, args))
  const text = JSON.stringify({ ok: toldOf(answer.ok) })
  if (Buffer.byteLength(text) > maximum) throw new ToolCallError(tooLarge(args))
  return text
}

export function createTodoItemsAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const parsed = parseConstruction(construction, [
    {
      name: 'resultMaxBytes',
      kind: 'positive',
      required: true,
      description: 'Maximum complete UTF-8 output bytes.',
    },
  ])
  if ('failure' in parsed) return fail({ field: 'construction', reason: parsed.failure.reason })
  const maximum = parsed.ok.number('resultMaxBytes', 0)
  const operations: Record<
    string,
    { summary: string; operation: ToolOperation<null, ToolMessageContentBlock>; readOnly: boolean }
  > = {}
  for (const name of todoCommandNames) {
    const command = todoCommand(name)
    const operation = defineToolOperation<
      TodoArguments,
      string,
      null,
      ToolMessageContentBlock,
      Extract<ToolOperationParameters, { kind: 'declared' }>
    >({
      parameters: { kind: 'declared', value: command.parameters },
      returns,
      author: {
        kind: 'ordinary',
        parameters: todoParameterCodec(name),
        waits: [],
        executor: {
          execute: (args, _environment, execution) => execute(args, execution, maximum),
        },
        codec: {
          adoption: todoAdoption,
          encode(value: unknown) {
            return typeof value === 'string'
              ? succeed(new TextEncoder().encode(value))
              : fail({ reason: 'text-required' })
          },
          decode(bytes) {
            try {
              return succeed(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
            } catch {
              return fail({ reason: 'invalid-utf8' })
            }
          },
        },
        output: {
          adoption: todoAdoption,
          check: ({ value }: { value: unknown }) =>
            typeof value === 'string' && new TextEncoder().encode(value).byteLength <= maximum
              ? succeed(value)
              : fail({ reason: 'unavailable: output exceeds resultMaxBytes; reduce list limit' }),
        },
        renderer: { render: (value: string) => succeed(value) },
        program: { kind: 'none' },
      },
    })
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    const readOnly = name === 'help' || name === 'list'
    operations[name] = { summary: command.summary, operation: operation.ok, readOnly }
  }
  const author = defineCommandTool({
    implementation: {
      description: 'Maintain persistent pending and completed items in the current Session.',
      backgroundAllowed: false,
      declarations: {
        adoption: todoAdoption,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
      },
    },
    encoding: 'wrapped',
    guide,
    gates: [{ id: 'invoke', title: '待办', default: 'auto' }],
    commands: operations,
  })
  return 'failure' in author
    ? fail({ field: 'commands', reason: JSON.stringify(author.failure) })
    : author
}
export const todoItemsToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/tool-definitions',
    name: 'TodoItems',
    revision: '3',
    returns: 'Published raw value, model body and system offloading policy.',
    changes:
      'Five bound Session Todo commands; an answer gives each item by its id, text and status, and no number of the record behind it.',
  }),
  createAuthor: createTodoItemsAuthor,
}
