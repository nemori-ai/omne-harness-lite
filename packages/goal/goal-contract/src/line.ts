import { z } from 'zod'

/** One line of work, however many sessions it went through. It is no address: nothing is read from it or sent to it. */
export const GoalLineIdSchema = z.string().min(1).brand<'GoalLineId'>()
export type GoalLineId = z.infer<typeof GoalLineIdSchema>

/** What goals are kept under: a line of work, or the goal it implies. */
export const GoalKeySchema = z.string().min(1).brand<'GoalKey'>()
export type GoalKey = z.infer<typeof GoalKeySchema>

const PREFIX = 'implied/'

export const goalKey = (line: GoalLineId): GoalKey => line as string as GoalKey

/** Where the goal a line of work implies is kept: a key no line has, so nothing that reads the goal of a line finds it. */
export const impliedKey = (line: GoalLineId): GoalKey => `${PREFIX}${line}` as GoalKey

export const isImpliedKey = (key: GoalKey): boolean => key.startsWith(PREFIX)

/** The line of work a record of goals belongs to, whichever key it is kept under. */
export const lineOfKey = (key: GoalKey): GoalLineId =>
  (isImpliedKey(key) ? key.slice(PREFIX.length) : key) as string as GoalLineId
