import {
  anyText,
  boolean,
  count,
  instant,
  json,
  nothing,
  nullable,
  object,
  target,
  text,
  literal,
} from './rules.ts'

export const readHistory = {
  kind: 'one-of',
  rules: [
    object({
      ...target,
      cursor: { rule: nothing },
      direction: { rule: literal('forward', 'backward') },
      pageBytes: { rule: { kind: 'page-bytes' } },
      inherited: { rule: boolean, optional: true },
    }),
    object({ ...target, cursor: { rule: text } }),
  ],
} as const

export const historyPage = object({
  upper: { rule: anyText },
  entries: {
    rule: {
      kind: 'array',
      item: object({
        entryId: { rule: text },
        revision: { rule: anyText },
        kind: { rule: anyText },
        payload: { rule: json },
        withheld: { rule: object({ bytes: { rule: count } }), optional: true, since: 18 },
        at: { rule: instant, optional: true, since: 21 },
      }),
    },
  },
  next: { rule: nullable(text) },
  exhausted: { rule: boolean },
  scannedThrough: { rule: anyText },
  from: { rule: text, optional: true },
  /** Which session of the thread the earliest entry of the page is of; absent for the first. */
  segment: { rule: count, optional: true },
})

export const readHistoryEntry = object({
  ...target,
  entryId: { rule: text },
  offset: { rule: count },
  partBytes: { rule: { kind: 'page-bytes' } },
})

export const historyEntryPart = object({ text: { rule: anyText }, next: { rule: nullable(count) } })
