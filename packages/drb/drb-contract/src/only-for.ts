export type OnlyForFacts = Readonly<{
  sleeping: boolean
  unused: boolean
  /** The consumer it is for is still to be asked to select it. */
  owed: boolean
  /** A consumer that is not archived selects or reaches it, or a schedule means to work in it. */
  works: boolean
  /** An archived one still selects it. */
  kept: boolean
}>
/** `hide`: it sleeps, and is not listed until a consumer selects it again. */
export type OnlyForStep = 'stay' | 'sleep' | 'wake' | 'hide'

/** What becomes of a DRB that is only for one consumer: awake while one works with it, else asleep; the system never releases it, for who uses it is told elsewhere and may have changed since. */
export function decideOnlyFor({ sleeping, unused, owed, works, kept }: OnlyForFacts): OnlyForStep {
  if (works) return sleeping || unused ? 'wake' : 'stay'
  if (owed) return 'stay'
  if (!kept) return sleeping && unused ? 'stay' : 'hide'
  return sleeping ? 'stay' : 'sleep'
}
