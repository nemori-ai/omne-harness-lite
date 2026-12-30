import type { Choice } from '@omne-harness/shell-contract'
import { placesOf, type PlaceGroup, type Placing } from '@omne-harness/ui-kit'
import { encodeInstant, type Instant } from '@omne-harness/utc-instant'
import type { PlaceItemsSays, PlaceItemsSubject, PlaceWaiting } from '../points.ts'
import { isOpen, type Entry } from './inbox-machine.ts'
import { AGENT_POSTS_SOURCE } from './sessions.ts'
import type { StandingEntry } from './standing.ts'

export type WaitingChoice = Choice<PlaceItemsSubject, PlaceItemsSays>

/** One thing of the page, whichever of the three lists it came in. */
export type Thing =
  | Readonly<{ kind: 'waiting'; from: WaitingChoice; told: PlaceWaiting }>
  | Readonly<{ kind: 'standing'; item: StandingEntry }>
  | Readonly<{ kind: 'entry'; entry: Entry }>

const millis = (instant: Instant): number => Date.parse(encodeInstant(instant))
export const isUnseen = (entry: Entry): boolean => entry.marks.seenAt === null && isOpen(entry)
export const isPressing = (entry: Entry): boolean => entry.level === 'strong' && isUnseen(entry)

/** An agent's post from before sources said a place is of the session it was written in. */
const placeOf = (entry: Entry): string | null =>
  entry.place ?? (entry.source === AGENT_POSTS_SOURCE ? (entry.subject ?? null) : null)

function placing(thing: Thing): Placing {
  if (thing.kind === 'waiting') {
    const { place, count, at } = thing.told
    return { place, waits: count > 0, pressing: false, at }
  }
  if (thing.kind === 'standing') {
    const { place = null, since } = thing.item
    return { place, waits: false, pressing: false, at: millis(since) }
  }
  const { entry } = thing
  return {
    place: placeOf(entry),
    waits: false,
    pressing: isPressing(entry),
    at: millis(entry.acceptedAt),
  }
}

export type Block = PlaceGroup<Thing>

export const blocksOf = (things: readonly Thing[]): readonly Block[] => placesOf(things, placing)

export type Contents = Readonly<{
  waiting: readonly Extract<Thing, { kind: 'waiting' }>[]
  standing: readonly StandingEntry[]
  open: readonly Entry[]
  settled: readonly Entry[]
}>

export function contentsOf({ things }: Block): Contents {
  const entries = things.flatMap(thing => (thing.kind === 'entry' ? [thing.entry] : []))
  return {
    waiting: things.filter(thing => thing.kind === 'waiting'),
    standing: things.flatMap(thing => (thing.kind === 'standing' ? [thing.item] : [])),
    open: entries.filter(isOpen),
    settled: entries.filter(entry => !isOpen(entry)),
  }
}

export const waitingCount = ({ waiting }: Contents): number =>
  waiting.reduce((sum, { told }) => sum + told.count, 0)

/** What a closed block says is inside: the first thing that waits and how many more, else the first thing still open, else the newest notification. */
export function lineOf(contents: Contents): string | null {
  const { waiting, standing, open, settled } = contents
  const [first] = waiting
  if (first !== undefined) {
    const more = waitingCount(contents) - 1
    return more > 0 ? `${first.told.line}　另有 ${more} 件` : first.told.line
  }
  return (standing[0] ?? open[0] ?? settled[0])?.title ?? null
}
