import { boolean, object, text } from './rules.ts'

export const touchedFile = {
  workspace: { rule: text },
  instance: { rule: text },
  path: { rule: text },
} as const

/** `touched`: the session is told when somebody else changes the file, before its next step while it is `working`, and else with its next turn. */
export const touchedAnswer = object({ touched: { rule: boolean }, working: { rule: boolean } })
