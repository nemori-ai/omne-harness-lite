import type { HeldDirectory } from '../content-swap/held-directory.ts'
import type { ChangeHelper } from './change-helper.ts'

export const heldKey = Symbol('held as')

/** What a directory is known by to the helper of the change that is under way in it. */
export type HeldAs = {
  readonly id: string
  readonly here: string
  helper: ChangeHelper | undefined
  isLeft: boolean
}

export function heldAs(directory: HeldDirectory): HeldAs {
  const held: unknown = Reflect.get(directory, heldKey)
  if (held === undefined) throw new TypeError('a directory held by another system')
  return held as HeldAs
}
