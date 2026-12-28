import type { PortCaller } from '@omne-harness/plugin-host-local'
import {
  relativePath,
  type ConventionOperation,
  type RelativePath,
} from '@omne-harness/workspace-contract'

export type AskedPlace = Readonly<{ instance: string | undefined; directory: RelativePath }>
type Fills = ConventionOperation['fills']

const fieldOf = (fields: unknown, key: string): unknown =>
  typeof fields === 'object' && fields !== null && Object.hasOwn(fields, key)
    ? Reflect.get(fields, key)
    : undefined

/** Null: nothing is filled in there. */
function placeIn(given: unknown, fills: Fills): AskedPlace | 'unclear' | null {
  const directory = fieldOf(given, fills.directory)
  const instance = fieldOf(given, fills.instance)
  if (directory === undefined) return null
  const path = typeof directory === 'string' ? relativePath(directory.replace(/\/+$/u, '')) : null
  return path === null || (instance !== undefined && typeof instance !== 'string')
    ? 'unclear'
    : { instance, directory: path }
}

/** The place a call was made for, when its tool is an operation of a convention and a directory is filled in, as a DRB does; it reads nowhere else then. Each operation of that tool counts: which one was meant is not told, so where they say different places it is unclear. */
export function askedPlace(
  call: PortCaller['asked'],
  operations: readonly ConventionOperation[],
): AskedPlace | 'unclear' | null {
  const [first = null, ...others] = operations
    .filter(({ tool, command }) => tool === call?.tool && command === call.command)
    .flatMap(({ fills }) => placeIn(call?.arguments, fills) ?? [])
  if (first === null || first === 'unclear') return first
  const isSame = (other: AskedPlace | 'unclear') =>
    other !== 'unclear' && other.instance === first.instance && other.directory === first.directory
  return others.every(isSame) ? first : 'unclear'
}
