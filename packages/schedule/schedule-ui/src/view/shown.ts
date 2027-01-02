import type { BlockRead, NoticeTone } from '@omne-harness/ui-kit'
import { UNREADABLE_TEXT, type Reading, type Unreadable } from '../model/reading.ts'

/** The tone of each reason nothing could be read: a known trouble is a caution or a failure, an unknown one neutral. */
const UNREADABLE_TONE: Readonly<Record<Unreadable, NoticeTone>> = {
  denied: 'neutral',
  'basis-unavailable': 'caution',
  'protocol-rejected': 'danger',
  unavailable: 'caution',
  uncertain: 'unknown',
  'not-sent': 'danger',
  changed: 'caution',
}

/** One reading as the shared `ReadBlock` draws it: the domain's refusal in its words, or why nothing could be read. */
export function shown<T>(
  reading: Reading<T>,
  refused: (outcome: string, body: unknown) => string,
): BlockRead<T> {
  switch (reading.kind) {
    case 'reading':
    case 'read':
      return reading
    case 'refused':
      return { kind: 'refused', text: refused(reading.outcome, reading.body) }
    case 'unreadable':
      return {
        kind: 'unreadable',
        tone: UNREADABLE_TONE[reading.reason],
        text: UNREADABLE_TEXT[reading.reason],
      }
  }
}

/** What 重试 of a page after a cursor does: when the list changed since, the cursor is of no use, and the list is read from the start. */
export const retryOf = (
  page: Reading<unknown>,
  again: () => void,
  fromStart: () => void,
): (() => void) => (page.kind === 'unreadable' && page.reason === 'changed' ? fromStart : again)
