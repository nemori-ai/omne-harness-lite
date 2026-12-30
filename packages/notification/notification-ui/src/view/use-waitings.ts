import type { ShellService } from '@omne-harness/shell-contract/cordis'
import { useCallback, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react'
import type { WaitingChoice } from '../model/blocks.ts'
import { PLACE_ITEMS_OF_PERSON, placeItems, type PlaceWaitings } from '../points.ts'

type Read = ReturnType<typeof placeItems.choices>

/** Where what other domains put into the blocks is had from. */
export type WaitingOffer = Readonly<{
  watch: (listener: () => void) => () => void
  /** The same answer until something in it changed. */
  choices: () => Read
  draw: (from: WaitingChoice, place: string | null) => ReactNode
}>

export const waitingOffer = (shell: ShellService): WaitingOffer => ({
  watch: listener => shell.watchChanges(listener),
  choices: () => placeItems.choices(shell, [PLACE_ITEMS_OF_PERSON]),
  draw: ({ key, id }, place) => placeItems.draw(shell, { key, id }, { place }, () => null),
})

const NONE: Read = { kind: 'read', choices: [], conflicts: [] }
export const NO_WAITING: WaitingOffer = {
  watch: () => () => undefined,
  choices: () => NONE,
  draw: () => null,
}

export type Told = Readonly<{ from: WaitingChoice; waitings: PlaceWaitings }>

const NOTHING: PlaceWaitings = { kind: 'read', places: [] }

/** What comes from the code of a plugin may throw, and may answer a new object each time for the same facts. */
function askedOf({ title, item }: WaitingChoice, tenant: string): PlaceWaitings {
  try {
    return item.waiting?.(tenant) ?? NOTHING
  } catch {
    return { kind: 'unreadable', why: `「${title}」里等你的事读不出来。`, again: () => undefined }
  }
}

const sameFacts = (left: readonly PlaceWaitings[], right: readonly PlaceWaitings[]): boolean =>
  JSON.stringify(left) === JSON.stringify(right)

/** What waits for the person in each place, as each domain that put something there says it now. */
export function useWaitings(offer: WaitingOffer, tenant: string): readonly Told[] {
  const read = useSyncExternalStore(offer.watch, offer.choices)
  const choices = useMemo(() => (read.kind === 'read' ? read.choices : []), [read])
  const kept = useRef<readonly PlaceWaitings[]>([])
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = choices.map(({ item }) => item.subscribe?.(tenant, listener))
      return () => {
        for (const stop of stops) stop?.()
      }
    },
    [choices, tenant],
  )
  const waitings = useSyncExternalStore(subscribe, () => {
    const now = choices.map(choice => askedOf(choice, tenant))
    if (!sameFacts(now, kept.current)) kept.current = now
    return kept.current
  })
  return useMemo(
    () => choices.map((from, at) => ({ from, waitings: waitings[at] ?? NOTHING })),
    [choices, waitings],
  )
}
