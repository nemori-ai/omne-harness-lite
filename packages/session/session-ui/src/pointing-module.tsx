import { serviceKey, type Reader, type ServiceKey } from '@omne-harness/shell-contract'
import type { ShellService } from '@omne-harness/shell-contract/cordis'
import type { ReactNode } from 'react'
import type { LookingChoice } from './model/looking-choice.ts'
import type { PointingDesk, SessionPointing } from './model/pointing-desk.ts'
import { pointingPorts, type ChangedFiles, type PointingPorts } from './model/pointing-ports.ts'
import { sessionMentionOpen } from './points.ts'
import { LookingChoiceContext } from './view/looking-chip.tsx'
import { PointingContext } from './view/mention-picker.tsx'
import type { PlacePicking } from './view/place-picker.tsx'

export const sessionPointingKey = serviceKey<SessionPointing>('session.pointing')

type Provide = <T extends object>(key: ServiceKey<T>, service: T) => void

export function providedPointing(
  shell: ShellService,
  provide: Provide,
  picking: PlacePicking,
  files: Reader<ChangedFiles>,
  { pointing }: Readonly<{ pointing: PointingDesk }>,
): PointingPorts {
  provide(sessionPointingKey, pointing)
  return pointingPorts(
    picking,
    files,
    pointing,
    title => shell.toast({ id: 'session.point', tone: 'attention', title }),
    async mention => {
      const at = pointing.at()
      const opener = sessionMentionOpen.at(shell, mention.source)
      return at === null || opener === undefined
        ? 'cannot'
        : opener.open({ ...at, mention }).catch(() => 'cannot' as const)
    },
  )
}

export const withPointing =
  (choice: LookingChoice | null, ports: PointingPorts, around: (page: ReactNode) => ReactNode) =>
  (page: ReactNode): ReactNode =>
    around(
      <LookingChoiceContext.Provider value={choice}>
        <PointingContext.Provider value={ports}>{page}</PointingContext.Provider>
      </LookingChoiceContext.Provider>,
    )
