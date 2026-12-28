import { createHash } from 'node:crypto'
import type {
  ContentRef,
  Dispatch,
  DispatchFailure,
  SessionRef,
} from '@omne-harness/dispatch-contract'
import type { InputId, RelationToReference } from '@omne-harness/session-contract'
import type { Ordinary } from './ports.ts'
import { DISPATCH_SOURCES, type DispatchSource } from './sources.ts'

type Work = Pick<
  Dispatch,
  'id' | 'mode' | 'dispatcher' | 'instruction' | 'expectation' | 'shape' | 'isolation'
>

const hope = (expectation: string | null): string =>
  expectation === null ? '' : `\n\nThe shape the dispatcher hopes the report has:\n${expectation}`

const held = (shape: Dispatch['shape']): string =>
  shape === null
    ? ''
    : `\n\nThe report has to be JSON text that fits this schema, and one that does not is refused:\n${JSON.stringify(shape)}`

function ownCopies(isolation: Dispatch['isolation']): readonly string[] {
  if (isolation?.copies.kind !== 'laid') return []
  const { without, notes, copies } = isolation
  const roots = copies.roots.map(({ source, root }) => `- ${source} is ${root}`)
  const absent = without.map(({ name, reason }) => `- ${name}: ${reason}`)
  return [
    [
      'You change files in copies. A path of the source in the work means the same place in its copy:',
      ...roots,
    ].join('\n'),
    ...(absent.length === 0
      ? []
      : [
          [
            'The dispatching session has these too, but this one goes without them:',
            ...absent,
          ].join('\n'),
        ]),
    ...(notes.length === 0 ? [] : [notes.join('\n')]),
  ]
}

const FORKED =
  'This session is forked from the dispatching session: the conversation above is what its agent saw up to the moment it dispatched this work. From here on you are another agent. The tool calls in that conversation are finished and not yours to go on with, and what that session does after the dispatch you do not see.'

/** The starting input of a dispatched session: the work, and how its one report goes back. A workflow's graph takes its input as handed in. */
export function instructionText(work: Work): string {
  if (work.mode === 'workflow') return work.instruction
  if (work.mode === 'handoff')
    return [
      'Another agent handed this work over to this session. The work is yours from here: there is no report to hand back, and a person attends this session.',
      `Session it came from: ${work.dispatcher}`,
      `Handover note:\n${work.instruction}`,
    ].join('\n\n')
  return [
    'Another agent dispatched one piece of work to you. Nobody attends this session: do the work with what you have, and do not ask a person.',
    'When the work is done, hand back one report with the command `report` of the tool `Agents`. There is one report for this work. If you stop without it, with no turn going, no input waiting and no call of yours in the background, your last reply is taken as the report.',
    `Dispatching session: ${work.dispatcher}\nDispatch: ${work.id}`,
    ...(work.mode === 'spawn' ? [FORKED] : []),
    `Work:\n${work.instruction}${hope(work.expectation)}${held(work.shape)}`,
    ...ownCopies(work.isolation),
  ].join('\n\n')
}

type From = Readonly<{ session: SessionRef; agent: string | null }>

/** What a message or a report says as data: who sent it, what that session is to the receiver, its text. */
export type Said = Readonly<{
  from: SessionRef
  agent: string
  relation: RelationToReference | 'unknown'
  text: string
  dispatch?: string
}>

/** The report of a dispatch, put into the dispatching session after its call stopped waiting. */
export function reportText(from: From, text: string): string {
  return [
    'The report of work you dispatched arrived after your call stopped waiting for it. This is the one report of that dispatch.',
    `From session: ${from.session}\nAgent definition: ${from.agent ?? 'unknown'}`,
    `Report:\n${text}`,
  ].join('\n\n')
}

const NEVER_STARTED: ReadonlySet<string> = new Set(['session-not-created', 'copies-not-laid'])

export function unreportedText(
  from: From,
  dispatch: string,
  { cause, detail }: DispatchFailure,
): string {
  return [
    'Work you dispatched ended without a report, after your call stopped waiting for it. No report of that dispatch will come.',
    `From session: ${from.session}\nAgent definition: ${from.agent ?? 'unknown'}\nDispatch: ${dispatch}`,
    `Why: ${cause}: ${detail}`,
    NEVER_STARTED.has(cause)
      ? 'It never started: nothing of the work was done.'
      : 'What it did until then stands. Read in its session what was done before you dispatch the work again.',
  ].join('\n\n')
}

export function messageText(
  from: From,
  relation: RelationToReference | null,
  text: string,
): string {
  return [
    'A message from the agent of another session. It is not a report and ends no dispatch. Answer it with the command `message` of the tool `Agents`, if an answer is needed. Then end your turn with one short line of what you did with it: a turn cannot end with no reply.',
    `From session: ${from.session}\nAgent definition: ${from.agent ?? 'unknown'}\nWhat that session is to yours: ${relation ?? 'unknown'}`,
    `Message:\n${text}`,
  ].join('\n\n')
}

const VISIBLE = { toHuman: true, toModel: true } as const

/** The kind of block a medium goes in, by its media type: an image and a voice have their own, the rest is a file. */
function kindOf({ mediaType }: ContentRef): 'image' | 'voice' | 'file' {
  if (mediaType.startsWith('image/')) return 'image'
  return mediaType.startsWith('audio/') ? 'voice' : 'file'
}

function mediumBlock(message: string, index: number, ref: ContentRef) {
  const id = createHash('sha256')
    .update(`${message}/medium/${String(index)}`)
    .digest('hex')
  const { storage, key, mediaType, bytes, digest } = ref
  const named = { storage, key, mediaType, bytes, digest }
  return {
    kind: kindOf(ref),
    id: `blk_${id.slice(0, 32)}`,
    visibility: VISIBLE,
    ref: named,
    transcript: null,
  }
}

/** One ordinary input a system part sends: a system reminder whose identities come from the input identity.
 * The media it names follow its text, in their order; Session holds them before the input is written. */
export function reminderInput(
  source: DispatchSource,
  input: InputId,
  text: string,
  extra: Readonly<{
    media?: readonly ContentRef[] | undefined
    said?: Said
    sender?: Ordinary['sender']
  }> = {},
): Ordinary {
  const id = createHash('sha256').update(`dispatch-session/1:message/${input}`).digest('hex')
  const message = {
    id: `msg_${id.slice(0, 40)}`,
    role: 'system_reminder',
    blocks: [
      { kind: 'text', id: `blk_${id.slice(0, 32)}`, visibility: VISIBLE, text },
      ...(extra.media ?? []).map((ref, index) => mediumBlock(id, index, ref)),
    ],
  } as unknown as Ordinary['message']
  return {
    kind: 'ordinary',
    input,
    message,
    origin: {
      owner: '@omne-harness/dispatch-session',
      record: input,
      revision: '1',
      digest: `sha256:${id}`,
    },
    source: DISPATCH_SOURCES[source],
    ...(extra.said === undefined ? {} : { said: extra.said }),
    ...(extra.sender === undefined ? {} : { sender: extra.sender }),
  }
}
