import {
  spotsOf,
  type ActStep,
  type ElementRef,
  type StepRefusal,
  type StepReport,
} from '@omne-harness/computer-contract'
import type { Picture } from './eyes.ts'
import type { Came } from './sight-first.ts'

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
const triedByPlace = (steps: readonly ActStep[], reports: readonly StepReport[]): boolean =>
  steps.some(
    (step, at) =>
      reports[at]!.end !== 'not-done' && spotsOf(step).some(spot => typeof spot !== 'string'),
  )

export function cameOf(steps: readonly ActStep[], reports: readonly StepReport[]): Came {
  if (barredIn(steps, reports) !== undefined) return 'refused-one-way'
  return triedByPlace(steps, reports) ? 'by-place' : 'neither'
}

/** A part of a picture, in points of the window; undefined where it goes over the edge. */
export function partOf(
  { image, part }: Picture,
  region: Picture['part'],
): Picture['part'] | undefined {
  const { x, y, width, height } = region
  const isIn = x >= 0 && y >= 0 && width > 0 && height > 0
  if (!isIn || x + width > image.width || y + height > image.height) return undefined
  const [wide, high] = [part.width / image.width, part.height / image.height]
  return {
    x: part.x + x * wide,
    y: part.y + y * high,
    width: width * wide,
    height: height * high,
  }
}

function middleIn(
  { image, part }: Picture,
  element: Picture['part'],
): readonly [number, number] | undefined {
  const x = Math.round(((element.x + element.width / 2 - part.x) * image.width) / part.width)
  const y = Math.round(((element.y + element.height / 2 - part.y) * image.height) / part.height)
  return x < 0 || y < 0 || x >= image.width || y >= image.height ? undefined : [x, y]
}

/** The reports, with the place of the step that was refused; as they were where it does not show. */
export function withPlace(
  reports: readonly StepReport[],
  barred: number,
  picture: Picture | undefined,
  element: Picture['part'],
): readonly StepReport[] {
  const seenAt = picture && middleIn(picture, element)
  return reports.map((one, at) =>
    seenAt !== undefined && at === barred && one.end === 'refused' ? { ...one, seenAt } : one,
  )
}
