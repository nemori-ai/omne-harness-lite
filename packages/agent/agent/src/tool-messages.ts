import { createHash } from 'node:crypto'
import type {
  Action,
  AgentExecutionId,
  DenialCategory,
  LoopVerdict,
} from '@omne-harness/agent-contract'
import type { BlockId, ContentBlock } from '@omne-harness/content-block'
import type {
  BackgroundSource,
  ToolCallLabel,
  ToolRenderedResult,
  ToolTerminal,
} from '@omne-harness/tool-contract'
import type { ToolResultOutcome } from '@omne-harness/message'
import type { Message } from './identities.ts'

type Placeholder = Readonly<{ source: BackgroundSource; label: ToolCallLabel }>

function duration(milliseconds: number): string {
  const seconds = milliseconds / 1000
  return seconds === 1 ? '1 second' : `${seconds} seconds`
}

const LAUNCHED: Readonly<Record<'request' | 'command', string>> = {
  request: 'as you asked with run_in_background',
  command: 'as this command always does',
}

function movedBecause(
  source: Exclude<BackgroundSource, { kind: 'launched' }>,
  label: ToolCallLabel,
): string {
  switch (source.kind) {
    case 'threshold':
      return `it had waited ${duration(source.afterMs)} in the foreground, the limit set for ${label.tool}`
    case 'foreground-limit':
      return `it reached ${duration(source.afterMs)} in the foreground, the most ${label.tool} allows a call`
    case 'control':
      return source.by === 'person'
        ? 'the user moved it there'
        : 'a new message came in before it ended'
  }
}

/** Why the call is in the background, what its tool says of the way it goes, and how its outcome comes. */
function placeholderText({ source, label }: Placeholder): string {
  const why =
    source.kind === 'launched'
      ? `This call started in the background, ${LAUNCHED[source.by]}. It is still running, and this message is not its result.`
      : `This call moved to the background: ${movedBecause(source, label)}. It is the same call, still running; nothing was sent again, and this message is not its result.`
  const next =
    'Its outcome will arrive as a system reminder that names this background call, and wakes you if your turn has ended. Go on with other work, or end your turn when there is none: you need not check on it. Do not make the same call again.'
  return [why, ...(label.note === undefined ? [] : [label.note]), next].join('\n')
}

type MessageBlock = Exclude<ContentBlock, Readonly<{ kind: 'thinking' }>>
const VISIBLE = { toHuman: true, toModel: true } as const

function toolMessageId(execution: AgentExecutionId, action: Action): Message['id'] {
  const body = createHash('sha256')
    .update(JSON.stringify([execution, action.id]))
    .digest('hex')
  return `msg_${body.slice(0, 40)}_tool` as Message['id']
}

function noticeOf(action: Action): readonly MessageBlock[] {
  const { judgment } = action
  const settled = judgment.kind === 'allowed' || judgment.kind === 'denied'
  if (!settled || judgment.notice === undefined) return []
  return [
    {
      kind: 'text',
      id: `${action.id}/notice` as BlockId,
      visibility: VISIBLE,
      text: judgment.notice,
    },
  ]
}

function toolMessage(
  execution: AgentExecutionId,
  action: Action,
  body: readonly MessageBlock[],
  facts: Readonly<{ outcome?: ToolResultOutcome; group?: string; readOnly?: true }> = {},
  ending: readonly MessageBlock[] = [],
): Message {
  const marker = {
    kind: 'tool_result' as const,
    id: `${action.id}/result` as BlockId,
    visibility: VISIBLE,
    callId: action.original.callId,
    ...facts,
  }
  return {
    id: toolMessageId(execution, action),
    role: 'tool',
    blocks: [marker, ...body, ...noticeOf(action), ...ending],
  }
}

const FAILED = [
  'failed',
  'The tool reported that this call failed; the text above says why.',
] as const
const ENDINGS: Readonly<
  Record<Exclude<ToolTerminal['kind'], 'completed'>, readonly [string, string]>
> = {
  failed: FAILED,
  unavailable: FAILED,
  'no-response': FAILED,
  interrupted: [
    'stopped',
    'The call was stopped before it finished; the text above is what it left.',
  ],
}

function endingOf(action: Action, terminal: ToolTerminal): readonly MessageBlock[] {
  if (terminal.kind === 'completed') return []
  const [name, text] = ENDINGS[terminal.kind]
  return [{ kind: 'text', id: `${action.id}/${name}` as BlockId, visibility: VISIBLE, text }]
}

/** What the message of a result keeps of the result besides its text. */
export function factsOf(
  value: Pick<ToolRenderedResult<ContentBlock>, 'data' | 'ephemeralGroup'>,
  verdict: LoopVerdict | null = null,
): Readonly<{ group?: string; refused?: true; readOnly?: true }> {
  const failure = value.data.kind === 'none' ? value.data.failure : undefined
  return {
    ...(value.ephemeralGroup === undefined ? {} : { group: value.ephemeralGroup }),
    // Past a limit the call was done, and only its value is too large for a program.
    ...(failure === undefined || failure.kind === 'limit' ? {} : { refused: true as const }),
    // A release marks the calls that only read, and those alone, as free to run beside others.
    ...(verdict?.kind === 'allowed' && verdict.concurrent ? { readOnly: true as const } : {}),
  }
}

export function toolResultCandidate(
  execution: AgentExecutionId,
  action: Action,
  delivery: Readonly<{
    content: readonly ContentBlock[]
    terminal: ToolTerminal
    group?: string
    /** The tool completed the call by answering that it could not do it. */
    refused?: boolean
    readOnly?: true
  }>,
): Message {
  const body = delivery.content.filter((block): block is MessageBlock => block.kind !== 'thinking')
  const { terminal, group, refused, readOnly } = delivery
  const outcome: ToolResultOutcome | undefined =
    terminal.kind === 'interrupted'
      ? 'stopped'
      : terminal.kind !== 'completed' || refused === true
        ? 'failed'
        : undefined
  const facts = {
    ...(outcome === undefined ? {} : { outcome }),
    ...(group === undefined ? {} : { group }),
    ...(readOnly === undefined ? {} : { readOnly }),
  } as const
  return toolMessage(execution, action, body, facts, endingOf(action, terminal))
}

export function placeholderCandidate(
  execution: AgentExecutionId,
  action: Action,
  placeholder: Placeholder,
): Message {
  return toolMessage(
    execution,
    action,
    [
      {
        kind: 'text',
        id: `${action.id}/placeholder` as BlockId,
        visibility: VISIBLE,
        text: placeholderText(placeholder),
      },
    ],
    { outcome: 'background' },
  )
}

export function uncheckedCandidate(execution: AgentExecutionId, action: Action): Message {
  return toolMessage(
    execution,
    action,
    [
      {
        kind: 'text',
        id: `${action.id}/denied` as BlockId,
        visibility: VISIBLE,
        text: 'The tool call did not run: its permission could not be decided in this deployment. No rule and no person refused it. Making the same call again will not change this.',
      },
    ],
    { outcome: 'denied' },
  )
}

const DENIALS: Readonly<Record<DenialCategory, string>> = {
  rule: 'The tool call was denied by a rule or a prohibition and did not run.',
  'not-released': 'The tool call did not run: the person did not allow it this time.',
  prohibited:
    'The tool call did not run: the person prohibited this capability, so later calls to it are denied too.',
  'card-closed':
    'The tool call did not run: its approval card was closed before the person answered.',
  guidance:
    'The tool call did not run. The person answered the approval card with guidance instead of a decision. Their words follow.',
}

/** The fixed message of a denial category; the person's own words follow only guidance. */
export function deniedCandidate(
  execution: AgentExecutionId,
  action: Action,
  denial: Readonly<{ category: DenialCategory; words: string | null }>,
): Message {
  const words =
    denial.words !== null
      ? [
          {
            kind: 'text' as const,
            id: `${action.id}/guidance` as BlockId,
            visibility: VISIBLE,
            text: denial.words,
          },
        ]
      : []
  return toolMessage(
    execution,
    action,
    [
      {
        kind: 'text',
        id: `${action.id}/denied` as BlockId,
        visibility: VISIBLE,
        text: DENIALS[denial.category],
      },
      ...words,
    ],
    { outcome: 'denied' },
  )
}

export function answeredCandidate(
  execution: AgentExecutionId,
  action: Action,
  text: string,
): Message {
  return toolMessage(
    execution,
    action,
    [{ kind: 'text', id: `${action.id}/answer` as BlockId, visibility: VISIBLE, text }],
    { outcome: 'failed' },
  )
}
