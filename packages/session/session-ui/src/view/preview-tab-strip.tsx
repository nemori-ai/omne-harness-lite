import { Button, CloseIcon, FileIcon, IconButton, LinkIcon } from '@omne-harness/ui-kit'
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { closePreview, type PreviewTab, type PreviewTabs } from '../model/preview-tabs.ts'

export function PreviewTabStrip({
  id,
  state,
  title,
  choose,
  close,
  opener,
}: Readonly<{
  id: string
  state: PreviewTabs
  title: (tab: PreviewTab) => ReactNode
  choose: (key: string) => void
  close: (key: string) => void
  opener: RefObject<HTMLButtonElement | null>
}>) {
  const strip = useRef<HTMLDivElement>(null)
  const refocus = useRef(false)
  const tabOf = (key: string | null) =>
    key === null
      ? undefined
      : strip.current?.querySelectorAll<HTMLElement>('[role=tab]')[
          state.tabs.findIndex(tab => tab.key === key)
        ]
  useLayoutEffect(() => {
    const box = tabOf(state.active)?.parentElement?.getBoundingClientRect()
    const view = strip.current?.getBoundingClientRect()
    if (box === undefined || view === undefined || strip.current === null) return
    if (box.left < view.left) strip.current.scrollLeft -= view.left - box.left
    else if (box.right > view.right) strip.current.scrollLeft += box.right - view.right
  }, [state.active, state.tabs.length])
  useEffect(() => {
    if (!refocus.current) return
    refocus.current = false
    tabOf(state.active)?.focus()
  }, [state])
  const shut = (key: string, keyboard: boolean) => {
    refocus.current = keyboard
    if (keyboard && closePreview(state, key).active === null) opener.current?.focus()
    close(key)
  }
  return (
    <div ref={strip} className="omne-preview-tab-strip" role="tablist" aria-label="已打开的预览">
      {state.tabs.map((tab, index) => (
        <div className="omne-preview-tab" data-active={state.active === tab.key} key={tab.key}>
          <Button
            role="tab"
            id={`${id}-tab-${index}`}
            aria-controls={`${id}-pane-${index}`}
            aria-selected={state.active === tab.key}
            aria-keyshortcuts="Delete"
            tabIndex={state.active === tab.key ? 0 : -1}
            variant="ghost"
            onClick={() => choose(tab.key)}
            onKeyDown={event => {
              if (event.key === 'Delete' || event.key === 'Backspace') {
                event.preventDefault()
                shut(tab.key, true)
                return
              }
              const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
              const next =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? state.tabs.length - 1
                    : offset
                      ? (index + offset + state.tabs.length) % state.tabs.length
                      : index
              if (next === index) return
              event.preventDefault()
              const target = state.tabs[next]
              if (target) {
                choose(target.key)
                strip.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[next]?.focus()
              }
            }}
          >
            {tab.target.kind === 'web' ? (
              <LinkIcon aria-hidden="true" />
            ) : (
              <FileIcon aria-hidden="true" />
            )}
            <span id={`${id}-title-${index}`}>{title(tab)}</span>
          </Button>
          <IconButton
            id={`${id}-close-${index}`}
            label="关闭"
            aria-labelledby={`${id}-close-${index} ${id}-title-${index}`}
            tabIndex={-1}
            onClick={event => shut(tab.key, event.detail === 0)}
          >
            <CloseIcon aria-hidden="true" />
          </IconButton>
        </div>
      ))}
    </div>
  )
}
