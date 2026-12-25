import { FoldIcon, IconButton } from '@omne-harness/ui-kit'
import { useContext } from 'react'
import { ComposerKeysContext } from './composer.tsx'
import type { SideFrame } from './side-frame.tsx'

/** The far end of the header: the same as pressing the figure, and it stays when the choices fold away. */
export function SideToggle({ frame }: { readonly frame: SideFrame }) {
  const keys = useContext(ComposerKeysContext)
  if (!frame.present) return null
  return (
    <IconButton
      ref={frame.toggleButton}
      label={frame.shown ? '收起侧边区' : '展开侧边区'}
      shortcut={() => keys?.keyOf('session.side-panel') ?? undefined}
      tooltipSide="bottom"
      aria-expanded={frame.shown}
      aria-controls={frame.sideId}
      onClick={event => frame.toggle(event.detail === 0, event.currentTarget)}
      onKeyDown={event => {
        if (event.key !== 'Escape' || frame.wide || !frame.shown) return
        event.stopPropagation()
        frame.close(true)
      }}
    >
      <FoldIcon aria-hidden="true" data-icon-reversed="" />
    </IconButton>
  )
}
