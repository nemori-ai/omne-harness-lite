import { CloseIcon, IconButton } from '@omne-harness/ui-kit'
import { createContext, useContext, useSyncExternalStore } from 'react'
import type { LookingAt, LookingDesk } from '../model/looking-at.ts'

export const LookingContext = createContext<LookingDesk | null>(null)

const NOTHING = { subscribe: () => () => undefined, read: () => null }

export function useLookingAt(): Readonly<{ desk: LookingDesk | null; now: LookingAt | null }> {
  const desk = useContext(LookingContext)
  const { subscribe, read } = desk ?? NOTHING
  return { desk, now: useSyncExternalStore(subscribe, read) }
}

/** What goes along with the message being written because it is on show, and the way to leave it out this once. */
export function LookingChip({ now, leaveOut }: Readonly<{ now: LookingAt; leaveOut: () => void }>) {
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
