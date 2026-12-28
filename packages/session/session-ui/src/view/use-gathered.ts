import { useEffect, useMemo } from 'react'
import type { Item } from '../model/conversation.ts'
import { gatherCalls, referencesIn } from '../model/gathered-calls.ts'
import type { GatheredSlot, Gathering } from './block-slot.ts'

const gathered = (session: string, items: readonly Item[], gathering: Gathering | undefined) =>
  gathering === undefined ? items : gatherCalls(items, part => gathering.takes(session, part))

/** The items with the calls that belong together as one, for as long as whoever draws them says so. It is told which
 * calls stand together on the page, and that none do once the page is gone. */
export function useGatheredItems(
  session: string,
  { drawn, writing }: Readonly<{ drawn: readonly Item[]; writing: readonly Item[] }>,
  gathering: Gathering | undefined,
): Readonly<{ committed: readonly Item[]; live: readonly Item[] }> {
  const committed = useMemo(() => gathered(session, drawn, gathering), [session, drawn, gathering])
  const live = useMemo(() => gathered(session, writing, gathering), [session, writing, gathering])
  useEffect(() => {
    gathering?.shows(session, referencesIn(committed))
    return () => gathering?.shows(session, [])
  }, [gathering, session, committed])
  return { committed, live }
}

export const useGatheredSlot = (
  session: string,
  gathering: Gathering | undefined,
): GatheredSlot | null =>
  useMemo(
    () => (gathering === undefined ? null : (parts, each) => gathering.draw(session, parts, each)),
    [gathering, session],
  )
