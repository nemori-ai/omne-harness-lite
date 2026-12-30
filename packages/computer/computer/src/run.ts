import {
  spotsOf,
  type ActStep,
  type AgentStep,
  type Called,
  type Proof,
  type StepRefusal,
  type StepReport,
} from '@omne-harness/computer-contract'
import {
  batchOf,
  stepBatch,
  type BatchEvent,
  type Cut,
  type Ending,
  type Outcome,
  type StepNeed,
} from './batch.ts'
import { openBeside } from './beside.ts'
import { aimed, isCalled } from './calling.ts'
import { difference, proofOf, wentTo, type Difference, type Rested, type Sight } from './changes.ts'
import type { SeenElement } from './eyes.ts'
import {
  HandsLost,
  type DesktopHands,
  type HandAnswer,
  type HandRefusal,
  type HandSpot,
  type StepPlace,
} from './hands.ts'
import { byOf, WAKING, type By, type Tried, type WaysOff } from './seat.ts'
import type { Timers } from './timers.ts'
import { says, Stillness, type Glance, type WaitStep } from './waiting.ts'
import { WRITABLE, wayOf, type Way } from './ways.ts'

export type ActingPolicy = Readonly<{
  turnMs: number
  batchMs: number
  recordMs: number
  /** How long an application is given to do something of its own accord before nothing of the kind is seen. */
  settleMs: number
}>
export const DEFAULT_ACTING_POLICY: ActingPolicy = {
  turnMs: 15_000,
  batchMs: 90_000,
  recordMs: 5_000,
  settleMs: 600,
}

export type Order = Readonly<{
  app: Tried
  scope: string
  run: string
  window: string
  id: string
  steps: readonly ActStep[]
  /** What each step touches, by the names the eyes gave; undefined for what is not of this window. */
  spots: readonly (readonly (HandSpot | Called | undefined)[])[]
  look: () => Promise<Sight | 'gone' | 'unread'>
  rested: Rested
  glance: () => Promise<Glance>
}>

export type Acted = Readonly<{
  kind: 'acted'
  steps: readonly StepReport[]
  stopped: Ending
  seen: Difference | null
  dialog: boolean
  found: ReadonlyMap<number, readonly SeenElement[]>
  went: ReadonlyMap<number, SeenElement>
}>
const HARMLESS = { onUnseen: true, unseenIsFine: true }
const COUNTS = { onUnseen: false, unseenIsFine: false }
const NEEDS: Readonly<Record<ActStep['do'], StepNeed>> = {
  fill: HARMLESS,
  set: HARMLESS,
  select: HARMLESS,
  scroll: HARMLESS,
  window: HARMLESS,
  hover: HARMLESS,
  pick: { onUnseen: true, unseenIsFine: false },
  click: COUNTS,
  press: COUNTS,
  menu: COUNTS,
  action: COUNTS,
  drag: COUNTS,
  wait: { ...HARMLESS, unseenIsFine: true, looks: true },
}
const NOTHING_IS_LOST: ReadonlySet<string> = new Set([
  'tab',
  'escape',
  'left',
  'right',
  'up',
  'down',
  'home',
  'end',
])
const onlyMoves = (step: ActStep): boolean =>
  step.do === 'press' && NOTHING_IS_LOST.has(step.key) && step.held.every(held => held === 'shift')
const needOf = (step: ActStep): StepNeed => ({
  ...(onlyMoves(step) ? { ...HARMLESS, moves: true } : NEEDS[step.do]),
  ...(spotsOf(step).length > 0 && { aims: true }),
  ...(step.do === 'hover' && Array.isArray(step.on) && { points: true }),
})
const REFUSED: Readonly<Record<Exclude<HandRefusal, 'halted' | 'locked'>, StepRefusal>> = {
  gone: 'closed',
  stale: 'stale',
  'no-such-key': 'no-such-key',
  'person-using': 'person-using',
  'not-the-key-window': 'no-quiet-way',
  withheld: 'withheld',
  'no-answer': 'not-answering',
  disabled: 'disabled',
  unfit: 'unfit',
  'touches-person': 'touches-person',
  secret: 'secret',
  'for-the-person': 'for-the-person',
  'out-of-view': 'out-of-view',
  'opens-menu': 'opens-menu',
  'one-at-a-time': 'one-at-a-time',
  'only-by-hand': 'only-by-hand',
  'no-such-choice': 'no-such-choice',
}
const refusedBy = ({ why, has, more }: Extract<HandAnswer, { kind: 'refused' }>): StepReport => ({
  end: 'refused',
  why: REFUSED[why as keyof typeof REFUSED],
  ...(has && { has }),
  ...(more === undefined || more === 0 ? {} : { more }),
})
const LOOK_EVERY_MS = 100
const AWAITED_EVERY_MS = 200
const STILL_MS = 800
const COMES_WITHIN_MS = 3_000

export type StepMarks = Readonly<{
  wanted: (window: string) => boolean
  tell: (window: string, step: AgentStep) => void
}>

type Tools = Readonly<{
  marks: StepMarks
  off: WaysOff
  hands: DesktopHands
  timers: Timers
  policy: ActingPolicy
  hadDialog: boolean
}>

export class Run {
  readonly scope: string
  readonly name: string
  private readonly found = new Map<number, readonly SeenElement[]>()
  private readonly went = new Map<number, SeenElement>()
  lost = false
  isCut = false
  private readonly order: Order
  private readonly tools: Tools
  private state
  private readonly reports: StepReport[] = []
  private readonly by: By[] = []
  private halting: Promise<void> | undefined
  private onCut: () => void = () => {}
  private sight: Sight | undefined
  private first: Sight | undefined
  private restless: ReadonlySet<string> = new Set()
  private shifting = false
  private unseen: StepRefusal = 'not-answering'
  private place: StepPlace | undefined

  constructor(order: Order, name: string, tools: Tools) {
    this.order = order
    this.scope = order.scope
    this.name = name
    this.tools = tools
    this.state = batchOf(order.steps.map(needOf))
  }

  get over(): boolean {
    return this.state.over
  }
  cutsWaiting(then: () => void): void {
    this.onCut = then
  }
  cut(why: Cut): void {
    this.isCut = true
    this.onCut()
    if (this.apply({ kind: 'cut', why }).some(effect => effect.do === 'halt'))
      this.halting = this.tools.hands.halt(this.name).catch(() => undefined)
  }
  /** Nothing is looked at once the person stopped it, nor asked of a helper that took the answers with it. */
  private async look(): Promise<Sight | 'gone' | 'unread'> {
    const { cut } = this.state
    const kept = cut === 'locked' || cut === 'taken' || cut === 'helper'
    return this.lost || kept ? 'unread' : this.order.look()
  }
  touched(number: number, what: string): void {
    const { off } = this.tools
    if (what === 'woken') return off.touched(this.order.app, { cell: WAKING }, what)
    const by: By | undefined = what === 'woken late' ? { cell: WAKING } : this.by[number]
    if (by !== undefined) off.touched(this.order.app, by, what)
    this.cut('seat')
  }
  private apply(event: BatchEvent) {
    const { state, effects } = stepBatch(this.state, event)
    this.state = state
    return effects
  }

  async all(): Promise<Acted> {
    const cancel = this.tools.timers.after(this.tools.policy.batchMs, () => this.cut('overdue'))
    try {
      await this.settle()
      const stopped = await this.steps()
      await this.halting
      const after = await this.look()
      if (typeof after === 'object') this.sight = after
      const seen =
        this.first === undefined || typeof after === 'string' ? null : difference(this.first, after)
      const dialog = after !== 'gone' && this.sight !== undefined && this.asks(this.sight)
      return {
        kind: 'acted',
        steps: this.told(),
        stopped,
        seen,
        dialog,
        found: this.found,
        went: this.went,
      }
    } finally {
      cancel()
    }
  }
  /** A question in this window, or in one that came up under this batch; one that was there before is not of its making. */
  private asks({ elements, windows }: Sight): boolean {
    const before = new Set(this.first?.windows.map(({ id }) => id))
    const { hadDialog } = this.tools
    return (
      elements.some(({ role }) => role === 'sheet') ||
      windows.some(({ id, asks }) => asks === true && (hadDialog || !before.has(id)))
    )
  }
  /** Looks twice: what changes in between changes by itself, like a clock, and is no answer to anything we do. */
  private async settle(): Promise<void> {
    const once = await this.look()
    await this.pause(LOOK_EVERY_MS)
    const again = await this.look()
    if (typeof again === 'string') {
      if (again === 'gone') this.unseen = 'closed'
      return
    }
    this.first = this.sight = again
    if (typeof once === 'string') return
    const { changed, appeared, gone } = difference(once, again)
    this.restless = new Set([...changed, ...appeared].map(({ id }) => id))
    this.shifting = appeared.length + gone.length > 0
  }
  private pause(ms: number): Promise<void> {
    return new Promise(done => void this.tools.timers.after(ms, done))
  }
  private told(): readonly StepReport[] {
    return this.order.steps.map((_, at) => this.reports[at] ?? { end: 'not-done' })
  }

  private async steps(): Promise<Ending> {
    let effects = this.state.over ? [] : this.apply({ kind: 'begin' })
    if (this.state.over && effects.length === 0) return this.state.cut
    for (;;) {
      const end = effects.find(effect => effect.do === 'end')
      if (end !== undefined) return end.why
      const ask = effects.find(effect => effect.do === 'ask')
      if (ask === undefined) return this.state.cut
      const report = await this.step(ask.step)
      this.reports[ask.step] = report
      this.mark(ask.step, report.end)
      if (report.end === 'not-done') return this.state.cut
      effects = this.apply({
        kind: 'answered',
        step: ask.step,
        outcome: report.end satisfies Outcome,
      })
    }
  }

  private mark(number: number, end: StepReport['end'] | 'going'): void {
    if (this.place === undefined || end === 'refused' || end === 'not-done') return
    const [x, y] = this.place
    const { window, steps } = this.order
    this.tools.marks.tell(window, { step: steps[number]!.do, at: { x, y }, end })
  }
  private step(number: number): Promise<StepReport> {
    const step = this.order.steps[number]!
    return step.do === 'wait' ? this.waits(step) : this.does(number, step)
  }
  private async does(number: number, step: Exclude<ActStep, WaitStep>): Promise<StepReport> {
    const report = await this.tried(number, step)
    if (report.end !== 'refused' || this.sight === undefined) return report
    const { elements } = this.sight
    const [on] = this.order.spots[number]!
    const element = isCalled(on)
      ? this.found.get(number)?.[0]
      : elements.find(({ id }) => on !== undefined && 'element' in on && id === on.element)
    const open = openBeside(step, report.why, element, elements, this.tools.off, this.order.app)
    return open === undefined ? report : { ...report, open }
  }
  private async tried(number: number, step: Exclude<ActStep, WaitStep>): Promise<StepReport> {
    this.place = undefined
    const spots = await this.spotsNow(number)
    if ('end' in spots) return spots
    const before = this.sight
    if (before === undefined) return { end: 'refused', why: this.unseen }
    const way = wayOf(step, spots, before.elements)
    if (typeof way === 'string') return { end: 'refused', why: way }
    const by = byOf(way, before.elements)
    const off = this.tools.off.refuses(this.order.app, by)
    if (off !== undefined) return { end: 'refused', why: off }
    this.order.rested.begins(before, way.step.do === 'hover')
    this.by[number] = by
    const answer = await this.sent(number, way)
    this.place = 'at' in answer ? answer.at : undefined
    this.mark(number, 'going')
    if (answer.kind === 'sent') return this.came(number, before, way, answer.kept)
    if (answer.kind === 'already') return { end: 'done', proof: 'already' }
    if (answer.why === 'locked') this.cut('locked')
    if (answer.kind === 'broken-off') {
      if (answer.why === 'person-using') this.cut('person')
      return { end: 'unknown' }
    }
    return answer.why === 'halted' || answer.why === 'locked'
      ? { end: 'not-done' }
      : refusedBy(answer)
  }

  private async spotsNow(number: number): Promise<readonly (HandSpot | undefined)[] | StepReport> {
    const spots = this.order.spots[number]!
    if (!spots.some(isCalled)) return spots as readonly HandSpot[]
    const end = this.tools.timers.now() + COMES_WITHIN_MS
    for (;;) {
      const now = await this.look()
      if (this.state.cut !== null) return { end: 'not-done' }
      if (now === 'gone') return { end: 'refused', why: 'closed' }
      if (typeof now === 'object') {
        this.sight = now
        const aim = aimed(spots, now.elements, this.order.steps[number]!.do)
        this.found.set(number, aim.those)
        if (aim.kind === 'several') return { end: 'refused', why: 'several' }
        if (aim.kind === 'at') return aim.spots
      }
      if (this.tools.timers.now() >= end) return { end: 'refused', why: 'not-there' }
      await this.pause(AWAITED_EVERY_MS)
    }
  }

  private async waits({ until, text, seconds }: WaitStep): Promise<StepReport> {
    const { timers } = this.tools
    const end = timers.now() + seconds * 1_000
    const stillness = new Stillness(this.restless)
    for (;;) {
      const [sight, glance] = [
        await this.look(),
        until === 'still' ? await this.order.glance() : [],
      ]
      if (this.state.cut !== null) return { end: 'not-done' }
      if (sight === 'gone') return { end: 'refused', why: 'closed' }
      if (typeof sight === 'object') {
        this.sight = sight
        const isSo =
          until === 'still'
            ? stillness.lasts(sight, glance, timers.now()) >= STILL_MS
            : says(sight, text!) === (until === 'appears')
        if (isSo) return { end: 'done', proof: 'awaited' }
      }
      if (timers.now() >= end) return { end: 'refused', why: 'not-in-time' }
      await this.pause(AWAITED_EVERY_MS)
    }
  }

  private async sent(number: number, way: Way): Promise<HandAnswer> {
    const { id: window } = this.order
    const marks = this.tools.marks.wanted(this.order.window) && { marks: true as const }
    const isAsleep = 'turn' in way.step && this.tools.off.off(this.order.app, WAKING)
    try {
      return await this.tools.hands.act({
        window,
        batch: this.name,
        number,
        step: isAsleep ? { ...way.step, asleep: true } : way.step,
        ...marks,
      })
    } catch (error) {
      this.lost = error instanceof HandsLost && error.gone
      // One that only did not answer in time may still do it: it is stopped before anybody else has the window.
      if (!this.lost) await this.tools.hands.halt(this.name).catch(() => void (this.lost = true))
      return { kind: 'broken-off', why: null }
    }
  }

  private async came(number: number, before: Sight, way: Way, kept: boolean): Promise<StepReport> {
    if (!kept) {
      const proof = await this.proof(number, before, way)
      return proof === null ? { end: 'sent' } : { end: 'done', proof }
    }
    const after = await this.look()
    if (typeof after === 'object') this.sight = after
    return { end: 'done', proof: way.step.do === 'type' ? 'typed' : 'itself' }
  }

  private goesOn(number: number, before: Sight): boolean {
    const step = this.order.steps[number]!
    const now = this.sight && wentTo(before, this.sight)
    if (now === undefined || (step.do !== 'press' && step.do !== 'click')) return false
    if (step.do === 'click' && !WRITABLE.has(now.role)) return false
    this.went.set(number, now)
    return true
  }
  private brought(before: Sight, after: Sight): Difference {
    const seen = difference(before, after)
    const steady = (one: Readonly<{ id: string }>) => !this.restless.has(one.id)
    const whole = before.complete && after.complete && !this.shifting
    return {
      ...seen,
      changed: seen.changed.filter(steady),
      appeared: whole ? seen.appeared.filter(steady) : [],
      gone: whole ? this.order.rested.without(seen.gone) : [],
    }
  }
  private async proof(number: number, before: Sight, way: Way): Promise<Proof | null> {
    const isMove = onlyMoves(this.order.steps[number]!)
    const until = this.tools.timers.now() + this.tools.policy.settleMs
    for (;;) {
      await this.pause(LOOK_EVERY_MS)
      const after = await this.look()
      if (after === 'gone') return 'window'
      const isOver = this.tools.timers.now() >= until
      if (after !== 'unread') {
        this.sight = after
        const seen = this.brought(before, after)
        const proof =
          way.proves === 'kept' ? null : proofOf(seen, way.at, way.proves === 'elsewhere')
        if (proof !== null) return proof
        if ((isMove || isOver) && this.goesOn(number, before)) return 'keyboard'
      }
      if (isOver) return null
    }
  }
}
