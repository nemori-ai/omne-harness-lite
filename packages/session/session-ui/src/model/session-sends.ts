import type { UserAttachment } from '@omne-harness/session-protocol'
import type { SenderSeen } from './composer-assistant.ts'
import type { Content } from './content.ts'
import { mentionRefusal, NOT_COMMITTED, sendRefusal, SENT_UNKNOWN, UNKNOWN } from './notices.ts'
import { isRecord, textOf, type Plain } from './plain.ts'
import type {
  Effect,
  Event,
  InputStatus,
  Open,
  PendingInput,
  SendAnswer,
  SendHow,
  State,
  Step,
  Words,
} from './session-machine.ts'

const same = (state: State): Step => ({ state, effects: [] })

export function pending(words: Words): PendingInput {
  return { ...words, attachments: words.attachments ?? [], status: 'sending', notice: null }
}

export const isEmpty = (text: string, attachments: readonly UserAttachment[] = []): boolean =>
  text.trim().length === 0 && attachments.length === 0

export function sending(
  session: string,
  input: PendingInput,
  seen?: SenderSeen,
  how?: SendHow,
): Effect {
  const { acceptId, inputId, text, attachments, mentions } = input
  return {
    kind: 'send-input',
    session,
    acceptId,
    inputId,
    text,
    attachments,
    ...(mentions === undefined ? {} : { mentions }),
    ...(seen === undefined ? {} : { seen }),
    ...(how === undefined ? {} : { how }),
  }
}

export function onSend(state: State, event: Extract<Event, { kind: 'send' }>): Step {
  if (state.kind !== 'open' || isEmpty(event.text, event.attachments)) return same(state)
  if (event.session !== undefined && event.session !== state.session) return same(state)
  const { acceptId, inputId, messageId, text, attachments = [], mentions } = event
  const input = pending({
    text,
    acceptId,
    inputId,
    messageId,
    attachments,
    ...(mentions !== undefined && { mentions }),
  })
  return {
    state: { ...state, inputs: [...without(state, acceptId).inputs, input] },
    effects: [sending(state.session, input, event.seen, event.how)],
  }
}

function updateInput(
  state: Open,
  acceptId: string,
  change: Pick<PendingInput, 'status' | 'notice'>,
): Open {
  return {
    ...state,
    inputs: state.inputs.map(input =>
      input.acceptId === acceptId ? { ...input, ...change } : input,
    ),
  }
}

const without = (state: Open, acceptId: string): Open => ({
  ...state,
  inputs: state.inputs.filter(input => input.acceptId !== acceptId),
})

function holding(
  state: State,
  session: string | null,
  acceptId: string,
  status: InputStatus,
): Open | null {
  if (state.kind !== 'open' || (session !== null && state.session !== session)) return null
  const input = state.inputs.find(held => held.acceptId === acceptId)
  return input?.status === status ? state : null
}

function askSend(state: Open, acceptId: string): Step {
  return {
    state: updateInput(state, acceptId, { status: 'confirming', notice: UNKNOWN('发送') }),
    effects: [{ kind: 'query-send-input', session: state.session, acceptId }],
  }
}

export function onSendAnswered(
  state: State,
  event: Extract<Event, { kind: 'send-answered' }>,
): Step {
  const open = holding(state, event.session, event.acceptId, 'sending')
  if (open === null) return same(state)
  const outcome = event.answer.outcome
  const asked = open.inputs.find(input => input.acceptId === event.acceptId)
  if (asked?.isAgain === true && outcome !== 'succeeded')
    return same(
      isRefusedForGood(event.answer)
        ? without(open, event.acceptId)
        : updateInput(open, event.acceptId, stillUnknown(event.answer)),
    )
  switch (outcome) {
    case 'succeeded':
      return (event.answer.body as Readonly<{ operation?: unknown }> | undefined)?.operation !==
        undefined
        ? same(without(open, event.acceptId))
        : same(updateInput(open, event.acceptId, { status: 'accepted', notice: null }))
    case 'unknown':
    case 'uncertain':
      return askSend(open, event.acceptId)
    default:
      return mentionRefusal(event.answer) === undefined
        ? same(
            updateInput(open, event.acceptId, {
              status: 'refused',
              notice: sendRefusal(event.answer),
            }),
          )
        : same(without(open, event.acceptId))
  }
}

export function onSendConfirmed(
  state: State,
  event: Extract<Event, { kind: 'send-confirmed' }>,
): Step {
  const open = holding(state, event.session, event.acceptId, 'confirming')
  if (open === null) return same(state)
  const { outcome } = event.answer
  const isSettled = outcome === 'succeeded' || outcome === 'not-committed'
  const asked = open.inputs.find(input => input.acceptId === event.acceptId)
  if (isSettled && asked?.isFromBefore) return same(without(open, event.acceptId))
  switch (outcome) {
    case 'succeeded':
      return same(updateInput(open, event.acceptId, { status: 'accepted', notice: null }))
    case 'not-committed':
      return same(
        updateInput(open, event.acceptId, {
          status: 'not-committed',
          notice: NOT_COMMITTED,
        }),
      )
    default:
      return same(updateInput(open, event.acceptId, { status: 'unknown', notice: SENT_UNKNOWN }))
  }
}

/** Those of this session not seen to be taken: each not known to be settled is asked after. */
export function onUnderWay(state: State, event: Extract<Event, { kind: 'under-way' }>): Step {
  if (state.kind !== 'open' || state.session !== event.session) return same(state)
  const known = new Set(state.inputs.map(input => input.acceptId))
  const inputs = uncommittedInputs(
    state.content,
    event.inputs.filter(input => !known.has(input.acceptId)),
  )
  if (inputs.length === 0) return same(state)
  return {
    state: { ...state, inputs: [...inputs, ...state.inputs] },
    effects: inputs
      .filter(input => input.status === 'confirming')
      .map(({ acceptId }) => ({ kind: 'query-send-input', session: state.session, acceptId })),
  }
}

const NOT_SENT_STATUS: ReadonlySet<InputStatus> = new Set(['refused', 'not-committed'])

export function onResend(state: State, event: Extract<Event, { kind: 'resend' }>): Step {
  if (state.kind !== 'open') return same(state)
  const failed = state.inputs.find(input => input.acceptId === event.from)
  if (failed === undefined || !NOT_SENT_STATUS.has(failed.status)) return same(state)
  const { acceptId, inputId, messageId } = event
  const input = pending({
    text: failed.text,
    attachments: failed.attachments,
    ...(failed.mentions !== undefined && { mentions: failed.mentions }),
    acceptId,
    inputId,
    messageId,
  })
  return {
    state: {
      ...state,
      inputs: state.inputs.map(held => (held.acceptId === event.from ? input : held)),
    },
    effects: [sending(state.session, input)],
  }
}

/** The answer to a request that may have been taken before tells that it was not only when it is about what it says. */
const FOR_GOOD: ReadonlySet<string> = new Set(['invalid', 'archived', 'frozen', 'not-found'])

export function isRefusedForGood(answer: Readonly<{ outcome: string; body?: unknown }>): boolean {
  if (answer.outcome !== 'limited') return FOR_GOOD.has(answer.outcome)
  const limit = answer.body as Plain | undefined
  return isRecord(limit) && limit['resource'] === 'input-bytes'
}

function stillUnknown(answer: SendAnswer): Pick<PendingInput, 'status' | 'notice'> {
  const why = sendRefusal(answer)
  const text = why === null ? SENT_UNKNOWN.text : `${SENT_UNKNOWN.text}再发一次时：${why.text}`
  return { status: 'unknown', notice: { ...SENT_UNKNOWN, text } }
}

/** The same request once more: it is known by its id, and is taken once however often it comes. */
export function onSendAgain(state: State, event: Extract<Event, { kind: 'send-again' }>): Step {
  const open = holding(state, null, event.acceptId, 'unknown')
  const input = open?.inputs.find(({ acceptId }) => acceptId === event.acceptId)
  if (open === null || input === undefined) return same(state)
  const again: PendingInput = { ...input, status: 'sending', notice: null, isAgain: true }
  return {
    state: { ...open, inputs: open.inputs.map(held => (held === input ? again : held)) },
    effects: [sending(open.session, again, event.seen, event.how)],
  }
}

export function onTakeBack(state: State, acceptId: string): Step {
  const open = holding(state, null, acceptId, 'unknown')
  return same(open === null ? state : without(open, acceptId))
}

/** The ids of the messages of a person the history read so far holds. */
export function committedMessages(content: Content): ReadonlySet<string> {
  const committed = new Set<string>()
  for (const entry of content.entries) {
    if (entry.kind !== 'message.user' || !isRecord(entry.payload)) continue
    const message = entry.payload['message']
    const id = isRecord(message) ? textOf(message['id']) : undefined
    if (id !== undefined) committed.add(id)
  }
  return committed
}

export function uncommittedInputs(
  content: Content,
  inputs: readonly PendingInput[],
): readonly PendingInput[] {
  const committed = committedMessages(content)
  return inputs.filter(input => !committed.has(input.messageId))
}
