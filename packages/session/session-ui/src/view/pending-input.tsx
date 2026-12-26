import { EditIcon, IconButton, RetryIcon } from '@omne-harness/ui-kit'
import type { ReactNode } from 'react'
import { sentKey, type Item } from '../model/conversation.ts'
import type { Plain } from '../model/plain.ts'
import { saidMentions } from '../model/said-mentions.ts'
import type { SessionDriver } from '../model/session-driver.ts'
import type { PendingInput } from '../model/session-machine.ts'
import { ItemView } from './parts.tsx'

const SENT_NOT_TAKEN: ReadonlySet<PendingInput['status']> = new Set([
  'sending',
  'accepted',
  'confirming',
])

export const waitsInLine = (input: PendingInput): boolean => SENT_NOT_TAKEN.has(input.status)

function sentWith(mentions: NonNullable<PendingInput['mentions']>) {
  const saw = mentions.flatMap(({ by, shown }) => (by === 'interface' ? [shown] : []))
  return { saw, mentions: saidMentions(mentions as unknown as Plain) }
}

/** Words the log does not hold yet, drawn as the log will draw them, in the row the log's will keep. */
export function pendingInputView(input: PendingInput, driver: SessionDriver): ReactNode {
  const key = sentKey(input.messageId)
  const item: Item = {
    kind: 'message',
    key,
    role: 'user',
    parts: [{ kind: 'text', key: `${key}:0`, text: input.text }],
    live: false,
    message: input.messageId,
    ...(input.mentions === undefined ? {} : sentWith(input.mentions)),
  }
  const note = (
    <>
      {input.attachments.length === 0 ? null : (
        <p className="omne-placeholder">附件 {input.attachments.length} 份</p>
      )}
      <InputNote
        input={input}
        onAgain={() => void driver.sendAgain(input.acceptId)}
        onTakeBack={() => driver.takeBack(input.acceptId)}
        onResend={() => void driver.resend(input.acceptId)}
      />
    </>
  )
  return <ItemView item={item} sending={{ status: input.status, note }} />
}

function InputNote({
  input,
  onAgain,
  onTakeBack,
  onResend,
}: {
  readonly input: PendingInput
  readonly onAgain: () => void
  readonly onTakeBack: () => void
  readonly onResend: () => void
}) {
  if (input.notice === null || SENT_NOT_TAKEN.has(input.status)) return null
  const failed = input.status === 'refused' || input.status === 'not-committed'
  return (
    <p className="omne-message-note" data-tone={failed ? 'danger' : undefined} role="status">
      {input.notice.text}
      {input.status === 'unknown' ? (
        <>
          <IconButton label="再发一次：发过的不会发两遍" size="icon-compact" onClick={onAgain}>
            <RetryIcon aria-hidden="true" />
          </IconButton>
          <IconButton label="拿回来改" size="icon-compact" onClick={onTakeBack}>
            <EditIcon aria-hidden="true" />
          </IconButton>
        </>
      ) : null}
      {failed ? (
        <IconButton label="重新发送" size="icon-compact" onClick={onResend}>
          <RetryIcon aria-hidden="true" />
        </IconButton>
      ) : null}
    </p>
  )
}
