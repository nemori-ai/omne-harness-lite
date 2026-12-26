import type { UserAttachment } from '@omne-harness/session-protocol'
import type { SenderSeen } from './composer-assistant.ts'
import type { Content } from './content.ts'
import { isRecord, textOf } from './plain.ts'
import { fateFound, fateOf, type SentFate } from './sent-fate.ts'
import type {
  Effect,
  Event,
  InputStatus,
  Open,
  PendingInput,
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
  change: Pick<PendingInput, 'status' | 'notice' | 'isUnsure'>,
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

/** One that was sent by a page that is gone may stand further back than the history read here goes. */
function settled(state: Open, acceptId: string, fate: SentFate, isSeen = false): Step {
  switch (fate.kind) {
    case 'taken':
      return same(
        fate.isCommand || isSeen
          ? without(state, acceptId)
          : updateInput(state, acceptId, { status: 'accepted', notice: null }),
      )
    case 'back':
      return same(without(state, acceptId))
    case 'unsent':
      return same(updateInput(state, acceptId, { status: 'refused', notice: fate.notice }))
    case 'unsure':
      return {
        state: updateInput(state, acceptId, {
          status: fate.isToAsk ? 'confirming' : 'unknown',
          notice: fate.notice,
          isUnsure: true,
        }),
        effects: fate.isToAsk
          ? [{ kind: 'query-send-input', session: state.session, acceptId }]
          : [],
      }
  }
}

export function onSendAnswered(
  state: State,
  { session, acceptId, answer }: Extract<Event, { kind: 'send-answered' }>,
): Step {
  const open = holding(state, session, acceptId, 'sending')
  const input = inputIn(open, acceptId)
  return open === null
    ? same(state)
    : settled(open, acceptId, fateOf(answer, input?.isUnsure === true))
}

export function onSendConfirmed(
  state: State,
  { session, acceptId, answer }: Extract<Event, { kind: 'send-confirmed' }>,
): Step {
  const open = holding(state, session, acceptId, 'confirming')
  const isSeen = inputIn(open, acceptId)?.isFromBefore === true
  return open === null ? same(state) : settled(open, acceptId, fateFound(answer), isSeen)
}

const inputIn = (state: Open | null, acceptId: string): PendingInput | undefined =>
  state?.inputs.find(input => input.acceptId === acceptId)

/** Those of this session not seen to be taken: each not known to be settled is asked after. */
export function onUnderWay(state: State, event: Extract<Event, { kind: 'under-way' }>): Step {
  if (state.kind !== 'open' || state.session !== event.session) return same(state)
  const known = new Set(state.inputs.map(input => input.acceptId))
  const inputs = uncommittedInputs(
    state.content,
    event.inputs
      .filter(input => !known.has(input.acceptId))
      .map(input =>
        input.status === 'confirming' ? { ...input, isUnsure: true, isFromBefore: true } : input,
      ),
  )
  if (inputs.length === 0) return same(state)
  return {
    state: { ...state, inputs: [...inputs, ...state.inputs] },
    effects: inputs
      .filter(input => input.status === 'confirming')
      .map(({ acceptId }) => ({ kind: 'query-send-input', session: state.session, acceptId })),
  }
}

export const isUnsent = (state: State, acceptId: string): state is Open =>
  holding(state, null, acceptId, 'refused') !== null

export function onResend(state: State, event: Extract<Event, { kind: 'resend' }>): Step {
  if (!isUnsent(state, event.from)) return same(state)
  const failed = inputIn(state, event.from)
  if (failed === undefined) return same(state)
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

/** The same request once more: it is known by its id, and is taken once however often it comes. */
export function onSendAgain(state: State, event: Extract<Event, { kind: 'send-again' }>): Step {
  const open = holding(state, null, event.acceptId, 'unknown')
  const input = inputIn(open, event.acceptId)
  if (open === null || input === undefined) return same(state)
  const again: PendingInput = { ...input, status: 'sending', notice: null }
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
