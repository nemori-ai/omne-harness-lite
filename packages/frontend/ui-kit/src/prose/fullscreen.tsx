import { Dialog } from 'radix-ui'
import { type ReactNode } from 'react'

import { CloseIcon } from '../icons/index.ts'
import { focusSurface } from '../lib/focus.ts'
import { usePresenceInert } from '../motion/motion.ts'
import { IconButton } from '../patterns/icon-button.tsx'
import { useWords } from './words.ts'

export function ProseFullscreen({
  open,
  onOpenChange,
  title,
  actions,
  children,
}: {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly title: string
  readonly actions?: ReactNode
  readonly children: ReactNode
}) {
  const words = useWords()
  const presence = usePresenceInert<HTMLDivElement>(undefined)
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="omne-prose-overlay" data-motion="overlay" />
        <Dialog.Content
          ref={presence}
          className="omne-prose-fullscreen"
          data-motion="dialog"
          data-focus-surface=""
          data-keyboard-modal=""
          aria-describedby={undefined}
          onOpenAutoFocus={event => {
            event.preventDefault()
            focusSurface(event.target as HTMLElement)
          }}
        >
          <div className="omne-prose-fullscreen-header">
            <Dialog.Title className="omne-prose-fullscreen-title">{title}</Dialog.Title>
            <div className="omne-prose-fullscreen-actions">
              {actions}
              <Dialog.Close asChild>
                <IconButton label={words.exitFullscreen}>
                  <CloseIcon aria-hidden="true" />
                </IconButton>
              </Dialog.Close>
            </div>
          </div>
          <div className="omne-prose omne-prose-fullscreen-body">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
