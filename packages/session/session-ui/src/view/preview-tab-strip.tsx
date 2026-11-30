import { Button, CloseIcon, FileIcon, IconButton, LinkIcon } from '@omne-harness/ui-kit'
import { useRef } from 'react'
import { previewTitle, type PreviewTabs } from '../model/preview-tabs.ts'

export function PreviewTabStrip({
  id,
  state,
  choose,
  close,
}: Readonly<{
  id: string
  state: PreviewTabs
  choose: (key: string) => void
  close: (key: string) => void
}>) {
  const strip = useRef<HTMLDivElement>(null)
  return (
    <div ref={strip} className="omne-preview-tab-strip" role="tablist" aria-label="已打开的预览">
      {state.tabs.map((tab, index) => (
        <div className="omne-preview-tab" data-active={state.active === tab.key} key={tab.key}>
          <Button
            role="tab"
            id={`${id}-tab-${index}`}
            aria-controls={`${id}-pane-${index}`}
            aria-selected={state.active === tab.key}
            tabIndex={state.active === tab.key ? 0 : -1}
            variant="ghost"
            onClick={() => choose(tab.key)}
            onKeyDown={event => {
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
            <span>{previewTitle(tab)}</span>
          </Button>
          <IconButton label={`关闭 ${previewTitle(tab)}`} onClick={() => close(tab.key)}>
            <CloseIcon aria-hidden="true" />
          </IconButton>
        </div>
      ))}
    </div>
  )
}
