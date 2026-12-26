import type { SourceFacts } from '@omne-harness/file-view-contract'
import { AppTooltipProvider, DownloadIcon, IconButton } from '@omne-harness/ui-kit'
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { databaseDrafts } from '../../src/model/device-drafts.ts'
import { FileDesk } from '../../src/model/file-desk.ts'
import { heldUntilKept } from '../../src/model/held-window.ts'
import type { SeenNow } from '../../src/model/sights.ts'
import type { GoTo } from '../../src/view-point.ts'
import { FileView } from '../../src/view/file-view.tsx'
import { LivingFile, textOf } from '../fixtures/living-file.ts'

const asked = new URLSearchParams(location.search)
document.documentElement.dataset['theme'] = asked.get('theme') ?? 'light'

const desk = new FileDesk({
  person: { get: () => 'ann', subscribe: () => () => undefined },
  ...(asked.get('kept') === 'no' ? {} : { drafts: databaseDrafts(indexedDB, 'file-drafts') }),
})
heldUntilKept(window, desk.isEveryonesKept)
document.addEventListener('keydown', event => {
  if (event.key !== 's' || !(event.ctrlKey || event.metaKey)) return
  event.preventDefault()
  desk.inSight()?.save()
})

let show: (file: LivingFile) => void = () => undefined
let go: (goTo: GoTo) => void = () => undefined
let living: LivingFile

const pointed: (SeenNow['chosen'] | 'all')[] = []
const lab = {
  goTo: (from: number, to: number) => go({ from, to, turn: {} }),
  pointed: () => pointed,
  open: async (origin: string, text: string, facts: Partial<SourceFacts> = {}) => {
    living = await LivingFile.of(origin, text, facts)
    show(living)
  },
  openBytes: async (origin: string, bytes: readonly number[]) => {
    living = await LivingFile.of(origin, new Uint8Array(bytes))
    show(living)
  },
  write: (text: string, by?: string) => living.write(text, by),
  disk: () => textOf(living.disk),
  file: () => living,
  /** Files of one name have no draft of each other: each test begins with none. */
  forget: () => indexedDB.deleteDatabase('file-drafts'),
}
export type Lab = typeof lab
Object.assign(window, { lab })

function Page() {
  const [shown, setShown] = useState<LivingFile | null>(null)
  show = setShown
  const [goTo, setGoTo] = useState<GoTo>()
  go = setGoTo
  return Array.from({ length: Number(asked.get('places') ?? 1) }, (_, place) => (
    <div className="pane" key={place}>
      {shown === null ? null : (
        <FileView
          key={shown.identity}
          source={shown.source()}
          desk={desk}
          goTo={goTo}
          point={({ chosen }) => void pointed.push(chosen ?? 'all')}
          actions={
            <IconButton label="取回" size="icon-compact">
              <DownloadIcon aria-hidden="true" />
            </IconButton>
          }
        />
      )}
    </div>
  ))
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppTooltipProvider>
      <Page />
    </AppTooltipProvider>
  </StrictMode>,
)
