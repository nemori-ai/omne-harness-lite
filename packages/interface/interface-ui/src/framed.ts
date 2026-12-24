import type { ControlSeen, FramedSeen, Structure } from '@omne-harness/interface-protocol'
import { PART_ATTRIBUTE } from '@omne-harness/shell-contract'
import { measured, type MeasureOptions } from './measure.ts'

/** What to do to one control of an isolated page, which is named as that page told it. */
export type FramedStep = Readonly<{ control: string }> &
  (
    | Readonly<{ do: 'click' }>
    | Readonly<{ do: 'type'; text: string }>
    | Readonly<{ do: 'key'; key: string }>
  )

/** What an isolated page holds now, in its own words; `did` says whether a step found its control. */
export type FramedSaid = Readonly<{
  text: string
  controls: readonly ControlSeen[]
  more: number
  did?: 'done' | 'missing'
}>

/** An isolated page, which nothing outside can read into: it is asked, and undefined is one that did not answer. */
export type FramedPage = Readonly<{
  read(signal: AbortSignal): Promise<FramedSaid | undefined>
  step(step: FramedStep, signal: AbortSignal): Promise<FramedSaid | undefined>
  faults(): readonly string[]
}>

/** The page in a frame, when the host drew an isolated one there. */
export type FramedAt = (frame: Element) => FramedPage | undefined

const MOST = 20
const LABEL = 80

export const framesIn = (
  scope: Element,
  at: FramedAt,
): readonly Readonly<{ frame: Element; page: FramedPage }>[] =>
  [...scope.querySelectorAll('iframe')].flatMap(frame => {
    const page = frame.closest('[hidden], [inert]') === null ? at(frame) : undefined
    return page === undefined ? [] : [{ frame, page }]
  })

/** What is drawn now, with what each isolated page in it says it holds. */
export async function measureFramed(
  root: Document,
  options: MeasureOptions,
  at: FramedAt | undefined,
  signal: AbortSignal,
): Promise<Structure> {
  const { structure, scope, listed } = measured(root, options)
  const frames = at === undefined || scope === null ? [] : framesIn(scope, at).slice(0, MOST)
  if (frames.length === 0) return structure
  const framed = frames.map(async ({ frame, page }): Promise<FramedSeen> => {
    const part = frame.closest(`[${PART_ATTRIBUTE}]`)
    const index = part === null ? -1 : listed.indexOf(part)
    const said = await page.read(signal)
    return {
      within: index < 0 ? null : index,
      label: (frame.getAttribute('title') ?? '').slice(0, LABEL),
      answered: said !== undefined,
      text: said?.text ?? '',
      controls: said?.controls ?? [],
      more: said?.more ?? 0,
      faults: page.faults(),
    }
  })
  return { ...structure, framed: await Promise.all(framed) }
}
