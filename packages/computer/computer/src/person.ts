import { operable } from '@omne-harness/handover'
import type {
  Answer,
  HandedBack,
  LockAt,
  PersonDesktop,
  PersonHoldView,
  PersonWindow,
  Refusal,
  WindowSights,
} from '@omne-harness/computer-contract'
import type { DesktopEyes } from './eyes.ts'
import type { DesktopGuard } from './guard.ts'
import type { Keeper } from './keeper.ts'
import { hasClosed, keyOf, runOf, seenNow } from './seen-window.ts'
import type { Timers } from './timers.ts'
import { Watching } from './watching.ts'
import { WithPerson } from './with-person.ts'

type PersonDid = Answer<null>
type Refused = Extract<Answer<never>, { kind: 'refused' }>
type Parts = Readonly<{
  eyes: DesktopEyes
  guard: DesktopGuard
  timers: Timers
  keeper: Keeper
  /** Why this tenant is told and does nothing here; undefined where it may. */
  kept: (tenant: string) => Promise<Refused | undefined>
}>

const COMES_WITHIN_MS = 3_000
const given = <T>(value: T): Answer<T> => ({ kind: 'given', value })
const refused = (refusal: Refusal): Refused => ({ kind: 'refused', refusal })

function holdView(keeper: Keeper, window: string): PersonHoldView {
  const hold = keeper.sides.of(window)?.hold
  if (hold?.holder !== 'person') return { holder: 'agent', locked: hold?.locked ?? false }
  const { holder, locked, operating, token } = hold
  return { holder, locked, operating, asked: token !== null }
}

/** What the person sees and does of the windows of the agents, each by the name the holder has for it. */
export class PersonSide {
  private readonly eyes: DesktopEyes
  private readonly guard: DesktopGuard
  private readonly keeper: Keeper
  private readonly kept: Parts['kept']
  private readonly watching: Watching
  private readonly theirs: WithPerson
  private hears: () => void = () => {}
  private told = ''
  private readonly timers: Timers

  constructor({ eyes, guard, timers, keeper, kept }: Parts) {
    this.eyes = eyes
    this.timers = timers
    this.guard = guard
    this.keeper = keeper
    this.kept = kept
    this.watching = new Watching({
      eyes,
      timers,
      holdOf: window => holdView(keeper, window),
      closed: window => keeper.closed(window),
    })
    this.theirs = new WithPerson({
      eyes,
      timers,
      windows: () =>
        keeper.sides.windows.flatMap(([window, { hold }]) =>
          hold.holder === 'person' ? [window] : [],
        ),
      touched: window => keeper.sides.touched(window),
      closed: window => keeper.closed(window),
    })
    keeper.marks = { wanted: this.watching.wanted, tell: this.watching.step }
    keeper.onClosed = window => this.watching.closed(window)
    keeper.onChange = () => {
      this.watching.changed()
      this.theirs.changed()
      const standing = this.standing()
      if (standing === this.told) return
      this.told = standing
      this.hears()
    }
  }

  async take(tenant: string, window: string, returnAfterMs: number | null): Promise<PersonDid> {
    const kept = await this.personAt(tenant, window)
    if (kept !== undefined) return kept
    const pressedAt = this.timers.now()
    await this.keeper.take(window, returnAfterMs)
    return this.handed(window, pressedAt)
  }
  async lock(tenant: string, at: LockAt): Promise<PersonDid> {
    const kept = await this.personAt(tenant, 'window' in at ? at.window : undefined)
    if (kept !== undefined) return kept
    if ('window' in at) await this.keeper.sides.lock(at.window)
    else await this.keeper.apps.lock(at.app)
    return given(null)
  }
  async unlock(tenant: string, at: LockAt): Promise<PersonDid> {
    const kept = await this.personAt(tenant, 'window' in at ? at.window : undefined)
    if (kept !== undefined) return kept
    if ('app' in at) return (await this.keeper.apps.unlock(at.app), given(null))
    const pressedAt = this.timers.now()
    await this.keeper.sides.unlock(at.window)
    return this.handed(at.window, pressedAt)
  }
  async giveBack(
    tenant: string,
    window: string,
    did: HandedBack['did'],
  ): Promise<Answer<HandedBack | null>> {
    const kept = await this.personAt(tenant, window)
    if (kept !== undefined) return kept
    const reply = await this.keeper.sides.giveBack(window, did)
    return given(reply && { token: reply.token, did: reply.did })
  }
  /** Whether the call that waited on the card has its answer now; if not, its agent is told that the window came back. */
  async replied(
    tenant: string,
    { window, token, heard }: Readonly<{ window: string; token: string; heard: boolean }>,
  ): Promise<PersonDid> {
    const kept = await this.personAt(tenant, window)
    if (kept !== undefined) return kept
    this.keeper.sides.replied(window, token, heard)
    return given(null)
  }
  /** The windows of the agents, for the person to see and to take: also while everything is locked. */
  async windows(tenant: string): Promise<Answer<PersonDesktop>> {
    const kept = await this.kept(tenant)
    if (kept !== undefined) return kept
    const keys = this.keeper.windows()
    const apps = keys.length === 0 ? [] : await this.eyes.apps().catch(() => [])
    const names = new Map(apps.map(({ run, app }) => [run, app.name]))
    const titled = new Map<string, string>()
    const answered = new Set<string>()
    for (const run of new Set(keys.map(([window]) => runOf(window)))) {
      const all = await this.eyes.windows(run).catch(() => 'no-answer' as const)
      if (typeof all !== 'string' || all === 'gone') answered.add(run)
      if (typeof all === 'string') continue
      for (const window of all) titled.set(keyOf(run, window), window.title)
    }
    const closed = new Set<string>()
    for (const [window] of keys)
      if (
        !titled.has(window) &&
        answered.has(runOf(window)) &&
        (await hasClosed(this.eyes, window))
      )
        closed.add(window)
    for (const window of closed) this.keeper.closed(window)
    const windows = keys.flatMap(([window, scope]): PersonWindow[] => {
      if (closed.has(window)) return []
      const run = runOf(window)
      const title = titled.get(window)
      const app = { run, name: names.get(run) ?? '', locked: this.keeper.apps.has(run) }
      const [hold, busy] = [holdView(this.keeper, window), this.keeper.busy(window)]
      return [{ window, scope, app, title: title ?? '', busy, hold }]
    })
    return given({ locked: this.keeper.keptBy({}) === 'all', windows })
  }
  private standing(): string {
    const { keeper } = this
    const windows = keeper
      .windows()
      .map(([window, scope]) => [
        window,
        scope,
        keeper.busy(window),
        keeper.apps.has(runOf(window)),
        holdView(keeper, window),
      ])
    return JSON.stringify([keeper.keptBy({}), windows])
  }
  /** Hears whenever what `windows` answers may be another; the listener is the one who holds this desktop. */
  onChange(changed: () => void): void {
    this.hears = changed
  }
  async watch(tenant: string, window: string, pixels: number): Promise<Answer<number>> {
    const kept = await this.personAt(tenant, window)
    if (kept !== undefined) return kept
    const who = await this.watching.watch(window, pixels)
    if (typeof who === 'number') return given(who)
    if (who === 'unsure') return refused({ why: 'not-answering' })
    this.keeper.closed(window)
    return refused({ why: 'closed' })
  }
  async sights(tenant: string, who: number): Promise<Answer<WindowSights>> {
    return (await this.kept(tenant)) ?? given(await this.watching.sights(who))
  }
  async unwatch(tenant: string, who: number): Promise<PersonDid> {
    const kept = await this.kept(tenant)
    if (kept === undefined) this.watching.leave(who)
    return kept ?? given(null)
  }
  end(): void {
    this.theirs.end()
    this.watching.end()
  }
  private async personAt(tenant: string, window: string | undefined) {
    const kept = await this.kept(tenant)
    if (kept !== undefined) return kept
    const known = window === undefined || this.keeper.has(window)
    return known ? undefined : refused({ why: 'closed' })
  }
  /** Where the person is to work in it now, it comes before them; one that does not say anything is theirs all the same. */
  private async handed(window: string, pressedAt: number): Promise<PersonDid> {
    const side = this.keeper.sides.of(window)
    if (side === undefined || !operable(side.hold)) return given(null)
    const seen = await seenNow(this.eyes, window)
    if (seen === 'unsure') return given(null)
    const mayBeElsewhere = this.timers.now() - pressedAt > COMES_WITHIN_MS
    if (mayBeElsewhere) return given(null)
    const came =
      seen === 'gone' ? seen : await this.guard.present(seen.id).catch(() => 'not-shown' as const)
    if (came !== 'gone') return given(null)
    this.keeper.closed(window)
    return refused({ why: 'closed' })
  }
}
