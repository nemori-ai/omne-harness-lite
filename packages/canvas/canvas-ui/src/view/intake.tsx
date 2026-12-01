import {
  CloseIcon,
  IconButton,
  InlineNotice,
  PaperSpot,
  type PaperPoint,
} from '@omne-harness/ui-kit'
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type ReactNode,
  type RefObject,
} from 'react'
import { canvasMark } from '../parts.ts'
import { CANVAS_INTAKE, canvasIntake, type CanvasPlacing, type CanvasReference } from '../points.ts'
import { inConflict, OneThing, type CanvasHost } from './element.tsx'
import type { PlaceNear } from './sheet-layers.tsx'

/** Files dropped on the sheet, and where. */
export type Dropped = Readonly<{ id: string; at: PaperPoint; files: readonly File[] }>

/** How long a handing in that went whole stays after `done()`. */
export const INTAKE_STAYS_MS = 4000

const FILES = 'files'

type Tally = Readonly<{ asked: number; answered: number; why: string | undefined; done: boolean }>

export type IntakeProps = Readonly<{
  host: CanvasHost
  scope: string
  round: number
  dropped: Dropped
  /** Puts a reference near a spot: here, where the files were dropped. */
  placeNear: (near: PaperPoint) => PlaceNear
  close: () => void
}>

/** How far the spot moves to lie whole in the paper in view, kept off its edges as the status bar keeps off its start,
 * and out of the room the status bar leaves the companion at its end (taken up from the bottom), the shorter way. */
function useClearOfCorner(inner: RefObject<HTMLDivElement | null>): PaperPoint {
  const [nudge, setNudge] = useState<PaperPoint>({ x: 0, y: 0 })
  useLayoutEffect(() => {
    const element = inner.current
    const surface = element?.closest<HTMLElement>('.omne-paper-surface')
    const status = surface?.parentElement?.querySelector<HTMLElement>('.omne-paper-status')
    if (element == null || surface == null || status == null) return
    const style = getComputedStyle(status)
    const room = Number.parseFloat(style.paddingRight) || 0
    const edge = Number.parseFloat(style.paddingLeft) || 0
    const box = element.getBoundingClientRect()
    const scale = box.width / element.offsetWidth
    const view = surface.getBoundingClientRect()
    const paper = {
      left: view.left + edge,
      top: view.top + edge,
      right: view.right - edge,
      bottom: view.bottom - edge,
    }
    let x = Math.max(paper.left - box.left, Math.min(0, paper.right - box.right))
    let y = Math.max(paper.top - box.top, Math.min(0, paper.bottom - box.bottom))
    const left = box.right + x - (paper.right - room)
    const up = box.bottom + y - (paper.bottom - room)
    if (room > 0 && left > 0 && up > 0) {
      if (left <= up) x -= left
      else y -= up
    }
    if (!Number.isFinite(scale) || !(scale > 0) || (Math.abs(x) < 0.5 && Math.abs(y) < 0.5)) return
    setNudge(was => ({ x: was.x + x / scale, y: was.y + y / scale }))
  })
  return nudge
}

/** Where files were dropped: the intake put on `files` draws them; it stays while one did not go on the sheet. */
export function IntakeSpot(props: IntakeProps): JSX.Element {
  const { host, scope, round, dropped, placeNear, close } = props
  const inner = useRef<HTMLDivElement>(null)
  const nudge = useClearOfCorner(inner)
  const [tally, setTally] = useState<Tally>({ asked: 0, answered: 0, why: undefined, done: false })
  const subject = useMemo(
    () => ({
      files: dropped.files,
      place(reference: CanvasReference, placing?: CanvasPlacing) {
        setTally(was => ({ ...was, asked: was.asked + 1 }))
        void placeNear(dropped.at)(reference, placing).then(placed =>
          setTally(was => ({
            ...was,
            answered: was.answered + 1,
            why: placed.kind === 'not' ? placed.why : was.why,
          })),
        )
      },
      done: () => setTally(was => ({ ...was, done: true })),
    }),
    [dropped, placeNear],
  )
  const whole =
    tally.done &&
    tally.why === undefined &&
    tally.answered === tally.asked &&
    tally.asked >= dropped.files.length
  useEffect(() => {
    if (!whole) return undefined
    const timer = setTimeout(close, INTAKE_STAYS_MS)
    return () => clearTimeout(timer)
  }, [whole, close])
  const fallback = (): ReactNode => {
    const owners = inConflict(host, CANVAS_INTAKE, FILES, scope)
    return (
      <InlineNotice tone="neutral" role="status" onDismiss={close}>
        {owners === undefined
          ? '这类东西现在放不上来。'
          : `这类东西现在放不上来：有两份收法，互相冲突：${owners}。`}
      </InlineNotice>
    )
  }
  return (
    <PaperSpot
      at={{ x: dropped.at.x + nudge.x, y: dropped.at.y + nudge.y }}
      className="canvas-intake"
      {...canvasMark.props}
    >
      <div ref={inner} className="canvas-intake-body">
        <OneThing again={round} fallback={fallback}>
          {canvasIntake.draw(host, FILES, subject, fallback)}
        </OneThing>
        {tally.why === undefined ? null : (
          <InlineNotice tone="caution" role="status">
            {tally.why}
          </InlineNotice>
        )}
        {tally.done ? (
          <IconButton label="收起" size="icon-compact" onClick={close}>
            <CloseIcon aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
    </PaperSpot>
  )
}
