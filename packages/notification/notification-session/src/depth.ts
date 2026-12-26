import { GOES_ON_SOURCE } from '@omne-harness/session-contract'
import { UNIT_ORIGIN_OWNER, unitOfRecord } from './inputs.ts'

export type HistoryEntry = Readonly<{ kind: string; payload: unknown }>
/** The history of a session page by page, each page newest first, until there is no more. Undefined: it cannot be read on. */
export type HistoryPages = AsyncIterable<readonly HistoryEntry[] | undefined>

/** What is read of each kind of entry. */
type Entries = Readonly<{
  'run.started': Readonly<{ initial: readonly string[] }>
  'intake.routed':
    | Readonly<{
        input: string
        origin: Readonly<{ owner: string; record: string }>
        source: Readonly<{ name: string }>
      }>
    | Readonly<{ task: unknown }>
  'session.opened': Readonly<{ goesOn: Readonly<{ input: string }> | null }>
}>
type Kind = keyof Entries

/** `within`: the entries before this point are of a turn that counts. `awaited`: the inputs such a turn began with, not reached yet. */
type Reading = Readonly<{ depth: number; within: boolean; awaited: ReadonlySet<string> }>
type Step<K extends Kind> = (reading: Reading, entry: Entries[K]) => Reading

const without = (awaited: ReadonlySet<string>, input: string): ReadonlySet<string> =>
  new Set([...awaited].filter(each => each !== input))

const began: Step<'run.started'> = (reading, { initial }) =>
  reading.within
    ? { ...reading, within: false, awaited: new Set([...reading.awaited, ...initial]) }
    : reading

// The input that goes on with the work stays awaited: the session that opened with it tells which turn it goes on with.
const came: Step<'intake.routed'> = (reading, entry) => {
  if (!('input' in entry) || entry.source.name === GOES_ON_SOURCE.name) return reading
  const { input, origin } = entry
  const { within, awaited } = reading
  if (!within && !awaited.has(input)) return reading
  const unit = origin.owner === UNIT_ORIGIN_OWNER ? unitOfRecord(origin.record) : null
  return {
    within,
    awaited: without(awaited, input),
    depth: Math.max(reading.depth, unit?.depth ?? 0),
  }
}

const opened: Step<'session.opened'> = (reading, { goesOn }) =>
  goesOn !== null && reading.awaited.has(goesOn.input)
    ? { ...reading, within: true, awaited: without(reading.awaited, goesOn.input) }
    : reading

const STEPS: { readonly [K in Kind]: Step<K> } = {
  'run.started': began,
  'intake.routed': came,
  'session.opened': opened,
}
export const DEPTH_KINDS: readonly string[] = Object.keys(STEPS)

/** How deep the turn in progress stands: the deepest unit among the inputs it began with and the ones that came since, 0 without any.
 * A turn that goes on with the work of one that handed off counts that one too. Undefined: it cannot be read now. */
export async function turnDepth(pages: HistoryPages): Promise<number | undefined> {
  let reading: Reading = { depth: 0, within: true, awaited: new Set() }
  for await (const page of pages) {
    if (page === undefined) return undefined
    for (const { kind, payload } of page)
      reading = (STEPS[kind as Kind] as Step<Kind>)(reading, payload as never)
    if (!reading.within && reading.awaited.size === 0) break
  }
  return reading.depth
}
