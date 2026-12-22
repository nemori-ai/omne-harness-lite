import { BEANS, type Bean, type Form, type Point } from './machines.ts'

export type Spot = readonly [x: number, y: number]
export type Box = Readonly<{ x: number; y: number; w: number; h: number }>
/** Where the eye sees a point: its place on screen, how near it is (1 in the middle), and pixels per unit. */
export type Seen = readonly [x: number, y: number, near: number, scale: number]

const EYE = 5.2
const DRAWN_AT = 330
const { sin, cos, min, max, hypot, PI } = Math

/** One fixed eye on the stage; a hand passing by turns the head a little (`look`, from -0.5 to 0.5 each way). */
export function camera(form: Form, box: Box, look: Spot): (point: Point) => Seen {
  const yaw = form.yaw + look[0] * 0.32
  const pitch = form.pitch + look[1] * 0.16
  const unit = min(box.w * 0.34, box.h * 0.42) * form.zoom
  const middle = box.x + box.w * (0.5 + (form.shift ?? 0))
  const level = box.y + box.h * (0.5 + form.lift)
  const [cy, sy, cp, sp] = [cos(yaw), sin(yaw), cos(pitch), sin(pitch)]
  return ([x, y, z]) => {
    const across = x * cy + z * sy
    const deep = z * cy - x * sy
    const near = EYE / (EYE - (deep * cp + y * sp))
    return [
      middle + across * unit * near,
      level - (y * cp - deep * sp) * unit * near,
      near,
      unit / DRAWN_AT,
    ]
  }
}

/** How dark a thing this near is written: what is far is lighter. */
export const inkAt = (near: number): number => min(0.96, max(0.2, 0.34 + (near - 0.82) * 1.7))

export type Pen = Pick<CanvasRenderingContext2D, 'moveTo' | 'lineTo'>
export type Stroke = Readonly<{
  from: Spot
  to: Spot
  width: number
  bow: number
  /** How much of it is written, from 0 to 1. */
  upto: number
}>

const JOINTS = 7
/** Traces one stroke's outline: full where the brush lands and thin where it lifts. It makes no arrays: a machine
    traces over a hundred of them on every frame. */
export function traceStroke(pen: Pen, stroke: Stroke): void {
  const { from, to, width, bow, upto } = stroke
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]]
  const long = hypot(dx, dy) || 1
  const bend = bow * min(3, long * 0.018)
  for (let step = 0; step <= JOINTS * 2 + 1; step += 1) {
    const there = step <= JOINTS
    const u = ((there ? step : JOINTS * 2 + 1 - step) / JOINTS) * upto
    const half = (width * (0.5 + 0.5 * min(1, u / 0.14)) * (1 - 0.42 * u * u)) / 2
    const aside = (sin(PI * u) * bend + (there ? half : -half)) / long
    const x = from[0] + dx * u - dy * aside
    const y = from[1] + dy * u + dx * aside
    if (step === 0) pen.moveTo(x, y)
    else pen.lineTo(x, y)
  }
}

const EDGE = 12
/** The outline of a bean around its middle, for a radius of 1: turned and scaled once, it is only moved after that. */
function beanEdge(bean: Bean): readonly Spot[] {
  const [c, s] = [cos(bean.turn), sin(bean.turn)]
  return Array.from({ length: EDGE }, (_, i) => {
    const t = (i * 2 * PI) / EDGE
    const x = cos(t) * bean.long * (1 + 0.08 * cos(t))
    const y = sin(t) / bean.long
    return [x * c - y * s, x * s + y * c]
  })
}
export const BEAN_EDGES: readonly (readonly Spot[])[] = BEANS.map(beanEdge)
