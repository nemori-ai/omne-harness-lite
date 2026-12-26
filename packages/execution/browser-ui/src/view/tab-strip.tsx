import type { BrowserTabView } from '@omne-harness/browser-protocol'
import {
  AddIcon,
  Button,
  CloseIcon,
  IconButton,
  operates,
  SlideStrip,
  StateWord,
  type StateLabel,
} from '@omne-harness/ui-kit'
import { siteOf } from '../model/answers.ts'
import { factOf } from '../model/tab-sight.ts'
import { browserTab } from '../parts.ts'

export const nameOf = ({ title, url }: Pick<BrowserTabView, 'title' | 'url'>): string =>
  title || siteOf(url) || '新标签'

/** The one word a tab carries; none for one the agent has and does nothing in. */
export function stateOf({ hold, busy }: BrowserTabView): StateLabel | null {
  if (hold.locked) return 'locked'
  if (hold.holder === 'agent') return busy ? 'withAgent' : null
  return hold.why === 'card' && !hold.operating ? 'reply' : 'withYou'
}

export function TabStrip({
  tabs,
  session,
  shown,
  onPick,
  onOpen,
  onClose,
}: Readonly<{
  tabs: readonly BrowserTabView[]
  session: string
  shown: string | null
  onPick: (tab: string) => void
  onOpen: () => void
  onClose: (tab: string) => void
}>) {
  return (
    <div className="browser-strip">
      <SlideStrip
        role="tablist"
        label="这个会话打开的网页"
        className="browser-strip-tabs"
        at={tabs.findIndex(({ tab }) => tab === shown)}
      >
        {tabs.map(view => {
          const { tab, hold } = view
          const active = tab === shown
          const state = stateOf(view)
          return (
            <div key={tab} className="browser-tab" data-active={active} {...browserTab.props}>
              <Button
                role="tab"
                variant="ghost"
                size="compact"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                title={view.url}
                onClick={() => onPick(tab)}
                onKeyDown={event => {
                  const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
                  if (step === undefined) return
                  event.preventDefault()
                  const next = tabs.at((tabs.indexOf(view) + step) % tabs.length)
                  if (next !== undefined) onPick(next.tab)
                }}
              >
                <span className="browser-tab-name">{nameOf(view)}</span>
                {view.session === session ? null : (
                  <span className="browser-tab-of">派出的 agent</span>
                )}
                {state === null ? null : <StateWord state={state} />}
              </Button>
              {active && operates(factOf(hold)) ? (
                <IconButton label="关掉这一页" size="icon-compact" onClick={() => onClose(tab)}>
                  <CloseIcon aria-hidden="true" />
                </IconButton>
              ) : null}
            </div>
          )
        })}
      </SlideStrip>
      <IconButton label="打开新标签" size="icon-compact" onClick={onOpen}>
        <AddIcon aria-hidden="true" />
      </IconButton>
    </div>
  )
}
