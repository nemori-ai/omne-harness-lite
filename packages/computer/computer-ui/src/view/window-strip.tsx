import type { ComputerWindowView } from '@omne-harness/computer-protocol'
import { Button, SlideStrip, StateWord, type StateLabel } from '@omne-harness/ui-kit'
import { agentOf, nameOf } from '../model/windows.ts'
import { computerWindow } from '../parts.ts'

/** The one word a window carries; none for one the agent has and does nothing in. */
export function stateOf({ hold, busy, app }: ComputerWindowView): StateLabel | null {
  if (hold.locked || app.locked) return 'locked'
  if (hold.holder === 'agent') return busy ? 'withAgent' : null
  return hold.asked && !hold.operating ? 'reply' : 'withYou'
}

export function WindowStrip({
  windows,
  session,
  shown,
  onPick,
}: Readonly<{
  windows: readonly ComputerWindowView[]
  session: string
  shown: string
  onPick: (window: string) => void
}>) {
  return (
    <SlideStrip
      role="tablist"
      label="agent 正在用的窗口"
      className="computer-strip"
      at={windows.findIndex(({ window }) => window === shown)}
    >
      {windows.map((view, at) => {
        const { window } = view
        const active = window === shown
        const state = stateOf(view)
        const agent = agentOf(view, session)
        return (
          <div
            key={window}
            className="computer-window"
            data-active={active}
            {...computerWindow.props}
          >
            <Button
              role="tab"
              variant="ghost"
              size="compact"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              title={agent === null ? view.app.name : `${view.app.name}，${agent}`}
              onClick={() => onPick(window)}
              onKeyDown={event => {
                const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
                if (step === undefined) return
                event.preventDefault()
                const next = windows.at((at + step) % windows.length)
                if (next !== undefined) onPick(next.window)
              }}
            >
              <span className="computer-window-name">{nameOf(view)}</span>
              {agent === null ? null : <span className="computer-window-of">{agent}</span>}
              {state === null ? null : <StateWord state={state} />}
            </Button>
          </div>
        )
      })}
    </SlideStrip>
  )
}
