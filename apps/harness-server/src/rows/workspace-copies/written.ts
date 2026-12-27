import type { DescribeReminder } from '@omne-harness/goal-session'
import { filesInNews } from '@omne-harness/session-adapters'
import { BROUGHT_IN_HEAD, TAKEN_OUT_HEAD } from './words.ts'

const NO_CALL = { tool: 'by the system', command: null, exit: null } as const

/** A file that was written where the session works, by no call of it. `path` null: it is not named. */
export const written = (path: string | null, output: string) => ({
  ...NO_CALL,
  path,
  writes: true,
  output,
})

/** The reminders of this release that tell of files written where the session works, in the terms a tool call is judged by. */
export const describeReminder: DescribeReminder = text => {
  const files = filesInNews(text)
  if (files !== null) return files.map(path => written(path, `${path} was changed by others`))
  const isTold = [BROUGHT_IN_HEAD, TAKEN_OUT_HEAD].some(head => text.startsWith(head))
  return isTold ? [written(null, text)] : []
}
