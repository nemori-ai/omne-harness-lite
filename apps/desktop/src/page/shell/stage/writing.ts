import { unit, type Flown } from './flight.ts'
import { BEAN_EDGES, inkAt, traceStroke, type Pen, type Seen, type Stroke } from './ink-shapes.ts'
import { BEANS, scattered, type Form, type Point } from './machines.ts'

export type Surface = Pen &
  Pick<CanvasRenderingContext2D, 'beginPath' | 'fill' | 'clearRect' | 'fillStyle' | 'globalAlpha'>
export type See = (point: Point) => Seen
type Draw = (stroke: Stroke, ink: number) => void
type Dried = Readonly<{ since: number; strokes: readonly (readonly [Stroke, number])[] }>

const RADIUS = 5
const STROKE_INK = 0.86

/** What is on the paper: the beans, the strokes of the form they stand in as far as they are written, and the
 * strokes of the form before, drying off. */
export function createWriting(
  surface: Surface,
  beans: readonly Flown[],
  clock: Readonly<{ stroke: number; posts: number; fade: number }>,
) {
  let form: Form = scattered
  let written = new Float32Array(0)
  let posted = 0
  let dried: Dried | null = null

  function eachLink(draw: Draw): void {
    form.links.forEach(([from, to, width], k) => {
      const [a, b, upto] = [beans[from]!, beans[to]!, written[k]!]
      if (upto <= 0) return
      const { bow } = BEANS[from]!
      draw(
        { from: [a.x, a.y], to: [b.x, b.y], width: width * a.scale * a.near, bow, upto },
        inkAt(a.near) * STROKE_INK,
      )
    })
  }

  function eachPost(see: See, phi: number, draw: Draw): void {
    if (posted <= 0) return
    for (const [bean, from, to, width] of form.posts?.(phi) ?? []) {
      const { delay, bow } = BEANS[bean]!
      const upto = unit(posted * 1.6 - delay * 0.6)
      if (upto === 0) continue
      const [[x, y, near, scale], end] = [see(from), see(to)]
      draw(
        { from: [x, y], to: [end[0], end[1]], width: width * scale * near, bow: bow * 0.4, upto },
        inkAt(near) * STROKE_INK,
      )
    }
  }

  const fill = (ink: number, trace: () => void): void => {
    surface.globalAlpha = ink
    surface.beginPath()
    trace()
    surface.fill()
  }

  function paintBean(bean: Flown, i: number, fade: number): void {
    const size = RADIUS * BEANS[i]!.size * bean.near * bean.scale
    fill(inkAt(bean.near) * BEANS[i]!.ink * fade, () =>
      BEAN_EDGES[i]!.forEach(([x, y], k) =>
        k === 0
          ? surface.moveTo(bean.x + x * size, bean.y + y * size)
          : surface.lineTo(bean.x + x * size, bean.y + y * size),
      ),
    )
  }

  return {
    form: () => form,
    drying: () => dried !== null,
    take(next: Form, see: See, phi: number, now: number): void {
      const strokes: (readonly [Stroke, number])[] = []
      const keep: Draw = (stroke, ink) => strokes.push([stroke, ink])
      eachLink(keep)
      eachPost(see, phi, keep)
      dried = strokes.length === 0 ? null : { since: now, strokes }
      form = next
      written = new Float32Array(next.links.length)
      posted = 0
    },
    stand(next: Form): void {
      form = next
      written = new Float32Array(next.links.length).fill(1)
      posted = 1
      dried = null
    },
    /** Writes on, for `ms`, what is not written yet; true while there is some. */
    write(ms: number): boolean {
      let unfinished = false
      form.links.forEach(([from, to], k) => {
        if (written[k]! >= 1) return
        unfinished = true
        if (beans[from]!.there && beans[to]!.there)
          written[k] = unit(written[k]! + ms / clock.stroke)
      })
      if (form.posts === undefined || posted >= 1) return unfinished
      if (beans.every(bean => bean.there)) posted = unit(posted + ms / clock.posts)
      return true
    },
    paint(see: See, phi: number, now: number, fade: number): void {
      const draw: Draw = (stroke, ink) => fill(ink * fade, () => traceStroke(surface, stroke))
      const left = dried === null ? 0 : 1 - unit((now - dried.since) / clock.fade)
      if (left <= 0) dried = null
      for (const [stroke, ink] of dried?.strokes ?? []) draw(stroke, ink * left)
      eachLink(draw)
      eachPost(see, phi, draw)
      beans.forEach((bean, i) => {
        if (bean.shown) paintBean(bean, i, fade)
      })
      surface.globalAlpha = 1
    },
  }
}
