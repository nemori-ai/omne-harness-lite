import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  ToolCallError,
  defineFunctionTool,
  defineToolOperation,
  describedAdoption,
  given,
  type CallFailure,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import { workspaceSwitchOf, type SwitchAnswer, type SwitchTarget } from './port.ts'
import { switchAdoption, switchContract, switchParameterCodec, tree } from './protocol.ts'

const OWNER = '@omne-harness/workspace-tools'
const NAME = 'SwitchWorkspace'
const stringSchema = describedAdoption({
  owner: OWNER,
  name: 'string-output',
  revision: '1',
  schema: { type: 'string' },
})
const returns = {
  kind: 'ordinary',
  value: {
    kind: 'encoded-value',
    codec: switchAdoption,
    value: {
      identity: {
        id: stringSchema.name,
        revision: stringSchema.revision,
        digest: stringSchema.digest,
      },
      definition: {
        schema: tree({ type: 'string' }),
        vocabulary: switchAdoption,
        descriptions: [],
      },
    },
  },
  program: { kind: 'none' },
  body: {
    kind: 'text',
    codec: describedAdoption({
      owner: OWNER,
      name: 'utf8-text-body',
      revision: '1',
      encoding: 'UTF-8',
    }),
  },
  offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
} as const

export const SWITCH_DESCRIPTION =
  'Change the workspace this session works in: relative paths and commands then start in it. It takes the place of the main workspace; the others attached stay. It does not attach one more at the same time. Pass a top-level JSON object (no command wrapper) with exactly one of directory, workspace. The change takes effect from your next step: make the calls that need the new directory then.'

const NEXT_STEP =
  'This takes effect from your next step. Calls already made in this step, and any made before it ends, still run in the directory they were given. What the workspace brings, such as a skill or a tool, can be found from the next run on, not in this one.'

const NOT_YOURS =
  'you have no such workspace or directory; workspace takes the id of a workspace (it starts with wsp_, an instance id is not one) and directory takes a path. A directory that is to be a member of a DRB needs no switch: it is named by its ref where the DRB is made'

const wrong = (target: SwitchTarget, takes: string): CallFailure => {
  const value = target.kind === 'directory' ? target.directory : target.workspace
  return { kind: 'invalid', problems: [{ at: target.kind, got: given(value), takes }] }
}
const closed = (why: string, instead: string | null): CallFailure => ({
  kind: 'closed',
  why,
  instead,
})
const SHARED = closed(
  'this session works in a DRB that other sessions use too',
  'with DRB among your tools, derive with use and no title makes a copy for this session alone, then switch again; without it, ask the person',
)
const chosen = (choices: readonly string[] = []) =>
  choices.length === 0 ? '' : `, one of ${choices.join(', ')}`

const NOT_JOINED =
  'the workspace cannot take it; ask the person to add it as a workspace of its own'
/** What is wrong with the directory a call gave, by the word of whoever looked at it. */
const DIRECTORY_FAULTS: Readonly<Record<string, string>> = {
  'not-registered':
    'it is an instance of no workspace of yours, and no single one could take it; only a person can register it, so ask the person to choose it for this session, or give another working copy of the repository of a workspace you can use, which needs no registering',
  'not-the-same-resource': NOT_JOINED,
  occupied: NOT_JOINED,
  'not-a-working-copy':
    'it is no working copy of the repository of that workspace; make one with git worktree add, or ask the person to add it',
  'unsupported-ref-format': 'its repository stores its refs in a format that is not supported',
  'not-found': 'there is no such directory; create it first',
  'not-a-directory': 'it is no directory',
  'not-an-absolute-path': 'it takes an absolute path',
  'invalid-request': 'it takes an absolute path',
  'not-the-real-path': 'it goes through a link; give the path it leads to',
  replaced:
    'another directory stands there now than the one that was added; ask the person to add it again',
}

/** Why the session was not switched, as what the caller can do about it. */
function refusalOf(
  target: SwitchTarget,
  { reason, choices, said }: Extract<SwitchAnswer, { kind: 'refused' }>,
): CallFailure {
  switch (reason) {
    case 'not-permitted':
      return wrong(target, NOT_YOURS)
    case 'no-instance':
      return wrong(
        target,
        'this workspace has no directory yet; give directory with one to work in',
      )
    case 'more-than-one-instance':
      return wrong(
        target,
        `this workspace has several directories; give directory in its place${chosen(choices)}`,
      )
    case 'instance-unavailable':
      return closed(
        'that directory cannot be worked in now',
        'choose another, or, with Shell among your tools, see whether it is there',
      )
    case 'shared':
      return SHARED
    case 'archived':
      return closed('this session is archived', null)
    case 'frozen':
      return closed('this session takes no changes now', 'tell the person')
    default: {
      if (said !== undefined) return closed(said.why, said.next)
      const takes = DIRECTORY_FAULTS[reason]
      return takes === undefined
        ? closed(`the workspace does not take this: ${reason}`, null)
        : wrong(target, takes)
    }
  }
}

const silent = (diagnostic: string): CallFailure => ({
  kind: 'fault',
  what: `the workspace cannot be switched now (${diagnostic})`,
  effect: 'none',
})

export function answerText(target: SwitchTarget, answer: SwitchAnswer): string {
  switch (answer.kind) {
    case 'switched':
      return `done ${NAME} directory=${answer.directory ?? 'unknown'} associated=${answer.associated ? 'yes' : 'no'}\n${[NEXT_STEP, ...answer.still, ...answer.unfinished].join(' ')}`
    case 'refused':
      throw new ToolCallError(refusalOf(target, answer))
    case 'half-done':
      throw new ToolCallError({
        kind: 'reported',
        text: `${NAME}: the directory now belongs to the workspace, but the session was not switched (${answer.reason}). Send the same call again to finish; that it belongs there is not done twice.`,
      })
    case 'association-unknown':
      throw new ToolCallError({
        kind: 'reported',
        text: `${NAME}: the session was not switched. Whether the directory now belongs to a workspace is not known. Send the same call again to finish; if it already belongs there, that is found and not done twice.`,
      })
    case 'unavailable':
      throw new ToolCallError(silent(answer.diagnostic))
    case 'unknown':
      throw new ToolCallError({
        kind: 'unknown',
        what: 'the session was switched',
        look: 'the working directory named in your next step',
      })
  }
}

const NOT_SET_UP: CallFailure = closed(
  'switching the workspace is not set up for this session',
  'go on where you are, and tell the person',
)

const utf8 = (text: string) => new TextEncoder().encode(text)

function resultMaxBytesOf(construction: JsonValue): number | undefined {
  if (construction.kind !== 'object' || construction.entries.length !== 1) return undefined
  const [entry] = construction.entries
  if (entry?.key !== 'resultMaxBytes' || entry.value.kind !== 'number') return undefined
  const value = Number(entry.value.lexeme)
  return Number.isSafeInteger(value) && value >= 16 ? value : undefined
}

function operationOf(maximum: number) {
  return defineToolOperation<
    SwitchTarget,
    string,
    null,
    ToolMessageContentBlock,
    Extract<ToolOperationParameters, { kind: 'declared' }>
  >({
    parameters: { kind: 'declared', value: switchContract },
    returns,
    author: {
      kind: 'ordinary',
      parameters: switchParameterCodec(),
      waits: [],
      executor: {
        async execute(target, _environment, execution) {
          const bound = workspaceSwitchOf(execution)
          if (bound === undefined) throw new ToolCallError(NOT_SET_UP)
          return answerText(target, await bound.switch(target))
        },
      },
      codec: {
        adoption: switchAdoption,
        encode: (value: unknown) =>
          typeof value === 'string' ? succeed(utf8(value)) : fail({ reason: 'text-required' }),
        decode(bytes) {
          try {
            return succeed(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
          } catch {
            return fail({ reason: 'invalid-utf8' })
          }
        },
      },
      output: {
        adoption: switchAdoption,
        check: ({ value }: { value: unknown }) =>
          typeof value === 'string' && utf8(value).byteLength <= maximum
            ? succeed(value)
            : fail({ reason: 'bounded-text-required' }),
      },
      renderer: { render: (value: string) => succeed(value) },
      program: { kind: 'none' },
    },
  })
}

export function createSwitchWorkspaceAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const maximum = resultMaxBytesOf(construction)
  if (maximum === undefined)
    return fail({ field: 'construction', reason: `${NAME} takes only resultMaxBytes, at least 16` })
  const operation = operationOf(maximum)
  if ('failure' in operation)
    return fail({ field: 'operation', reason: JSON.stringify(operation.failure) })
  const author = defineFunctionTool<null, ToolMessageContentBlock>({
    implementation: {
      description: SWITCH_DESCRIPTION,
      backgroundAllowed: false,
      declarations: {
        adoption: switchAdoption,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
      },
    },
    operation: operation.ok,
  })
  return 'failure' in author
    ? fail({ field: 'operation', reason: JSON.stringify(author.failure) })
    : author
}

export const switchWorkspaceToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: OWNER,
    name: NAME,
    revision: '2',
    changes: 'One function over an attached switch port; bounded text.',
  }),
  createAuthor: createSwitchWorkspaceAuthor,
}
