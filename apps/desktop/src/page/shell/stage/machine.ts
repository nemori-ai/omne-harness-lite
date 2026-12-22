import { BEANS, BEAN_COUNT, MACHINES, ranks, scattered, type Form } from './machines.ts'
import {
  BEAN_EDGES,
  camera,
  inkAt,
  traceStroke,
  type Box,
  type Seen,
  type Spot,
  type Stroke,
} from './ink-shapes.ts'

/** The clock of the machine and of nothing else (visual-standard timing.md, section 7). Milliseconds. */
export const MACHINE_CLOCK = {
  scatter: { each: 780, spread: 520, until: 1420, arc: 0.3 },
  rankUp: { each: 420, spread: 260, until: 2050, arc: 0.04 },
  join: { each: 900, spread: 460, until: 1200, arc: 0.12 },
  toss: { each: 380, spread: 120, until: 500, arc: 0.05 },
  rejoin: { each: 820, spread: 420, until: 1150, arc: 0.12 },
  order: 760,
  stroke: 260,
  posts: 700,
  fade: 240,
  home: { each: 560, spread: 140, arc: 0.05 },
  leave: 900,
  leaveFade: 260,
} as const

/** Radians a second: how fast the crank is pushed, how fast it runs while a login waits, and what it loses a second. */
const PUSH = { order: 4.6, open: 5, turn: 4.5 } as const
const WAITING_RATE = 2.6
const FRICTION = 1.6
const TOOTH = 0.26
const TOOTH_RATE = 3.2
const RUN_UP = 4
const HAND = 0.012
const AT_REST = 0.06
const RADIUS = 5
const LONGEST_FRAME = 0.04

export type Surface = Pick<
  CanvasRenderingContext2D,
  'beginPath' | 'moveTo' | 'lineTo' | 'fill' | 'clearRect' | 'fillStyle' | 'globalAlpha'
>

export type MachineRoom = Readonly<{
  surface: Surface
  /** The part of the surface the machine stands in, and the whole surface. */
  stage(): Box
  whole(): Readonly<{ w: number; h: number }>
  ink(): string
  frame(run: (now: number) => void): () => void
  now(): number
}>

export interface Machine {
  /** Beans leave the mouth, land, form ranks and join into the machine; still: it stands there at once. */
  open(mouth: Spot, index: number, still: boolean): void
  turn(index: number, still: boolean): void
  /** One tooth on: a letter was typed. */
  tooth(): void
  wait(waiting: boolean): void
  look(at: Spot): void
  drag(by: number): void
  hold(held: boolean): void
  /** The beans go to their places in the app, then everything is gone. */
  leave(places: readonly Spot[], gone: () => void): void
  redraw(): void
  stop(): void
}

type Way = Readonly<{ each: number; spread: number; arc: number }>
type Bean = {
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
type Dried = Readonly<{ stroke: Stroke; ink: number }>

const freshBean = (): Bean => ({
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
})

const unit = (value: number): number => Math.min(1, Math.max(0, value))
const gliding = (u: number): number => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2)

/** The machine on the login gate: it asks for a frame only while something moves, and for none at rest. */
export function createMachine(room: MachineRoom): Machine {
  const beans = Array.from({ length: BEAN_COUNT }, freshBean)
  let form: Form = scattered
  let written = new Float32Array(0)
  let posted = 0
  let dried: { since: number; strokes: readonly Dried[] } | undefined
  let plan: { at: number; run: () => void }[] = []
  let [phi, rate, teeth] = [0, 0, 0]
  let look: Spot = [0, 0]
  let lookingAt: Spot = [0, 0]
  let [waiting, held] = [false, false]
  let leaving: { since: number; gone: () => void } | undefined
  let last = 0
  let cancel: (() => void) | undefined
  let ended = false

  function move(bean: Bean, seen: Seen, now: number): void {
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

  /** Every stroke of the machine as it is written now. */
  function eachStroke(see: ReturnType<typeof camera>, draw: (stroke: Stroke, ink: number) => void) {
    form.links.forEach(([from, to, width], k) => {
      const [a, b] = [beans[from]!, beans[to]!]
      if (written[k]! <= 0) return
      const stroke = {
        from: [a.x, a.y],
        to: [b.x, b.y],
        width: width * a.scale * a.near,
        bow: BEANS[from]!.bow,
        upto: written[k]!,
      } as const
      draw(stroke, inkAt(a.near) * 0.86)
    })
    if (posted <= 0) return
    for (const [bean, from, to, width] of form.posts?.(phi) ?? []) {
      const upto = unit(posted * 1.6 - BEANS[bean]!.delay * 0.6)
      if (upto === 0) continue
      const [a, b] = [see(from), see(to)]
      const stroke = {
        from: [a[0], a[1]],
        to: [b[0], b[1]],
        width: width * a[3] * a[2],
        bow: BEANS[bean]!.bow * 0.4,
        upto,
      } as const
      draw(stroke, inkAt(a[2]) * 0.86)
    }
  }

  function dryOff(now: number): void {
    const strokes: Dried[] = []
    eachStroke(camera(form, room.stage(), look), (stroke, ink) => strokes.push({ stroke, ink }))
    dried = strokes.length === 0 ? undefined : { since: now, strokes }
  }

  function take(next: Form, way: Way, from?: Spot): void {
    const now = room.now()
    dryOff(now)
    form = next
    written = new Float32Array(next.links.length)
    posted = 0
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

  const fill = (ink: number, trace: () => void): void => {
    room.surface.globalAlpha = ink
    room.surface.beginPath()
    trace()
    room.surface.fill()
  }

  function paintBean(bean: Bean, i: number, fade: number): void {
    const size = RADIUS * BEANS[i]!.size * bean.near * bean.scale
    fill(inkAt(bean.near) * BEANS[i]!.ink * fade, () =>
      BEAN_EDGES[i]!.forEach(([x, y], k) =>
        k === 0
          ? room.surface.moveTo(bean.x + x * size, bean.y + y * size)
          : room.surface.lineTo(bean.x + x * size, bean.y + y * size),
      ),
    )
  }

  function paint(now: number): void {
    const see = camera(form, room.stage(), look)
    const points = form.at(phi)
    beans.forEach((bean, i) => move(bean, bean.place ?? see(points[i]!), now))
    const { w, h } = room.whole()
    room.surface.clearRect(0, 0, w, h)
    room.surface.fillStyle = room.ink()
    const fadesAt = MACHINE_CLOCK.leave - MACHINE_CLOCK.leaveFade
    const fade =
      leaving === undefined
        ? 1
        : 1 - unit((now - leaving.since - fadesAt) / MACHINE_CLOCK.leaveFade)
    const draw = (stroke: Stroke, ink: number): void =>
      fill(ink * fade, () => traceStroke(room.surface, stroke))
    if (dried !== undefined) {
      const left = 1 - unit((now - dried.since) / MACHINE_CLOCK.fade)
      if (left > 0) for (const { stroke, ink } of dried.strokes) draw(stroke, ink * left)
      else dried = undefined
    }
    eachStroke(see, draw)
    beans.forEach((bean, i) => {
      if (bean.shown) paintBean(bean, i, fade)
    })
    room.surface.globalAlpha = 1
  }

  /** Writes on what is not written yet; true while there is some. */
  function write(dt: number): boolean {
    if (leaving !== undefined) return false
    let unfinished = false
    form.links.forEach(([from, to], k) => {
      if (written[k]! >= 1) return
      unfinished = true
      if (beans[from]!.there && beans[to]!.there)
        written[k] = unit(written[k]! + (dt * 1000) / MACHINE_CLOCK.stroke)
    })
    if (form.posts === undefined || posted >= 1) return unfinished
    if (beans.every(bean => bean.there)) posted = unit(posted + (dt * 1000) / MACHINE_CLOCK.posts)
    return true
  }

  function crank(dt: number): boolean {
    if (waiting) rate += (WAITING_RATE - rate) * Math.min(1, dt * 2.4)
    else if (!held) rate *= Math.exp(-dt * FRICTION)
    const tooth = Math.min(teeth, dt * TOOTH_RATE)
    teeth -= tooth
    phi += tooth + rate * dt
    const turning = waiting || held || teeth > 1e-3 || Math.abs(rate) > AT_REST
    if (!turning) rate = 0
    return turning
  }

  function turnHead(dt: number): boolean {
    const [x, y] = [lookingAt[0] - look[0], lookingAt[1] - look[1]]
    if (Math.abs(x) + Math.abs(y) <= 0.004) return false
    const u = Math.min(1, dt * RUN_UP)
    look = [look[0] + x * u, look[1] + y * u]
    return true
  }

  function tick(now: number): void {
    cancel = undefined
    if (ended) return
    const dt = Math.min(LONGEST_FRAME, (now - last) / 1000 || LONGEST_FRAME / 2)
    last = now
    while (plan.length > 0 && now >= plan[0]!.at) plan.shift()!.run()
    const moving = [crank(dt), turnHead(dt), write(dt)].includes(true)
    paint(now)
    if (leaving !== undefined && now - leaving.since > MACHINE_CLOCK.leave) {
      const { gone } = leaving
      stop()
      gone()
      return
    }
    const landing = beans.some(bean => !bean.there)
    if (moving || landing || dried !== undefined || plan.length > 0 || leaving !== undefined) wake()
  }

  function wake(): void {
    if (ended || cancel !== undefined) return
    if (last === 0 || room.now() - last > 200) last = room.now()
    cancel = room.frame(tick)
  }

  const later = (ms: number, run: () => void): void => {
    plan.push({ at: room.now() + ms, run })
    plan.sort((a, b) => a.at - b.at)
  }

  const machineAt = (index: number) => MACHINES[index % MACHINES.length]!

  function stand(index: number): void {
    const { form: next, pose } = machineAt(index)
    plan = []
    form = next
    ;[phi, rate, teeth] = [pose, 0, 0]
    written = new Float32Array(next.links.length).fill(1)
    posted = 1
    dried = undefined
    for (const bean of beans) Object.assign(bean, { start: 0, lasts: 1, shown: true, there: true })
    paint(room.now())
  }

  function stop(): void {
    ended = true
    plan = []
    cancel?.()
    cancel = undefined
  }

  return {
    open(mouth, index, still) {
      if (still) return stand(index)
      const { scatter, rankUp, join, order } = MACHINE_CLOCK
      plan = []
      take(scattered, scatter, mouth)
      later(scatter.until, () => take(ranks, rankUp))
      later(scatter.until + order, () => (rate = PUSH.order))
      later(scatter.until + rankUp.until, () => {
        const { form: next, pose } = machineAt(index)
        ;[phi, rate] = [pose - 4, 0]
        take(next, join)
      })
      later(scatter.until + rankUp.until + join.until, () => (rate = PUSH.open))
      wake()
    },
    turn(index, still) {
      if (still) return stand(index)
      const { toss, rejoin } = MACHINE_CLOCK
      plan = []
      rate = Math.max(rate, 0.8)
      take(scattered, toss)
      later(toss.until, () => {
        const { form: next, pose } = machineAt(index)
        ;[phi, rate] = [pose - 3.6, 0]
        take(next, rejoin)
      })
      later(toss.until + rejoin.until, () => (rate = PUSH.turn))
      wake()
    },
    tooth() {
      teeth += TOOTH
      wake()
    },
    wait(on) {
      if (waiting === on) return
      waiting = on
      wake()
    },
    look(at) {
      lookingAt = at
      wake()
    },
    drag(by) {
      phi += by * HAND
      rate = rate * 0.6 + by * HAND * 12
      wake()
    },
    hold(on) {
      held = on
      wake()
    },
    leave(places, gone) {
      if (leaving !== undefined || ended) return
      plan = []
      const { home } = MACHINE_CLOCK
      const still: Form = { ...form, links: [], posts: () => [] }
      take(still, home)
      if (places.length > 0)
        beans.forEach((bean, i) => {
          const [x, y] = places[i % places.length]!
          bean.place = [x, y, 1, 0.4]
        })
      leaving = { since: room.now(), gone }
      wake()
    },
    redraw() {
      if (!ended && cancel === undefined) paint(room.now())
    },
    stop,
  }
}
