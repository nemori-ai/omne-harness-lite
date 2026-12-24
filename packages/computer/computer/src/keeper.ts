import type { DesktopAccount } from './account.ts'
import { Acting, type Call, type Somewhere } from './acting.ts'
import { AppLocks, isAppLock } from './app-locks.ts'
import type { DesktopEyes, SeenWindow } from './eyes.ts'
import type { DesktopGuard } from './guard.ts'
import type { DesktopHands } from './hands.ts'
import { Holds } from './holds.ts'
import type { ActingPolicy } from './run.ts'
import { WaysOff } from './seat.ts'
import { Sides, type Heard, type KeptSide } from './sides.ts'
import { StopLocks } from './stop.ts'
import type { Timers } from './timers.ts'
import type { Handover, WordKind } from '@omne-harness/handover'

const REST_LOOK_MS = 60_000
/** Between two steps an agent thinks: it is not said each time that it stopped. */
const USED_MS = 3_000

export type KeeperPolicy = ActingPolicy &
  Readonly<{
    restMs: number
    releaseMs: number
  }>
export type Done = Readonly<{ name: string; what: 'everything' | 'app' | WordKind }>
export type TellDone = (scope: string, done: Done & Readonly<{ at: Somewhere }>) => Promise<Heard>
export type CloseCard = (scope: string, token: string) => Promise<boolean>

type Parts = Readonly<{
  hands: DesktopHands
  guard: DesktopGuard
  account: DesktopAccount
  tell: TellDone
  close: CloseCard
  viewed: () => readonly string[]
  viewerOf: (window: string) => string | undefined
  tenure: string
  timers: Timers
  policy: KeeperPolicy
}>
export type KeptBy = 'all' | 'app' | 'window' | 'with-person'

export const runOf = (window: string): string => window.slice(0, window.lastIndexOf('|'))
export const keyOf = (run: string, { number }: Pick<SeenWindow, 'number'>): string =>
  `${run}|${String(number)}`
/** A window as it is now. `unsure`: its application does not say, so nothing is known of it, and least of all that it closed. */
export async function seenNow(
  eyes: Pick<DesktopEyes, 'windows'>,
  window: string,
): Promise<SeenWindow | 'gone' | 'unsure'> {
  const run = runOf(window)
  const all = await eyes.windows(run).catch(() => 'no-answer' as const)
  if (all === 'no-answer' || all === 'withheld') return 'unsure'
  const seen = all === 'gone' ? undefined : all.find(one => keyOf(run, one) === window)
  return seen ?? 'gone'
}

export class Keeper {
  readonly holds: Holds
  readonly acting: Acting
  readonly sides: Sides
  readonly apps: AppLocks
  private readonly locks: StopLocks
  readonly off: WaysOff
  private readonly parts: Parts
  private readonly names = new Map<string, string>()
  private reading: Promise<boolean> | undefined
  private readonly leaving = new Set<() => void>()
  private resting = false
  private readonly using = new Map<string, () => void>()
  private over = false
  onChange: () => void = () => {}
  onClosed: (window: string) => void = () => {}
  /** How often the person stopped everything: what was seen before the last time is not known to be so still. */
  stops = 0

  constructor(parts: Parts) {
    const { hands, guard, account, tell, close, tenure, timers, policy } = parts
    this.parts = parts
    this.holds = new Holds(account, timers, () => this.changed())
    const { holds } = this
    const barred = (at: Somewhere) => {
      const by = this.keptBy(at)
      return by === undefined ? undefined : by === 'with-person' ? by : ('locked' as const)
    }
    this.off = new WaysOff(account, timers)
    this.acting = new Acting({ hands, holds, timers, policy, barred, off: this.off })
    const changed = () => this.changed()
    this.sides = new Sides({
      account,
      timers,
      tenure,
      changed,
      close,
      cut: window => {
        const taken = this.sides.of(window)?.hold.holder === 'person'
        const { over } = this.cut(({ at }) => at?.window === window, taken ? 'taken' : 'locked')
        holds.apply({ kind: 'unseen', windows: [window] })
        return over
      },
      ownerOf: window => this.ownerOf(window),
      tell: (scope, { name, what, window }) => tell(scope, { name, what, at: { window } }),
    })
    this.apps = new AppLocks({
      account,
      timers,
      tenure,
      changed: () => {
        this.widened()
        changed()
      },
      cut: run => {
        const { scopes, over } = this.cut(({ at }) => at?.run === run, 'locked')
        const mine = holds.all.filter(([window]) => runOf(window) === run)
        holds.apply({ kind: 'unseen', windows: mine.map(([window]) => window) })
        return { scopes: [...new Set([...scopes, ...mine.map(([, scope]) => scope)])], over }
      },
      tell: async (scope, run, name) =>
        (await tell(scope, { name, what: 'app', at: { run } })) !== 'not-told',
    })
    this.locks = new StopLocks({
      account,
      guard,
      timers,
      cut: () => {
        this.stops += 1
        const { scopes, over } = this.cut(() => true, 'locked')
        holds.apply({ kind: 'stopped' })
        return { scopes: [...new Set([...scopes, ...holds.all.map(([, scope]) => scope)])], over }
      },
      tell: async (scope, name) =>
        (await tell(scope, { name, what: 'everything', at: {} })) !== 'not-told',
      changed: () => this.widened(),
    })
    guard.listen(event => {
      if (this.over) return
      if (event.kind === 'lost') {
        // A batch between two steps would not notice, and go on where others may be by then.
        this.acting.cut(() => true, 'helper')
        holds.apply({ kind: 'helper-lost' })
      }
      void this.locks.heard(event)
    })
  }
  private cut(which: (call: Call) => boolean, why: 'locked' | 'taken') {
    return this.acting.cut(which, why)
  }

  keptBy({ run, window }: Somewhere): KeptBy | undefined {
    if (this.locks.may === 'locked') return 'all'
    if (run !== undefined && this.apps.has(run)) return 'app'
    const why = window === undefined ? undefined : this.sides.why(window)
    return why === 'locked' ? 'window' : why
  }
  turnOf(window: string): number {
    return this.sides.of(window)?.turn ?? 0
  }

  async begin(): Promise<boolean> {
    if (this.over) return false
    this.reading ??= this.read()
    return this.reading
  }
  private async read(): Promise<boolean> {
    const { account, guard, timers } = this.parts
    const kept = await account.read().catch(() => undefined)
    if (kept === undefined) {
      this.reading = undefined
      return false
    }
    const locks = Object.entries(kept.locks)
    this.holds.apply({ kind: 'read', rows: kept.windows, now: timers.now() })
    this.off.read(kept.ways)
    this.apps.read(Object.fromEntries(locks.filter(([lock]) => isAppLock(lock))))
    this.sides.read(kept.sides satisfies Readonly<Record<string, KeptSide>>)
    const all = locks.filter(([lock]) => !isAppLock(lock))
    this.locks.read(Object.fromEntries(all), await guard.boxed())
    this.widened()
    return true
  }
  private widened(): void {
    this.sides.widened(window => {
      const by = this.keptBy({ run: runOf(window) })
      return by === 'all' || by === 'app'
    })
  }

  end(): void {
    this.over = this.holds.over = this.locks.over = this.off.over = this.apps.over = true
    this.sides.end()
    this.acting.cut(() => true, 'helper')
    for (const stop of this.using.values()) stop()
  }

  private ownerOf(window: string): string | undefined {
    return this.holds.all.find(([one]) => one === window)?.[1] ?? this.parts.viewerOf(window)
  }
  has(window: string): boolean {
    return this.sides.of(window) !== undefined || this.ownerOf(window) !== undefined
  }
  windows(): readonly (readonly [string, string])[] {
    const held = this.holds.all.map(([window]) => window)
    const all = new Set([...held, ...this.sides.standing, ...this.parts.viewed()])
    return [...all].flatMap(window => {
      const scope = this.ownerOf(window)
      return scope === undefined ? [] : [[window, scope] as const]
    })
  }
  holdFor(window: string, scope: string): 'held' | 'full' | 'closed' | 'no-record' | undefined {
    if (this.holds.may(window, scope) === 'held') return 'held'
    const effects = this.holds.apply({ kind: 'open', window, scope, now: this.parts.timers.now() })
    const refused = effects.find(effect => effect.do === 'refuse')
    return refused && (refused.why === 'unread' ? 'no-record' : refused.why)
  }
  /** The window a scope gave to the person with this token, or that they gave back as the answer to it. */
  givenWith(scope: string, token: string): string | undefined {
    const has = ({ hold, reply }: Handover) =>
      reply?.token === token || (hold.holder === 'person' && hold.token === token)
    return this.sides.windows.find(([one, side]) => has(side) && this.ownerOf(one) === scope)?.[0]
  }
  used(window: string): void {
    const before = this.using.get(window)
    before?.()
    const over = () => {
      this.using.delete(window)
      this.onChange()
    }
    this.using.set(window, this.parts.timers.after(USED_MS, over))
    if (before === undefined) this.onChange()
  }
  busy(window: string): boolean {
    return this.using.has(window)
  }
  named(run: string, app: string): void {
    this.names.set(run, app)
  }

  closed(window: string): void {
    this.sides.closed(window)
    this.holds.apply({ kind: 'closed', window })
    this.onClosed(window)
  }

  async release(scope: string, replaced: () => Promise<boolean>): Promise<boolean> {
    const { over } = this.acting.cut(call => call.scope === scope, 'closed')
    if (!(await this.begin())) return false
    const { timers, policy } = this.parts
    // What it asked for may hold no window yet, such as an application that is being started.
    const quiet = new Promise<boolean>(done => {
      const late = timers.after(policy.releaseMs, () => done(false))
      void over.then(() => (late(), done(true)))
    })
    for (const [window, owner] of this.holds.all) if (owner === scope) this.sides.left(window)
    const replaces = this.replaces(scope, replaced)
    this.leaving.add(replaces)
    const left = await this.holds.left(scope, policy.releaseMs)
    this.leaving.delete(replaces)
    return left && quiet
  }
  /** What a helper of before may still do is known only by taking its place, and it may fall while the scope leaves. */
  private replaces(scope: string, replaced: () => Promise<boolean>): () => void {
    let asked = false
    return () => {
      if (asked || !this.holds.orphan) return
      if (!this.holds.all.some(([, owner]) => owner === scope)) return
      asked = true
      void replaced()
        .catch(() => false)
        .then(ready => {
          asked = !ready
          if (ready) this.holds.apply({ kind: 'orphan-gone' })
        })
    }
  }

  private changed(): void {
    const { guard, timers, policy } = this.parts
    this.onChange()
    for (const replaces of this.leaving) replaces()
    const { all } = this.holds
    const runs = new Set(all.map(([window]) => runOf(window)))
    for (const run of this.names.keys()) if (!runs.has(run)) this.names.delete(run)
    guard.shows({ windows: all.length, apps: [...new Set(this.names.values())] })
    if (this.resting || all.length === 0) return
    this.resting = true
    timers.after(REST_LOOK_MS, () => {
      this.resting = false
      const theirs = this.sides.windows.filter(([, { hold }]) => hold.holder === 'person')
      const but = theirs.map(([window]) => window)
      this.holds.apply({ kind: 'idle', before: timers.now() - policy.restMs, but })
    })
  }
}
