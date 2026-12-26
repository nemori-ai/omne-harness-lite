import { succeed } from '@omne-harness/operation-result'
import { isPlainObject, type Check } from './shape.ts'

/** Code points. */
export const TOOL_BRIEF_MAX = 40

const CONTROL = /\p{Cc}/u

/** What a call came to, in one line for a person: what the tool saw, never a guess. */
export const isToolBrief = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim() !== '' &&
  value.isWellFormed() &&
  !CONTROL.test(value) &&
  Array.from(value).length <= TOOL_BRIEF_MAX

/** The result stands without a brief that is none. */
export const briefly =
  <T>(check: Check<T>): Check<T> =>
  (value, at) => {
    if (!isPlainObject(value)) return check(value, at)
    const held = Object.getOwnPropertyDescriptor(value, 'brief')
    if (held === undefined || (held.enumerable === true && isToolBrief(held.value)))
      return check(value, at)
    const { brief: _brief, ...others } = Object.getOwnPropertyDescriptors(value) as Record<
      string,
      PropertyDescriptor
    >
    return check(Object.defineProperties({}, others), at)
  }

export const brief: Check<string> = value => succeed(value as string)
