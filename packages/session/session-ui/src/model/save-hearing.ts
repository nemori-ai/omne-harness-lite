import { readTenantText } from '@omne-harness/public-contract'
import { heardIn } from './others-changed.ts'
import { underWay } from './session-machine.ts'
import type { SessionWorkspaces } from './session-workspaces.ts'

export type SavedFile = Readonly<{ workspace: string; instance: string; path: string }>

/** Follows what a person saves beside a session until its agent has taken it in. */
export type SaveHearing = Readonly<{
  /** Asked for as a save begins: what the agent took in before tells nothing of it. */
  begin(
    tenant: string,
    session: string,
    file: SavedFile,
  ): Readonly<{
    /** Says when the agent will know, in words for a person, and null once it does, or when it is not told of this file. Gives back how to stop. */
    saved(say: (words: string | null) => void): () => void
  }>
}>

const NEXT_STEP = 'agent 下一步会知道'
const NEXT_ROUND = 'agent 下一轮会知道'
const NOTHING = (): void => {}

export function saveHearingOf(workspaces: SessionWorkspaces): SaveHearing {
  const openOf = (tenant: string, session: string) => {
    const state = workspaces.peek(tenant)?.getState().session
    return state?.kind === 'open' && state.session === session ? state : null
  }
  const heardOf = (tenant: string, session: string, file: SavedFile): ReadonlySet<string> => {
    const entries = openOf(tenant, session)?.content.entries ?? []
    const isIt = (each: SavedFile): boolean =>
      each.path === file.path &&
      each.instance === file.instance &&
      each.workspace === file.workspace
    return new Set(
      heardIn(entries)
        .filter(({ files }) => files.some(each => each.who === 'person' && isIt(each)))
        .map(({ id }) => id),
    )
  }

  return {
    begin(tenant, session, file) {
      const before = heardOf(tenant, session, file)
      return {
        saved(say) {
          const owner = readTenantText(tenant)
          if (owner === undefined) return NOTHING
          const lease = workspaces.acquire(tenant, owner)
          let words: string | null = null
          let isTouched = false
          let isOver = false
          const tell = (next: string | null): void => {
            if (next === words) return
            words = next
            say(next)
          }
          const end = (): void => {
            if (isOver) return
            isOver = true
            tell(null)
            stop()
            lease.release()
          }
          const look = (): void => {
            if (isOver || !isTouched) return
            const open = openOf(tenant, session)
            if (open === null) return
            const isHeard = [...heardOf(tenant, session, file)].some(id => !before.has(id))
            if (isHeard) return end()
            tell(underWay(open.run) ? NEXT_STEP : NEXT_ROUND)
          }
          const stop = lease.driver.subscribe(look)
          void lease.driver.touchedFile(session, file).then(touched => {
            if (!touched) return end()
            isTouched = true
            look()
          })
          return () => {
            if (isOver) return
            isOver = true
            stop()
            lease.release()
          }
        },
      }
    },
  }
}
