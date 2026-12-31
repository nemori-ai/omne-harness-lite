import type { AskId } from './values.ts'

const NUMBERS = /^R\d+(?: R\d+)*$/u
/** What a word or a change became, read back: the asks it went into, and what was said of it besides. */
export function landingOf(became: string): Landing {
  const [first = '', ...rest] = became.split('; ')
  if (!NUMBERS.test(first)) return { asks: [], note: became === '' ? null : became }
  return { asks: first.split(' ') as AskId[], note: rest.length === 0 ? null : rest.join('; ') }
}
export type Landing = Readonly<{ asks: readonly AskId[]; note: string | null }>
