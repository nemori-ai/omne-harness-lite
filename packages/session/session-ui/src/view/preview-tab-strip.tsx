import {
  Button,
  CloseIcon,
  FileIcon,
  FolderIcon,
  IconButton,
  LinkIcon,
  SlideStrip,
} from '@omne-harness/ui-kit'
import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
import { closePreview, type PreviewTab, type PreviewTabs } from '../model/preview-tabs.ts'

const ICONS = { file: FileIcon, missing: FileIcon, surface: FolderIcon, web: LinkIcon } as const

function TabIcon({ kind }: Readonly<{ kind: PreviewTab['target']['kind'] }>) {
  const Icon = ICONS[kind]
  return <Icon aria-hidden="true" />
}

export function PreviewTabStrip({
  id,
  state,
  title,
  choose,
  close,
  opener,
  drafts,
}: Readonly<{
  id: string
  state: PreviewTabs
  title: (tab: PreviewTab) => ReactNode
  choose: (key: string) => void
  close: (key: string) => void
  opener: RefObject<HTMLButtonElement | null>
  /** The tabs with changes that are not saved. */
  drafts: ReadonlySet<string>
}>) {
  const strip = useRef<HTMLElement>(null)
  const refocus = useRef(false)
  const tabOf = (key: string | null) =>
    key === null
      ? undefined
      : strip.current?.querySelectorAll<HTMLElement>('[role=tab]')[
          state.tabs.findIndex(tab => tab.key === key)
        ]
  useEffect(() => {
    if (!refocus.current) return
    refocus.current = false
    tabOf(state.active)?.focus({ preventScroll: true })
  }, [state])
  const shut = (key: string, keyboard: boolean) => {
    refocus.current = keyboard
    if (keyboard && closePreview(state, key).active === null) opener.current?.focus()
    close(key)
  }
  return (
    <SlideStrip
      ref={strip}
      className="omne-preview-tab-strip"
      role="tablist"
      label="已打开的预览"
      at={state.tabs.findIndex(tab => tab.key === state.active)}
    >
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
                strip.current
                  ?.querySelectorAll<HTMLButtonElement>('[role=tab]')
                  [next]?.focus({ preventScroll: true })
              }
            }}
          >
            <TabIcon kind={tab.target.kind} />
            <span id={`${id}-title-${index}`}>{title(tab)}</span>
            {drafts.has(tab.key) ? (
              <span className="omne-preview-draft" role="img" aria-label="有没存的改动" />
            ) : null}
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
    </SlideStrip>
  )
}
