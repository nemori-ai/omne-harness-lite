import type { ContentReference } from '@omne-harness/content-block'

export type FitStep = Readonly<{ maxWidth: number; maxHeight: number }>
export type FitLadder = readonly FitStep[]
export type FitBody = Readonly<{
  targets: ReadonlyMap<string, FitStep>
  omitted: readonly string[]
}>
export type FitPlan = FitBody & Readonly<{ bytes: number }>
export type FitInput = Readonly<{
  subjects: readonly string[]
  limit: number
  baseline: number
  ladder?: FitLadder
  bodyBytes(body: FitBody): Promise<number | null>
}>

/** From the oldest image: the first version a model likely takes without shrinking the text of others. */
export const DEFAULT_MEDIA_LADDER: FitLadder = Object.freeze([
  Object.freeze({ maxWidth: 2048, maxHeight: 2048 }),
  Object.freeze({ maxWidth: 1024, maxHeight: 1024 }),
  Object.freeze({ maxWidth: 512, maxHeight: 512 }),
])

/** What the model reads where an image was left out: it must not think it saw the image. */
export const MEDIA_OMITTED_TEXT =
  '[An image from earlier in this conversation was left out because this request exceeds the size the model takes.]'

export function referenceKey(reference: ContentReference): string {
  return JSON.stringify([reference.storage, reference.key, reference.digest])
}

function isPositiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0
}

function checkLadder(ladder: FitLadder): void {
  if (ladder.length === 0) throw new RangeError('a fit ladder must have at least one step')
  let previous: FitStep | null = null
  for (const step of ladder) {
    if (!isPositiveInteger(step.maxWidth) || !isPositiveInteger(step.maxHeight))
      throw new RangeError('every fit step must have positive integer pixels')
    if (
      previous !== null &&
      (step.maxWidth >= previous.maxWidth || step.maxHeight >= previous.maxHeight)
    )
      throw new RangeError('a fit ladder must shrink at every step')
    previous = step
  }
}

/** Cuts the oldest images until the body fits: ladder steps, then a placeholder. */
export async function fitMedia(input: FitInput): Promise<FitPlan> {
  const { subjects, limit, baseline, bodyBytes } = input
  const ladder = input.ladder ?? DEFAULT_MEDIA_LADDER
  checkLadder(ladder)
  if (!isPositiveInteger(limit)) throw new RangeError('a request limit must be a positive integer')
  if (subjects.length === 0 || baseline <= limit)
    return { targets: new Map(), omitted: [], bytes: baseline }

  const targets = new Map<string, FitStep>()
  const omitted: string[] = []
  let bytes = baseline
  for (const subject of subjects) {
    if (bytes <= limit) break
    for (const step of ladder) {
      const measured = await bodyBytes({ targets: new Map(targets).set(subject, step), omitted })
      if (measured === null) continue
      if (measured < bytes) {
        targets.set(subject, step)
        bytes = measured
      }
      if (bytes <= limit) break
    }
    if (bytes <= limit) break
    targets.delete(subject)
    omitted.push(subject)
    const measured = await bodyBytes({ targets, omitted })
    if (measured === null)
      throw new RangeError('a body with a placeholder in place of an image must be measurable')
    bytes = measured
  }
  return { targets, omitted, bytes }
}
