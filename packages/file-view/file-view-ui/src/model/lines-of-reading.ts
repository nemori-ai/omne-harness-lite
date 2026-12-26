import type { LineRange } from './stored-lines.ts'

const letters = (text: string): string => text.replaceAll(/[^\p{L}\p{N}]+/gu, '')

/** The lines of a source that words read from its drawing are from: only when they stand in it once. Its marks, and how
 * its lines are broken, are not in the drawing. */
export function linesOfReading(source: string, words: string): LineRange | null {
  const sought = letters(words)
  if (sought === '') return null
  const ends: number[] = []
  let all = ''
  for (const line of source.split('\n')) {
    all += letters(line)
    ends.push(all.length)
  }
  const start = all.indexOf(sought)
  if (start === -1 || all.includes(sought, start + 1)) return null
  const lineOf = (at: number): number => ends.findIndex(end => end > at) + 1
  return { from: lineOf(start), to: lineOf(start + sought.length - 1) }
}
