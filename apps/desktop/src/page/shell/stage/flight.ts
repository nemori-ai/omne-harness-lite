import type { Seen, Spot } from './ink-shapes.ts'
import { BEAN_COUNT, BEANS } from './machines.ts'

/** How a handful of beans goes somewhere: how long each flies, over how long they set off, how high they arch. */
export type Way = Readonly<{ each: number; spread: number; arc: number }>

export type Flown = {
  x: number
  y: number
  near: number
  scale: number
  fromX: number
  fromY: number
  fromScale: number
  start: number
  lasts: number
  arc: number
  shown: boolean
  there: boolean
  place: Seen | undefined
}

export const handful = (): Flown[] =>
  Array.from({ length: BEAN_COUNT }, () => ({
    x: 0,
    y: 0,
    near: 1,
    scale: 1,
    fromX: 0,
    fromY: 0,
    fromScale: 1,
    start: 0,
    lasts: 1,
    arc: 0,
    shown: false,
    there: true,
    place: undefined,
  }))

export const unit = (value: number): number => Math.min(1, Math.max(0, value))
const gliding = (u: number): number => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2)

/** Sends every bean off from where it is, or all of them out of one spot, unseen until its own turn comes. */
export function sendOff(beans: readonly Flown[], way: Way, now: number, from?: Spot): void {
  beans.forEach((bean, i) => {
    const { delay, size } = BEANS[i]!
    bean.fromX = from?.[0] ?? bean.x
    bean.fromY = from?.[1] ?? bean.y
    bean.fromScale = bean.scale
    bean.start = now + delay * way.spread
    bean.lasts = way.each * (0.86 + delay * 0.28)
    bean.arc = way.arc * (0.5 + size * 0.6)
    bean.there = false
    if (from !== undefined) bean.shown = false
  })
}

export function fly(bean: Flown, seen: Seen, now: number): void {
  const u = now < bean.start ? 0 : unit((now - bean.start) / bean.lasts)
  if (now >= bean.start) bean.shown = true
  bean.there = u >= 1
  const e = gliding(u)
  const [dx, dy] = [seen[0] - bean.fromX, seen[1] - bean.fromY]
  bean.x = bean.fromX + dx * e
  bean.y = bean.fromY + dy * e - Math.sin(Math.PI * e) * Math.hypot(dx, dy) * bean.arc
  bean.near = seen[2]
  bean.scale = bean.fromScale + (seen[3] - bean.fromScale) * e
}
