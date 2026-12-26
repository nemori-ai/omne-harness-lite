import { z } from 'zod'

/** What goals are kept under: a session, or the goal it implies. */
export const GoalKeySchema = z.string().min(1).brand<'GoalKey'>()
export type GoalKey = z.infer<typeof GoalKeySchema>

const PREFIX = 'implied/'

export const goalKey = (session: string): GoalKey => session as GoalKey

/** Where the goal a session implies is kept: a key no session has, so nothing that reads the goal of a session finds it. */
export const impliedKey = (session: string): GoalKey => `${PREFIX}${session}` as GoalKey

export const isImpliedKey = (key: GoalKey): boolean => key.startsWith(PREFIX)

/** The session a record of goals belongs to, whichever key it is kept under. */
export const sessionOfKey = (key: GoalKey): string =>
  isImpliedKey(key) ? key.slice(PREFIX.length) : key
