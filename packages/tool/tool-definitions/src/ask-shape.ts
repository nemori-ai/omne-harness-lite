import { given, type CallProblem } from '@omne-harness/tool-contract/provider'

export const TITLE_MAX = 256
export const TEXT_MAX = 4096
export const OPTION_LIMIT = 4

export function codePoints(value: string): number {
  return [...value].length
}
export function validText(value: string, max: number): boolean {
  return value.isWellFormed() && value.trim().length > 0 && codePoints(value) <= max
}

export type Faults = readonly CallProblem[]
export const fault = (at: string, got: unknown, takes: string): Faults => [
  { at, got: given(got), takes },
]

export function textFaults(at: string, value: string, max: number): Faults {
  if (validText(value, max)) return []
  const length = codePoints(value)
  if (length > max)
    return [
      {
        at,
        got: `${String(length)} characters`,
        takes: `it takes at most ${String(max)} characters`,
      },
    ]
  return fault(at, value, 'it must be text that is not blank')
}
export function countFaults(
  at: string,
  items: readonly unknown[],
  least: number,
  most: number,
): Faults {
  const { length } = items
  if (length >= least && length <= most) return []
  const takes =
    most === 0
      ? 'it does not go with this kind; leave it out'
      : `it takes from ${String(least)} to ${String(most)} items`
  return [{ at, got: `${String(length)} items`, takes }]
}
export const twice = (
  at: string,
  value: string,
  items: readonly string[],
  index: number,
): Faults =>
  items.indexOf(value) === index
    ? []
    : fault(at, value, 'it stands there twice; make each different')

export const textSchema = (max: number) => ({ type: 'string', minLength: 1, maxLength: max })
