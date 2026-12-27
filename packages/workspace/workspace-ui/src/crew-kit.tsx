import type { ItemPutter, Reader } from '@omne-harness/shell-contract'
import type { ReactNode } from 'react'
import type { CopiesKit } from './copies-kit.ts'
import { DISPATCHING_TOOL, lineNameOf } from './model/crew-calls.ts'
import type { AttachedReader, DoingReader, SideOpener, ToolCallTold } from './ports.ts'
import type { ChangesKit } from './view/changes-view.tsx'
import { CrewBlock, type CrewKit } from './view/crew-block.tsx'

type Given = Readonly<{
  changes: ChangesKit
  attached: Reader<AttachedReader>
  doing: Reader<DoingReader>
  copies: Pick<CopiesKit, 'opening'>
  sideOpener: Reader<SideOpener>
  side: string
}>

export const crewKit = (given: Given): CrewKit => ({
  copies: given.changes.copies,
  isServed: given.changes.isServed,
  attached: given.attached,
  doing: given.doing,
  openSession: (scope, session) =>
    void given.copies.opening.get()?.open({ scope, in: { session }, side: null }),
  showChanges(session) {
    given.changes.views.choose(session, 'changes')
    given.sideOpener.get()?.open(session, given.side)
  },
})

type Drawing = Readonly<{
  scope: string | undefined
  subject: ToolCallTold
  generic: () => ReactNode
}>

/** Works sent out in copies of their own are drawn as one; any other call of the tool stays as it is. */
export function gatherCrew(shell: ItemPutter, point: Readonly<{ name: string }>, kit: CrewKit) {
  shell.putItem(
    { point: point.name, key: DISPATCHING_TOOL },
    {
      gathers: (call: ToolCallTold) => kit.isServed() && lineNameOf(call.arguments) !== null,
      render: ({ scope, subject, generic }: Drawing) =>
        subject.gathered === null || scope === undefined ? (
          generic()
        ) : (
          <CrewBlock kit={kit} scope={scope} session={subject.session} calls={subject.gathered} />
        ),
    },
  )
}
