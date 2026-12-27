import {
  spotsOf,
  type ActStep,
  type ElementRef,
  type StepRefusal,
  type StepReport,
} from '@omne-harness/computer-contract'
import type { Picture } from './eyes.ts'

/** They say that one way is not open, and nothing of the others. That an element is greyed out is what its application says
 * of it, and one that draws its own may say so of all of them. */
const OF_ONE_WAY: ReadonlySet<StepRefusal> = new Set(['no-quiet-way', 'unfit', 'disabled'])

/** The step that was refused by the reference of its element alone, or by a key with no place at all. */
export function barredIn(
  steps: readonly ActStep[],
  reports: readonly StepReport[],
): Readonly<{ at: number; on: ElementRef | null }> | undefined {
  const at = reports.findIndex(one => one.end === 'refused' && OF_ONE_WAY.has(one.why))
  if (at < 0) return undefined
  const [spot] = spotsOf(steps[at]!)
  if (spot !== undefined && typeof spot !== 'string') return undefined
  return { at, on: spot ?? null }
}

/** Whether something was done by its place in a picture, whatever came of it. */
export const triedByPlace = (steps: readonly ActStep[], reports: readonly StepReport[]): boolean =>
  steps.some(
    (step, at) =>
      reports[at]!.end !== 'not-done' && spotsOf(step).some(spot => typeof spot !== 'string'),
  )

/** The middle of an element in a picture of its window; undefined where it does not show there. */
export function middleIn(
  { image, part }: Picture,
  element: Picture['part'],
): readonly [number, number] | undefined {
  const x = Math.round(((element.x + element.width / 2 - part.x) * image.width) / part.width)
  const y = Math.round(((element.y + element.height / 2 - part.y) * image.height) / part.height)
  return x < 0 || y < 0 || x >= image.width || y >= image.height ? undefined : [x, y]
}
