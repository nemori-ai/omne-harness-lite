import { stepTurn, TURN_START, type NoTurn, type TurnEvent, type TurnState } from './app-turn.ts'
import type { Cut } from './batch.ts'
import type { DesktopHands } from './hands.ts'
import type { Holds } from './holds.ts'
import { Run, type Acted, type ActingPolicy, type Order, type StepMarks } from './run.ts'
import type { WaysOff } from './seat.ts'
import type { Timers } from './timers.ts'

export type NotActed = Readonly<{
  kind: 'not-acted'
  why:
    | 'held'
    | 'full'
    | 'look-first'
    | 'closed'
    | 'no-record'
    | 'halted'
    | 'locked'
    | 'with-person'
    | NoTurn
}>

const RECENT = 32
const no = (why: NotActed['why']): NotActed => ({ kind: 'not-acted', why })

export type At = Readonly<{ run: string; window: string }>
/** As much of it as is known. */
export type Somewhere = Readonly<{ run?: string | undefined; window?: string | undefined }>
export type Barred = 'locked' | 'with-person'

/** What a scope asked for, from the moment it came in: whatever stops the scope stops it, also before its first key. */
export class Call {
  readonly scope: string
  at: At | undefined
  private why: Cut | undefined
  private ends: (why: Cut) => void = () => {}

  constructor(scope: string) {
    this.scope = scope
  }
  get stopped(): 'locked' | 'with-person' | 'closed' | 'halted' | undefined {
    if (this.why === undefined) return undefined
    if (this.why === 'taken') return 'with-person'
    return this.why === 'locked' || this.why === 'closed' ? this.why : 'halted'
  }
  cut(why: Cut): void {
    if (this.why !== undefined) return
    this.why = why
    this.ends(why)
  }
  whenCut(ends: (why: Cut) => void): void {
    this.ends = ends
  }
}

export class Acting {
  private readonly hands: DesktopHands
  private readonly holds: Holds
  private readonly timers: Timers
  private readonly policy: ActingPolicy
  private readonly turns = new Map<string, TurnState>()
  private readonly waiting = new Map<number, (why: NoTurn | 'start') => void>()
  private readonly under = new Map<Call, Promise<void>>()
  private readonly barred: (at: Somewhere) => Barred | undefined
  private readonly asking = new Map<string, Order['look']>()
  private readonly off: WaysOff
  private readonly marks: StepMarks
  private readonly recent = new Map<string, Run>()
  private batches = 0

  constructor(
    deps: Readonly<{
      hands: DesktopHands
      holds: Holds
      timers: Timers
      policy: ActingPolicy
      barred: (at: Somewhere) => Barred | undefined
      off: WaysOff
      marks: StepMarks
    }>,
  ) {
    this.marks = deps.marks
    this.off = deps.off
    deps.hands.touched(({ batch, number, what }) => this.recent.get(batch)?.touched(number, what))
    this.barred = deps.barred
    this.hands = deps.hands
    this.holds = deps.holds
    this.timers = deps.timers
    this.policy = deps.policy
  }

  cut(which: (call: Call) => boolean, why: Cut) {
    const cut = [...this.under].filter(([call]) => which(call))
    for (const [call] of cut) call.cut(why)
    return {
      scopes: cut.map(([call]) => call.scope),
      over: Promise.all(cut.map(([, over]) => over)),
    }
  }

  async during<T>(scope: string, work: (call: Call) => Promise<T>): Promise<T> {
    const call = new Call(scope)
    let ended: () => void = () => {}
    this.under.set(call, new Promise<void>(resolve => (ended = resolve)))
    try {
      return await work(call)
    } finally {
      this.under.delete(call)
      ended()
    }
  }

  async act(order: Order, seenBefore: boolean, call: Call): Promise<Acted | NotActed> {
    call.at = { run: order.run, window: order.window }
    const stopped = () => this.barred(order) ?? call.stopped
    const before = stopped()
    if (before !== undefined) return no(before)
    const taken = await this.take(order, seenBefore)
    const meanwhile = stopped()
    if (meanwhile !== undefined) return no(meanwhile)
    if (taken !== undefined) return taken
    this.batches += 1
    const batch = this.batches
    const hadDialog = this.turns.get(order.run)?.dialog === order.scope
    const run = new Run(order, `b${String(batch)}`, {
      off: this.off,
      marks: this.marks,
      hadDialog,
      hands: this.hands,
      timers: this.timers,
      policy: this.policy,
    })
    call.whenCut(why => run.cut(why))
    const turn = await this.turn(order, batch, run)
    const waiting = stopped()
    if (turn !== undefined) return no(waiting ?? turn)
    const may = this.holds.may(order.window, order.scope)
    if (may !== 'yes' || waiting !== undefined) {
      this.turned(order.run, { kind: 'over', batch, dialog: false, keysTaken: true })
      return no(waiting ?? (may === 'yes' || may === 'not-kept' ? 'no-record' : may))
    }
    this.recall(run)
    return this.carryOut(order, batch, run)
  }
  private recall(run: Run): void {
    const over = [...this.recent.values()].filter(one => one.over)
    for (const old of over.slice(0, Math.max(0, over.length - RECENT))) this.recent.delete(old.name)
    this.recent.set(run.name, run)
  }
  /** What the hands know something by that is no batch of steps, so that it stops with the call it is done for. */
  named(call: Call): string {
    this.batches += 1
    const name = `o${String(this.batches)}`
    call.whenCut(() => void this.hands.halt(name).catch(() => undefined))
    return name
  }

  async alone<T>(app: string, call: Call, work: () => Promise<T>): Promise<T | NotActed> {
    this.batches += 1
    const batch = this.batches
    const none = await this.turn({ run: app, scope: call.scope }, batch, {
      get isCut() {
        return call.stopped !== undefined
      },
      cutsWaiting: then => call.whenCut(then),
    })
    const stopped = this.barred({ run: app }) ?? call.stopped
    try {
      return none !== undefined || stopped !== undefined ? no(stopped ?? none!) : await work()
    } finally {
      const dialog = this.turns.get(app)?.dialog === call.scope
      this.turned(app, { kind: 'over', batch, dialog, keysTaken: true })
    }
  }

  private async carryOut(order: Order, batch: number, run: Run): Promise<Acted> {
    const { window } = order
    this.holds.apply({ kind: 'begun', window })
    const acted = await run.all()
    const person =
      acted.stopped === 'person' ||
      acted.steps.some(step => step.end === 'refused' && step.why === 'person-using')
    // Where the person has been, things may be as nobody looked at them yet.
    const unsure = person || acted.steps.some(({ end }) => end === 'unknown')
    const how = run.lost ? 'lost' : unsure ? 'unsure' : 'sure'
    this.holds.apply({ kind: 'ended', window, how, now: this.timers.now() })
    const { dialog } = acted
    if (dialog) this.asking.set(order.run, order.look)
    else this.asking.delete(order.run)
    this.turned(order.run, { kind: 'over', batch, dialog, keysTaken: how === 'sure' })
    // The hands said that nothing more comes: `halt` was answered, or the program itself is gone.
    if (how !== 'sure') this.turned(order.run, { kind: 'up' })
    return acted
  }

  private async take(order: Order, seenBefore: boolean): Promise<NotActed | undefined> {
    const { window, scope } = order
    const before = this.holds.may(window, scope)
    if (before === 'held') return no('held')
    if (before === 'closed') {
      const now = this.timers.now()
      const effects = this.holds.apply({ kind: 'open', window, scope, now, pastTheLimit: false })
      const refused = effects.find(effect => effect.do === 'refuse')
      if (refused !== undefined) return no(refused.why === 'unread' ? 'no-record' : refused.why)
      if (seenBefore) this.holds.apply({ kind: 'looked', window })
    }
    if (this.holds.may(window, scope) === 'look-first') return no('look-first')
    return (await this.holds.kept(window, scope, this.policy.recordMs))
      ? undefined
      : no('no-record')
  }

  private async turn(
    order: Pick<Order, 'run' | 'scope'>,
    batch: number,
    run: Pick<Run, 'isCut' | 'cutsWaiting'>,
  ): Promise<NoTurn | undefined> {
    const { scope } = order
    for (const app of this.asking.keys()) await this.asksStill(app)
    if (run.isCut) return 'gone'
    const heldUp = [...this.turns].some(
      ([app, { dialog }]) => app !== order.run && dialog === scope,
    )
    const answer = new Promise<NoTurn | 'start'>(resolve => this.waiting.set(batch, resolve))
    const cancel = this.timers.after(this.policy.turnMs, () =>
      this.turned(order.run, { kind: 'waited-long', batch }),
    )
    run.cutsWaiting(() => this.turned(order.run, { kind: 'waited-long', batch }))
    this.turned(order.run, { kind: 'come', turn: { batch, scope }, heldUp })
    const why = await answer
    cancel()
    this.waiting.delete(batch)
    return why === 'start' ? undefined : why
  }
  /** A question may have been answered by the person, or whoever brought it up have let go of all it had there. */
  private async asksStill(app: string): Promise<void> {
    const scope = this.turns.get(app)?.dialog
    if (scope === undefined || scope === null) return void this.asking.delete(app)
    const has = this.holds.all.some(
      ([window, owner]) => owner === scope && window.startsWith(`${app}|`),
    )
    if (has && (await this.stands(app))) return
    this.asking.delete(app)
    if (this.turns.get(app)?.dialog === scope) this.turned(app, { kind: 'dialog-closed' })
  }
  private async stands(app: string): Promise<boolean> {
    const sight = await this.asking.get(app)?.()
    if (sight === undefined || sight === 'gone') return false
    if (sight === 'unread') return true
    return (
      sight.elements.some(({ role }) => role === 'sheet') ||
      sight.windows.some(({ asks }) => asks === true)
    )
  }
  private turned(app: string, event: TurnEvent): void {
    const { state, effects } = stepTurn(this.turns.get(app) ?? TURN_START, event)
    if (state.at === 'free' && state.dialog === null) this.turns.delete(app)
    else this.turns.set(app, state)
    for (const effect of effects)
      this.waiting.get(effect.batch)?.(effect.do === 'start' ? 'start' : effect.why)
  }
}
