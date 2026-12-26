import { CloseIcon, IconButton } from '@omne-harness/ui-kit'
import { createContext, useContext, useSyncExternalStore } from 'react'
import type { LookingAt, LookingDesk } from '../model/looking-at.ts'
import type { LookingChoice, LookingChoiceState } from '../model/looking-choice.ts'

export const LookingContext = createContext<LookingDesk | null>(null)
/** Null where nobody keeps what a person set: then it is on. */
export const LookingChoiceContext = createContext<LookingChoice | null>(null)

const NOTHING = { subscribe: () => () => undefined, read: () => null }
const WANTED = { wanted: true }
const ALWAYS = { subscribe: NOTHING.subscribe, read: () => WANTED }
type Wanting = Readonly<{
  subscribe: (listener: () => void) => () => void
  read: () => Pick<LookingChoiceState, 'wanted'>
}>

export function useLookingAt(): Readonly<{ desk: LookingDesk | null; now: LookingAt | null }> {
  const desk = useContext(LookingContext)
  const { subscribe, read } = desk ?? NOTHING
  const choice: Wanting = useContext(LookingChoiceContext) ?? ALWAYS
  const { wanted } = useSyncExternalStore(choice.subscribe, choice.read)
  const now = useSyncExternalStore(subscribe, read)
  return { desk, now: wanted === true ? now : null }
}

/** What goes along with the message being written because it is on show, and the way to leave it out this once. */
export function LookingChip({
  now,
  isFull,
  leaveOut,
}: Readonly<{ now: LookingAt; isFull: boolean; leaveOut: () => void }>) {
  if (isFull)
    return (
      <span className="omne-looking" role="status">
        指满了，这一句不带正看着的「{now.shown}」
      </span>
    )
  return (
    <span className="omne-looking" title={`发出时告诉 Agent 你正看着「${now.shown}」，不带内容`}>
      <span className="omne-looking-name">在看 {now.shown}</span>
      <IconButton label={`这次不带「${now.shown}」`} size="icon-compact" onClick={leaveOut}>
        <CloseIcon aria-hidden="true" />
      </IconButton>
    </span>
  )
}

export function SawLine({ saw }: Readonly<{ saw: readonly string[] | undefined }>) {
  if (saw === undefined || saw.length === 0) return null
  return <p className="omne-message-note">在看 {saw.join('、')}</p>
}
