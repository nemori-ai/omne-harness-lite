import { CloseIcon, IconButton } from '@omne-harness/ui-kit'
import { useSyncExternalStore, type ReactNode } from 'react'
import type { ComposerDraftStore } from '../model/composer-drafts.ts'

/** What the message being written carries: the files picked for it, and what words taken back carried before. */
export function Attached({
  drafts,
  session,
  picked,
}: {
  readonly drafts: ComposerDraftStore
  readonly session: string
  readonly picked: ReactNode
}) {
  const { length } = useSyncExternalStore(drafts.subscribe, () => drafts.givenBack(session))
  return (
    <div className="omne-composer-attachments">
      {picked}
      {length === 0 ? null : (
        <span className="omne-given-back">
          带回来的附件 {length} 份
          <IconButton
            label="去掉带回来的附件"
            size="icon-compact"
            onClick={() => drafts.giveBack(session, [])}
          >
            <CloseIcon aria-hidden="true" />
          </IconButton>
        </span>
      )}
    </div>
  )
}
