/** Where the call that asked for an outcome stands: it still runs, it answered, it was stopped, or it broke off, its records gone too. */
export type AskerEnd = 'runs' | 'answered' | 'stopped' | 'broke-off'

/** The place a target is registered in: nobody came yet, a target took it, or it is sealed for good. */
export type Place = 'open' | 'taken' | 'sealed'

/** What the asker does before it is past bringing the outcome back: seals a place no target took, brings back what is saved, or marks that it left. */
export function leavingOf(at: Readonly<{ place: Place; saved: boolean; marked: boolean }>) {
  if (at.place === 'open') return 'seal' as const
  if (at.place === 'sealed') return 'sealed' as const
  if (at.saved) return 'bring-it-back' as const
  return at.marked ? ('left' as const) : ('mark' as const)
}

/** What whoever saves the outcome does: an asker that left or broke off brings nothing back, so the outcome is told before it is saved. */
export function savingOf(at: Readonly<{ marked: boolean; asker: AskerEnd; teller: boolean }>) {
  const past = at.marked || at.asker === 'stopped' || at.asker === 'broke-off'
  if (!past) return 'save' as const
  if (at.teller) return 'tell-first' as const
  return at.marked ? ('later' as const) : ('save' as const)
}

/** What was stopped wakes nobody, unless someone answered the call since. */
export const isWaking = (
  at: Readonly<{ asker: AskerEnd; answered: boolean; targetStopped: boolean }>,
): boolean => !at.targetStopped && (at.asker !== 'stopped' || at.answered)

/** One outcome of one call, however often and by whomever it is told. */
export const outcomeRequest = (call: string, result: string): string =>
  `tool-outcome/${call}/${result}`
