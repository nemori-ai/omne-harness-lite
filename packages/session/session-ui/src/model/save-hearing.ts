import { readTenantText } from '@omne-harness/public-contract'
import type { ArchivedStanding } from './archive.ts'
import type { HistoryEntry } from './content.ts'
import { inputOf, toldBy } from './others-changed.ts'
import { compareDecimal } from './plain.ts'
import { underWay, type Open } from './session-machine.ts'
import type { SessionResource, SessionResources } from './session-resources.ts'
import type { SessionWorkspaces } from './session-workspaces.ts'

export type SavedFile = Readonly<{ workspace: string; instance: string; path: string }>

/** Follows what a person saves beside a session until its agent has taken it in. */
export type SaveHearing = Readonly<{
  /** Asked for as a save begins. `isLate`: only after it was made, so what the agent took in by now may tell of it. */
  begin(
    tenant: string,
    session: string,
    file: SavedFile,
    isLate: boolean,
  ): Readonly<{
    /** Says when the agent will know of that version, and null while it is not told of it or once it knows. */
    saved(version: string, say: (words: string | null) => void): () => void
  }>
}>

const NEXT_STEP = 'agent 下一步会知道'
const NEXT_ROUND = 'agent 下一轮会知道'
const NOTHING = (): void => {}

type Saved = Readonly<{ file: SavedFile; version: string; since: string | null }>

/** The file may have another name by now, so its version tells the save. An older server names none: then any change of
 * the file after the save has to do. */
function isTaken(entries: readonly HistoryEntry[], { file, version, since }: Saved): boolean {
  const delivered = new Set<string>()
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (entry === undefined) continue
    if (since !== null && compareDecimal(entry.revision, since) <= 0) return false
    if (entry.kind === 'message.delivered') delivered.add(inputOf(entry) ?? '')
    const told = toldBy(entry)
    if (told === null || !delivered.has(told.input)) continue
    const isIt = told.changes.some(({ files }) =>
      files.some(
        each =>
          each.workspace === file.workspace &&
          each.instance === file.instance &&
          (each.version === null
            ? each.who === 'person' && each.path === file.path
            : (each.who === 'person' || each.who === 'unknown') && each.version === version),
      ),
    )
    if (isIt) return true
  }
  return false
}

function isToldOf(resource: SessionResource, file: SavedFile): boolean {
  if (resource.kind !== 'attached' || (resource.through?.unusable ?? null) !== null) return false
  return resource.places.some(
    ({ workspace, instance, subdirectory, standing }) =>
      standing.kind === 'usable' &&
      workspace === file.workspace &&
      instance === file.instance &&
      (subdirectory === null || file.path.startsWith(`${subdirectory}/`)),
  )
}

export function saveHearingOf(
  workspaces: SessionWorkspaces,
  { resources, archived }: Readonly<{ resources: SessionResources; archived: ArchivedStanding }>,
): SaveHearing {
  const openOf = (tenant: string, session: string): Open | null => {
    const state = workspaces.peek(tenant)?.getState().session
    return state?.kind === 'open' && state.session === session ? state : null
  }

  return {
    begin(tenant, session, file, isLate) {
      const since = isLate
        ? null
        : (openOf(tenant, session)?.content.entries.at(-1)?.revision ?? null)
      let touched: Promise<boolean> | null = null
      return {
        saved(version, say) {
          const owner = readTenantText(tenant)
          if (owner === undefined) return NOTHING
          const { driver, release } = workspaces.acquire(tenant, owner)
          let words: string | null | undefined
          let read: readonly HistoryEntry[] | null = null
          let stops: readonly (() => void)[] | null = []
          const stop = (): void => {
            for (const each of stops ?? []) each()
            if (stops !== null) release()
            stops = null
          }
          const tell = (next: string | null): void => {
            if (next === words) return
            words = next
            say(next)
          }
          const look = (): void => {
            const open = openOf(tenant, session)
            if (stops === null || open === null) return
            const { entries } = open.content
            if (entries !== read && isTaken(entries, { file, version, since })) {
              stop()
              return tell(null)
            }
            read = entries
            const isTold =
              !archived.read(tenant, session) && isToldOf(resources.read(tenant, session), file)
            tell(!isTold ? null : underWay(open.run) ? NEXT_STEP : NEXT_ROUND)
          }
          touched ??= driver.touchedFile(session, file)
          void touched.then(isTouched => {
            if (stops === null) return
            if (!isTouched) {
              stop()
              return tell(null)
            }
            stops = [
              driver.subscribe(look),
              resources.subscribe(tenant, session, look),
              archived.subscribe(tenant, look),
            ]
            look()
          })
          return stop
        },
      }
    },
  }
}
