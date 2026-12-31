import type { AttachedEntry, Reader } from '@omne-harness/shell-contract'
import type { ShellService } from '@omne-harness/shell-contract/cordis'
import { Fragment, type ReactNode } from 'react'
import type { BackgroundCallsStore } from './model/background-calls.ts'
import { sessionAgentSide, sessionCallDetail, sessionSide } from './points.ts'
import { SideWithBackground, type LoopTab, type PlaceTab } from './view/background-pane.tsx'
import { SidePanel } from './view/side-panel.tsx'
import type { SideStanding } from './view/side-standing.ts'

type Beside = Readonly<{
  background: BackgroundCallsStore
  loop: LoopTab
  place: PlaceTab
  standing: Reader<SideStanding>
}>

export const fragments = (entries: readonly Readonly<{ id: string; node: ReactNode }>[]) =>
  entries.map(entry => <Fragment key={entry.id}>{entry.node}</Fragment>)

export function sideDrawer(
  shell: ShellService,
  { background, loop, place, standing }: Beside,
  scope: string | undefined,
) {
  return (session: string, preview?: AttachedEntry, definition?: string): ReactNode =>
    sessionSide.slot(shell, { session }, entries => {
      const shown = preview === undefined ? entries : [...entries, preview]
      if (scope === undefined) return <SidePanel entries={shown} />
      const draw = (matched: readonly AttachedEntry[]) => (
        <SideWithBackground
          key={JSON.stringify([scope, session])}
          entries={shown}
          matched={matched.map(entry => ({
            ...entry,
            label: entry.label ?? entry.id,
            id: JSON.stringify([sessionAgentSide.name, definition, entry.id]),
          }))}
          store={background}
          loop={loop}
          place={place}
          standing={standing}
          tenant={scope}
          session={session}
          detail={call => sessionCallDetail.slot(shell, { session, call }, fragments)}
        />
      )
      return !definition
        ? shell.arranged('', '', () => draw([]))
        : sessionAgentSide.slot(shell, definition, { session }, draw)
    })
}
