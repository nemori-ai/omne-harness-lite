import { fly, handful, sendOff, unit, type Way } from './flight.ts'
import { camera, type Box, type Spot } from './ink-shapes.ts'
import { MACHINES, ranks, scattered, type Form } from './machines.ts'
import { createWriting, type Surface } from './writing.ts'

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
const LONGEST_FRAME = 0.04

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
  tooth(): void
  wait(waiting: boolean): void
  look(at: Spot): void
  drag(by: number): void
  hold(held: boolean): void
  leave(places: readonly Spot[], gone: () => void): void
  redraw(): void
  stop(): void
}

function createCrank() {
  const crank = { phi: 0, rate: 0, teeth: 0, waiting: false, held: false }
  return Object.assign(crank, {
    set(phi: number, rate = 0): void {
      Object.assign(crank, { phi, rate })
    },
    run(dt: number): boolean {
      if (crank.waiting) crank.rate += (WAITING_RATE - crank.rate) * Math.min(1, dt * 2.4)
      else if (!crank.held) crank.rate *= Math.exp(-dt * FRICTION)
      const tooth = Math.min(crank.teeth, dt * TOOTH_RATE)
      crank.teeth -= tooth
      crank.phi += tooth + crank.rate * dt
      const turning =
        crank.waiting || crank.held || crank.teeth > 1e-3 || Math.abs(crank.rate) > AT_REST
      if (!turning) crank.rate = 0
      return turning
    },
  })
}

function createHead() {
  const head = { at: [0, 0] as Spot, to: [0, 0] as Spot }
  return Object.assign(head, {
    run(dt: number): boolean {
      const [x, y] = [head.to[0] - head.at[0], head.to[1] - head.at[1]]
      if (Math.abs(x) + Math.abs(y) <= 0.004) return false
      const u = Math.min(1, dt * RUN_UP)
      head.at = [head.at[0] + x * u, head.at[1] + y * u]
      return true
    },
  })
}

function createPlan(now: () => number) {
  let steps: { at: number; run: () => void }[] = []
  return {
    later(ms: number, run: () => void): void {
      steps.push({ at: now() + ms, run })
      steps.sort((a, b) => a.at - b.at)
    },
    clear(): void {
      steps = []
    },
    runDue(at: number): void {
      while (steps.length > 0 && at >= steps[0]!.at) steps.shift()!.run()
    },
    waits: () => steps.length > 0,
  }
}

const machineAt = (index: number) => MACHINES[index % MACHINES.length]!

/** The machine on the login gate: it asks for a frame only while something moves, and for none at rest. */
export function createMachine(room: MachineRoom): Machine {
  const beans = handful()
  const paper = createWriting(room.surface, beans, MACHINE_CLOCK)
  const crank = createCrank()
  const head = createHead()
  const plan = createPlan(room.now)
  const { later } = plan
  let leaving: { since: number; gone: () => void } | undefined
  let last = 0
  let cancel: (() => void) | undefined
  let ended = false

  const see = () => camera(paper.form(), room.stage(), head.at)

  function take(next: Form, way: Way, from?: Spot): void {
    const now = room.now()
    paper.take(next, see(), crank.phi, now)
    sendOff(beans, way, now, from)
  }

  function paint(now: number): void {
    const seen = see()
    const points = paper.form().at(crank.phi)
    beans.forEach((bean, i) => fly(bean, bean.place ?? seen(points[i]!), now))
    const { w, h } = room.whole()
    room.surface.clearRect(0, 0, w, h)
    room.surface.fillStyle = room.ink()
    const fadesAt = MACHINE_CLOCK.leave - MACHINE_CLOCK.leaveFade
    const gone =
      leaving === undefined ? 0 : unit((now - leaving.since - fadesAt) / MACHINE_CLOCK.leaveFade)
    paper.paint(seen, crank.phi, now, 1 - gone)
  }

  function tick(now: number): void {
    cancel = undefined
    if (ended) return
    const dt = Math.min(LONGEST_FRAME, (now - last) / 1000 || LONGEST_FRAME / 2)
    last = now
    plan.runDue(now)
    const writing = leaving === undefined && paper.write(dt * 1000)
    const moving = [crank.run(dt), head.run(dt), writing].includes(true)
    paint(now)
    if (leaving !== undefined && now - leaving.since > MACHINE_CLOCK.leave) {
      const { gone } = leaving
      stop()
      gone()
      return
    }
    const landing = beans.some(bean => !bean.there)
    if (moving || landing || paper.drying() || plan.waits() || leaving !== undefined) wake()
  }

  function wake(): void {
    if (ended || cancel !== undefined) return
    if (last === 0 || room.now() - last > 200) last = room.now()
    cancel = room.frame(tick)
  }

  /** The beans join into a machine, which comes round to its best side as they land and is then pushed on. */
  function joinInto(
    index: number,
    after: number,
    way: Way & Readonly<{ until: number }>,
    before: number,
    push: number,
  ): void {
    later(after, () => {
      const { form, pose } = machineAt(index)
      crank.set(pose - before)
      take(form, way)
    })
    later(after + way.until, () => (crank.rate = push))
  }

  function stand(index: number): void {
    const { form, pose } = machineAt(index)
    plan.clear()
    crank.set(pose)
    crank.teeth = 0
    paper.stand(form)
    for (const bean of beans) Object.assign(bean, { start: 0, lasts: 1, shown: true, there: true })
    paint(room.now())
  }

  function stop(): void {
    ended = true
    plan.clear()
    cancel?.()
    cancel = undefined
  }

  return {
    open(mouth, index, still) {
      if (still) return stand(index)
      const { scatter, rankUp, join, order } = MACHINE_CLOCK
      plan.clear()
      take(scattered, scatter, mouth)
      later(scatter.until, () => take(ranks, rankUp))
      later(scatter.until + order, () => (crank.rate = PUSH.order))
      joinInto(index, scatter.until + rankUp.until, join, 4, PUSH.open)
      wake()
    },
    turn(index, still) {
      if (still) return stand(index)
      const { toss, rejoin } = MACHINE_CLOCK
      plan.clear()
      crank.rate = Math.max(crank.rate, 0.8)
      take(scattered, toss)
      joinInto(index, toss.until, rejoin, 3.6, PUSH.turn)
      wake()
    },
    tooth() {
      crank.teeth += TOOTH
      wake()
    },
    wait(on) {
      if (crank.waiting === on) return
      crank.waiting = on
      wake()
    },
    look(at) {
      head.to = at
      wake()
    },
    drag(by) {
      crank.set(crank.phi + by * HAND, crank.rate * 0.6 + by * HAND * 12)
      wake()
    },
    hold(on) {
      crank.held = on
      wake()
    },
    leave(places, gone) {
      if (leaving !== undefined || ended) return
      plan.clear()
      take({ ...paper.form(), links: [], posts: () => [] }, MACHINE_CLOCK.home)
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
