import { isRecord, listOf, type Plain } from './plain.ts'
import { linesShown, quoteOf } from './pointed-file.ts'
import type { Pointed } from './words.ts'

export type SaidBy = 'user' | 'assistant'
/** One block of words of a message, as the history holds it. */
export type SaidBlock = Readonly<{ message: string; block: string; by: SaidBy; text: string }>
type Span = Readonly<{ from: number; to: number }>

const NAMES = { user: '我说过的', assistant: 'agent 说过的' } as const

export function readPassage(identity: string): Readonly<{ message: string; block: string }> | null {
  let read: Plain
  try {
    read = JSON.parse(identity) as Plain
  } catch {
    return null
  }
  if (isRecord(read)) return null
  const [message, block, ...more] = listOf(read)
  return typeof message === 'string' && typeof block === 'string' && more.length === 0
    ? { message, block }
    : null
}

export function pointedPassage(
  source: string,
  { message, block, by }: Omit<SaidBlock, 'text'>,
  chosen: string,
  lines: Span | null,
): Pointed {
  const name = NAMES[by]
  return {
    source,
    identity: JSON.stringify([message, block]),
    version: null,
    kind: '对话里的一段',
    icon: 'conversation',
    name,
    within: null,
    shown: `@${name}${lines === null ? '' : linesShown(lines)}`,
    ...(lines === null ? {} : { lines }),
    ...quoteOf(chosen, false),
  }
}
