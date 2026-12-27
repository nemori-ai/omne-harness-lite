/** What is found where the current generation should be. `outdated`: whole, but written by other
 * text rules or in another layout, so what it leaves out is not known. */
export type Found =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'sound'; generation: number }>
  | Readonly<{ kind: 'outdated' }>
  | Readonly<{ kind: 'unreadable'; diagnostic: string }>

export type Standing =
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'ready'; generation: number }>
  | Readonly<{ kind: 'rebuilding'; generation: number | null; building: number }>
  | Readonly<{ kind: 'broken'; diagnostic: string }>

/** The state of an index, from the generation read and the one being built. An outdated one is as
 * if it were not there: a search then reads the logs, and says how far it got. */
export function standingOf(current: Found, building: number | null): Standing {
  if (current.kind === 'unreadable') return { kind: 'broken', diagnostic: current.diagnostic }
  const generation = current.kind === 'sound' ? current.generation : null
  if (building !== null) return { kind: 'rebuilding', generation, building }
  return generation === null ? { kind: 'absent' } : { kind: 'ready', generation }
}

/** What a build was begun under: which start of the machine, and the rules its rows follow. */
export type BegunUnder = Readonly<{ boot: number; rules: string }>

/** Whether a build found on the disk may be gone on with. It is written without waiting for the
 * disk, so what a restart of the machine may have torn is not trusted; and rows of other rules do
 * not go into one file. */
export const goesOn = (begun: BegunUnder, now: BegunUnder): boolean =>
  Math.abs(begun.boot - now.boot) <= 1 && begun.rules === now.rules
