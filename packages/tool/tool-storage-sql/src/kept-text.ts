import { createHash } from 'node:crypto'
import type { JsonValue } from '@omne-harness/sql-contract'
import { isObject } from './worker/support.ts'

export type ArgumentsRef = Readonly<{ digest: string; bytes: number }>
/** One text a commit keeps in chunks. Program data is named by its digest: the final brings it first, its result finds it there again. */
export type ArgumentsText = ArgumentsRef &
  Readonly<{ key: string; text: string; program?: 'first' | 'again' }>

export function argumentsRefOf(text: string): ArgumentsRef {
  const data = Buffer.from(text, 'utf8')
  return { digest: createHash('sha256').update(data).digest('hex'), bytes: data.length }
}

export const refOf = (value: JsonValue | undefined): ArgumentsRef | null =>
  isObject(value) && typeof value['digest'] === 'string' && typeof value['bytes'] === 'number'
    ? { digest: value['digest'], bytes: value['bytes'] }
    : null
