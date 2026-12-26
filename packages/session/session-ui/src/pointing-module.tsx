import { serviceKey, type Reader, type ServiceKey } from '@omne-harness/shell-contract'
import type { ShellService } from '@omne-harness/shell-contract/cordis'
import type { ReactNode } from 'react'
import type { LookingChoice } from './model/looking-choice.ts'
import type { PointingDesk, SessionPointing } from './model/pointing-desk.ts'
import { pointingPorts, type ChangedFiles } from './model/pointing-ports.ts'
import type { EntryFocus } from './model/entry-focus.ts'
import { readPassage } from './model/said-passages.ts'
import {
  sessionMentionOpen,
  type FileCopy,
  type MentionOpened,
  type MentionOpener,
} from './points.ts'
import { LookingChoiceContext } from './view/looking-chip.tsx'
import { PointingContext } from './view/mention-picker.tsx'
import type { PlacePicking } from './view/place-picker.tsx'

export const sessionPointingKey = serviceKey<SessionPointing>('session.pointing')

type Provide = <T extends object>(key: ServiceKey<T>, service: T) => void

/** Shows where it was said, and the code it is a part of. */
const passageOpener = (focus: EntryFocus): MentionOpener => ({
  open: ({ session, mention }) => {
    const said = readPassage(mention.identity)
    if (said === null) return Promise.resolve('cannot')
    return new Promise(resolve => {
      const told = (isFound: boolean) => resolve(isFound ? 'opened' : 'gone')
      focus.set({ session, ...said, line: mention.lines?.from ?? null, told })
    })
  },
})

const OPENED: ReadonlySet<unknown> = new Set<MentionOpened>(['opened', 'gone', 'cannot'])

/** An opener is a guest's: it may throw, never promise, or answer what is no answer. */
const answered = async <T,>(ask: () => T): Promise<Awaited<T> | undefined> => {
  try {
    return await ask()
  } catch {
    return undefined
  }
}

const isCopy = (file: FileCopy | null | undefined): file is FileCopy =>
  typeof file?.name === 'string' &&
  typeof file.bytes === 'number' &&
  typeof file.read === 'function'

type Pointings = Readonly<{
  pointing: PointingDesk
  around: (page: ReactNode) => ReactNode
  looking: LookingChoice | null
  focus: EntryFocus
  passages: string | undefined
}>

export function providedPointing(
  shell: ShellService,
  provide: Provide,
  picking: PlacePicking,
  files: Reader<ChangedFiles>,
  { pointing, around, looking, focus, passages }: Pointings,
): (page: ReactNode) => ReactNode {
  if (passages !== undefined) sessionMentionOpen.put(shell, passages, passageOpener(focus))
  provide(sessionPointingKey, pointing)
  const ports = pointingPorts(
    picking,
    files,
    pointing,
    title => shell.toast({ id: 'session.point', tone: 'attention', title }),
    {
      async open(mention) {
        const at = pointing.at()
        const opener = sessionMentionOpen.at(shell, mention.source)
        if (at === null || opener === undefined) return 'nobody'
        const answer = await answered(() => opener.open({ ...at, mention }))
        return answer !== undefined && OPENED.has(answer) ? answer : 'nobody'
      },
      async copy(mention) {
        const at = pointing.at()
        if (at === null) return null
        const opener = sessionMentionOpen.at(shell, mention.source)
        const file = await answered(() => opener?.copy?.({ ...at, mention }))
        return isCopy(file) ? file : null
      },
    },
    passages,
  )
  return page =>
    around(
      <LookingChoiceContext.Provider value={looking}>
        <PointingContext.Provider value={ports}>{page}</PointingContext.Provider>
      </LookingChoiceContext.Provider>,
    )
}
