import type { JsonValue } from '@omne-harness/sql-contract'
import { PrefixUnreadable, prefixPage } from './prefix-rows.ts'
import { handler, scopeOf } from './support.ts'

const NUMBER = /^(0|[1-9][0-9]*)$/u
export const EXPORT_PAGE_ROWS = 200

type Input = Readonly<{ epoch: string; upper: string; after: string; bytes: number }>

/** A page of the rows a fork of this session at `upper` reads under names other than its own. */
export default handler('session.fork-export', (raw, port) => {
  const scope = scopeOf(raw)
  const input = raw as Input
  const valid =
    scope !== null &&
    typeof input.epoch === 'string' &&
    typeof input.upper === 'string' &&
    typeof input.after === 'string' &&
    NUMBER.test(input.upper) &&
    NUMBER.test(input.after) &&
    Number.isInteger(input.bytes) &&
    input.bytes >= 1
  if (!valid) throw new Error('invalid input')
  try {
    const page = prefixPage(
      port,
      scope,
      { epoch: input.epoch, upper: BigInt(input.upper), after: BigInt(input.after) },
      { rows: EXPORT_PAGE_ROWS, bytes: input.bytes },
    )
    return { kind: 'page', ...page } as unknown as JsonValue
  } catch (error) {
    if (error instanceof PrefixUnreadable) return { kind: 'unreadable' }
    throw error
  }
})
