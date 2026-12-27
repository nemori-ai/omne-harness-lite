import type { PortCaller } from '@omne-harness/plugin-host-local'
import {
  relativePath,
  type ConventionOperation,
  type RelativePath,
} from '@omne-harness/workspace-contract'

export type AskedPlace = Readonly<{ instance: string; directory: RelativePath }>

function textIn(fields: unknown, key: string): string | undefined {
  const isRecord = typeof fields === 'object' && fields !== null
  const value: unknown = isRecord ? Reflect.get(fields, key) : undefined
  return typeof value === 'string' ? value : undefined
}

/** The instance and the directory a call was made for, when its tool is an operation of a convention and both are filled in, as a DRB does; it reads nowhere else then. */
export function askedPlace(
  call: PortCaller['asked'],
  operations: readonly ConventionOperation[],
): AskedPlace | null {
  const fills = operations.find(
    ({ tool, command }) => tool === call?.tool && command === call.command,
  )?.fills
  if (fills === undefined) return null
  const given = call?.arguments
  const instance = textIn(given, fills.instance)
  const directory = relativePath(textIn(given, fills.directory))
  return instance === undefined || directory === null ? null : { instance, directory }
}
