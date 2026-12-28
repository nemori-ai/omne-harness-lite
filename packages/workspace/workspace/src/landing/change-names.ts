import type { LandingId } from '@omne-harness/workspace-contract'

const [LANDED, TAKEN] = ['landed:', 'taken:']

/** Told again after a stop, it is the same change. One of a landing is by its line of work, and so is what a copy takes of it. */
export const changeOfRound = (landing: LandingId, round: number, isUndoing: boolean): string =>
  `${isUndoing ? '' : LANDED}${landing}:${round}`
export const changeOfTaking = (into: string, by: string, isLanded: boolean): string =>
  `${isLanded ? LANDED : ''}${TAKEN}${into}:${by}`

export const isByLine = (change: string): boolean => change.startsWith(LANDED)
export const isOfLanding = (change: string, landing: LandingId): boolean =>
  change.startsWith(`${landing}:`)
