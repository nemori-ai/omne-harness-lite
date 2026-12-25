import {
  spotsOf,
  type ActReport,
  type ActStep,
  type Allowed,
  type Answer,
  type DesktopStanding,
  type AppIdentity,
  type AppInfo,
  type AppPlace,
  type Denied,
  type DesktopScreen,
  type ElementInfo,
  type ElementRef,
  type Found,
  type GivenWindow,
  type KeepOutView,
  type Launch,
  type ListChange,
  type Permission,
  type ReadPart,
  type Reading,
  type Refusal,
  type ScreenPart,
  type ScreenPicture,
  type Spot,
  type WayOff,
  type WindowBrief,
  type WindowFrame,
  type WindowNames,
  type WindowRef,
} from '@omne-harness/computer-contract'
import type { DesktopAccount } from './account.ts'
import type { Call, NotActed, Somewhere } from './acting.ts'
import type { Heard } from './sides.ts'
import type { Difference, Sight } from './changes.ts'
import type { DesktopEyes, Look, NotStarted, Picture, PictureKept, SeenWindow } from './eyes.ts'
import type { DesktopHands, HandSpot } from './hands.ts'
import type { DesktopGuard } from './guard.ts'
import { Keeper, type CloseCard, type Done } from './keeper.ts'
import { keyOf } from './seen-window.ts'
import { PersonSide } from './person.ts'
import { runsWhenOpened } from './files.ts'
import { keepOutView, letInBy, listFor } from './list.ts'
import { judgeApp, type Exclusion } from './rules.ts'
import { DEFAULT_ACTING_POLICY, type ActingPolicy } from './run.ts'
import { systemTimers, type Timers } from './timers.ts'
import {
  identityOf,
  infoOf,
  named,
  readingOf,
  worthTelling,
  plain,
  wordsOf,
  structureLine,
  type Known,
  type Seen,
} from './telling.ts'
import { pictureOfScreen } from './whole-screen.ts'

export type DesktopPolicy = Readonly<{
  startWaitMs: number
  outline: number
  matches: number
  readChars: number
  frameLongSide: number
  windows: number
  changes: number
  restMs: number
  releaseMs: number
  fileMs: number
  /** For what is told of an application before a person is asked about it: whoever asks waits 2 seconds in all. */
  aheadMs: number
  acting: ActingPolicy
}>

export const DEFAULT_DESKTOP_POLICY: DesktopPolicy = {
  startWaitMs: 20_000,
  outline: 60,
  matches: 30,
  readChars: 12_000,
  frameLongSide: 1568,
  windows: 16,
  changes: 30,
  restMs: 10 * 60_000,
  releaseMs: 8_000,
  fileMs: 8_000,
  aheadMs: 1_200,
  acting: DEFAULT_ACTING_POLICY,
}

/** `windows`: those it is about, by the references this agent has for them; never the name an application chose. */
export type AgentWord = Done & Readonly<{ windows: readonly WindowRef[] }>
export type TellAgent = (scope: string, word: AgentWord) => Promise<Heard>

export type TenantSays = Readonly<{
  changes(tenant: string): Promise<readonly ListChange[] | undefined>
  denied(tenant: string): Promise<readonly Denied[] | undefined>
}>

export type DesktopOptions = Readonly<{
  eyes: DesktopEyes
  hands: DesktopHands
  guard: DesktopGuard
  account: DesktopAccount
  tell: TellAgent
  close: CloseCard
  timers?: Timers
  owner: () => Promise<string | undefined>
  given: readonly Exclusion[]
  /** What the tenant says of it, read anew each time; undefined: it cannot be read, and then nothing is looked at. */
  tenant: TenantSays
  now: () => string
  mark: string
  policy?: Partial<DesktopPolicy>
}>

type Of = Readonly<{ run: string; app: string }>
type Held = Of & {
  readonly ref: WindowRef
  readonly id: string
  readonly key: string
  look: number
  stops: number
  turn: number
  picture?: Picture
}
type ActInput = Readonly<{
  allowed: Allowed
  window: WindowRef
  steps: readonly ActStep[]
  look: boolean
}>
type OpenInput = Readonly<{ allowed: Allowed; window: WindowRef | null; file?: string }>
type Asked = Readonly<{ run?: string; key?: string; ref?: WindowRef | undefined }>
type Place = Readonly<{ known: Known; held: Held }>
type Refused = Extract<Answer<never>, { kind: 'refused' }>

type Taken = Readonly<{
  run: string
  launch: Launch | null
  file?: string
  window?: SeenWindow
}>

const given = <T>(value: T): Answer<T> => ({ kind: 'given', value })
const refused = (refusal: Refusal): Refused => ({
  kind: 'refused',
  refusal,
})

export class Desktop {
  private readonly eyes: DesktopEyes
  private readonly options: DesktopOptions
  private readonly policy: DesktopPolicy
  private readonly timers: Timers
  private readonly scopes = new Map<string, Map<WindowRef, Held>>()
  private readonly looks = new Map<
    WindowRef,
    Readonly<{ text: string; what: string; look: number; reading: Reading }>
  >()
  private readonly keeper: Keeper
  readonly person: PersonSide
  private minted = 0

  constructor(options: DesktopOptions) {
    this.options = options
    this.eyes = options.eyes
    this.policy = { ...DEFAULT_DESKTOP_POLICY, ...options.policy }
    const { hands, guard, account, tell, close, mark: tenure, timers = systemTimers } = options
    this.timers = timers
    const { acting, restMs, releaseMs } = this.policy
    const policy = { ...acting, restMs, releaseMs }
    this.keeper = new Keeper({
      hands,
      guard,
      account,
      tell: (scope, { at, ...done }) => tell(scope, { ...done, windows: this.refsAt(scope, at) }),
      close,
      viewed: () => [...this.scopes.values()].flatMap(mine => this.seenOf(mine)),
      viewerOf: window => this.viewerOf(window),
      tenure,
      timers,
      policy,
    })
    const kept = (tenant: string) => this.kept(tenant)
    this.person = new PersonSide({ eyes: this.eyes, hands, timers, keeper: this.keeper, kept })
  }

  /** Also those it was kept from: a lock is seen, and taken off, where it is in somebody's way. */
  private seenOf(mine: ReadonlyMap<WindowRef, Held>): readonly string[] {
    return [...mine.values()]
      .filter(({ look, run, key }) => look > 0 || this.keeper.stands({ run, window: key }))
      .map(({ key }) => key)
  }
  private viewerOf(window: string): string | undefined {
    for (const [scope, mine] of this.scopes) if (this.seenOf(mine).includes(window)) return scope
    return undefined
  }
  private refsAt(scope: string, { run, window }: Somewhere): readonly WindowRef[] {
    if (run === undefined && window === undefined) return []
    const mine = [...(this.scopes.get(scope)?.values() ?? [])]
    return mine
      .filter(held => (window === undefined ? held.run === run : held.key === window))
      .map(({ ref }) => ref)
  }

  async standing(tenant: string, scope: string): Promise<Answer<DesktopStanding>> {
    const kept = await this.kept(tenant)
    if (kept !== undefined) return kept
    const theirs = new Set(
      this.keeper.windows().flatMap(([window, owner]) => (owner === scope ? [window] : [])),
    )
    const mine = [...(this.scopes.get(scope)?.values() ?? [])].filter(({ key }) => theirs.has(key))
    const windows = mine.map(({ ref, app, run, key }) => {
      const by = this.keeper.keptBy({ run, window: key })
      const holder = this.keeper.sides.of(key)?.hold.holder ?? 'agent'
      return { window: ref, app, holder, locked: by === 'app' || by === 'window' ? by : null }
    })
    return given({ stopped: this.keeper.keptBy({}) === 'all', windows })
  }

  begin(): Promise<boolean> {
    return this.keeper.begin()
  }
  end(): void {
    this.person.end()
    this.keeper.end()
  }

  async identify(
    tenant: string,
    app: string,
    window: WindowRef | null = null,
  ): Promise<Answer<AppIdentity & AppPlace>> {
    const away = await this.away(tenant, [])
    if (away !== undefined) return away
    const known = await this.named(tenant, app)
    if ('kind' in known) return known
    const site = await this.inTime(this.siteAhead(known, window), null)
    const { judged, run } = known
    const { standing, liftable } = judged
    const place = { site, standing, liftable, running: run.run !== null }
    return this.stopped() ?? given({ ...identityOf(known), ...place })
  }

  async names(
    tenant: string,
    window: WindowRef,
    elements: readonly ElementRef[],
  ): Promise<Answer<WindowNames>> {
    const away = await this.away(tenant, ['accessibility'])
    if (away !== undefined) return away
    const held = this.heldByAny(window)
    const seen = held && (await this.sight(held))
    if (held === undefined || seen === undefined || seen === 'gone')
      return refused({ why: 'closed' })
    if (seen === 'unread') return refused({ why: 'not-answering' })
    const told = elements.map(ref => {
      const id = this.elementOf(held, ref)
      const found = seen.elements.find(each => each.id === id)
      return found === undefined ? null : { role: found.role, name: found.name }
    })
    const { title = '' } = seen.windows.find(({ id }) => id === held.id) ?? {}
    return this.stopped() ?? given({ title, elements: told })
  }

  async apps(tenant: string): Promise<Answer<readonly AppInfo[]>> {
    const away = await this.away(tenant, [], 'locked-or-not')
    if (away !== undefined) return away
    const all = await this.known(tenant)
    if ('kind' in all) return all
    return given(
      all
        .filter(({ run }) => !run.app.ours && run.app.part !== 'authorization')
        .map(known => ({
          ...identityOf(known),
          running: known.run.run !== null,
          standing: known.judged.standing,
        })),
    )
  }

  open(tenant: string, scope: string, input: OpenInput): Promise<Answer<WindowBrief>> {
    return this.keeper.acting.during(scope, call => this.opened(tenant, scope, input, call))
  }
  private async opened(
    tenant: string,
    scope: string,
    input: OpenInput,
    call: Call,
  ): Promise<Answer<WindowBrief>> {
    const away = await this.away(tenant, ['accessibility'])
    if (away !== undefined) return away
    const allowed = await this.allowed(tenant, input.allowed)
    if ('kind' in allowed) return allowed
    const taken =
      input.file === undefined
        ? await this.running(allowed, call)
        : await this.withFile(allowed, input.file, call)
    if ('kind' in taken) return this.stopped(call) ?? taken
    const answer = await this.shownOf(tenant, scope, input, allowed, taken, call)
    const did = taken.file !== undefined ? 'handed-file' : taken.launch?.started && 'started'
    return answer.kind === 'refused' && did ? { ...answer, did } : answer
  }
  private async shownOf(
    tenant: string,
    scope: string,
    input: OpenInput,
    known: Known,
    taken: Taken,
    call: Call,
  ): Promise<Answer<WindowBrief>> {
    const of = { run: taken.run, app: known.run.app.name }
    const window = taken.window ?? (await this.chosen(scope, of, input.window))
    if ('kind' in window) return this.stopped(call) ?? window
    const seen = await this.eyes.look(window.id, null)
    const isFile = taken.file !== undefined && window.document === taken.file
    const at = { run: taken.run, id: window.id, key: keyOf(taken.run, window) }
    const other = isFile ? undefined : await this.keptBack(known, at, input.allowed)
    const theirs = this.keeper.stands({ run: at.run, window: at.key })
    const { ref } = theirs === undefined ? {} : this.hold(scope, of, window)
    const stopped = this.stopped(call, { ...at, ref }) ?? lookLost(seen) ?? other
    if (stopped !== undefined) return stopped
    const held = this.hold(scope, of, window)
    return this.brief(known, held, window, seen as Seen, taken.launch, tenant)
  }

  async find(
    tenant: string,
    scope: string,
    input: Readonly<{ allowed: Allowed; window: WindowRef; query: string; role: string | null }>,
  ): Promise<Answer<Found>> {
    const looked = await this.looked(tenant, scope, input, null)
    if ('kind' in looked) return looked
    const wanted = plain(input.query)
    const all = looked.items.filter(
      ({ role, name, value }) =>
        (input.role === null || role === input.role) &&
        plain(`${name}\n${value ?? ''}`).includes(wanted),
    )
    const items = all.slice(0, this.policy.matches)
    const reading = readingOf(looked.seen)
    return given({ window: input.window, items, more: all.length - items.length, reading })
  }

  async read(
    tenant: string,
    scope: string,
    input: Readonly<{
      allowed: Allowed
      window: WindowRef
      what: 'text' | 'structure'
      scope: ElementRef | null
      cursor: string | null
    }>,
  ): Promise<Answer<ReadPart>> {
    if (input.cursor !== null) return this.readOn(tenant, scope, input, input.cursor)
    const looked = await this.looked(tenant, scope, input, input.scope)
    if ('kind' in looked) return looked
    const text = looked.items
      .map(input.what === 'text' ? wordsOf : structureLine)
      .filter(line => line !== '')
    const whole = text.join('\n')
    const { look } = looked.held
    const reading = readingOf(looked.seen)
    this.looks.set(input.window, { text: whole, what: input.what, look, reading })
    return given(this.part(input.window, input.what, whole, 0, look, reading))
  }

  async shot(
    tenant: string,
    scope: string,
    input: Readonly<{
      allowed: Allowed
      window: WindowRef
      scope: ElementRef | null
      longSide: number
    }>,
  ): Promise<Answer<WindowFrame>> {
    // Without the first nobody can tell where the passwords are that have to be painted over.
    const place = await this.place(tenant, scope, input, ['accessibility', 'screen-recording'])
    if ('kind' in place) return place
    const under = this.elementOf(place.held, input.scope)
    if (under === undefined) return refused({ why: 'stale' })
    const longSide = Math.min(input.longSide, this.policy.frameLongSide)
    const frame = await this.frame(place.held, under, longSide)
    return (await this.keptBack(place.known, place.held, input.allowed)) ?? frame
  }

  act(tenant: string, scope: string, input: ActInput): Promise<Answer<ActReport>> {
    return this.keeper.acting.during(scope, call => this.acted(tenant, scope, input, call))
  }
  private async acted(
    tenant: string,
    scope: string,
    input: ActInput,
    call: Call,
  ): Promise<Answer<ActReport>> {
    const place = await this.place(tenant, scope, input, ['accessibility'])
    if ('kind' in place) return place
    const { known, held } = place
    const { standing, liftable } = known.judged
    if (standing === 'look-only') return refused({ why: 'look-only', liftable })
    this.keeper.named(held.run, known.run.app.name)
    const keptBack = await this.keptBack(known, held, input.allowed)
    if (keptBack !== undefined) return keptBack
    const acted = await this.keeper.acting.act(
      {
        app: known.run.app,
        scope,
        run: held.run,
        window: held.key,
        id: held.id,
        steps: input.steps,
        spots: input.steps.map(step => spotsOf(step).map(spot => this.spotOf(held, spot))),
        look: () => this.sight(held).catch(() => 'unread' as const),
      },
      held.stops === this.keeper.stops && held.turn === this.keeper.turnOf(held.key),
      call,
    )
    if (acted.kind === 'not-acted')
      return this.stopped(undefined, held) ?? refused(NOT_ACTED[acted.why])
    const frame = input.look ? await this.frame(held, null, this.policy.frameLongSide) : undefined
    const by = this.keeper.keptBy({ run: held.run, window: held.key })
    const kept = by === undefined ? null : by === 'with-person' ? 'taken' : 'locked'
    return given({
      window: held.ref,
      steps: acted.steps,
      stopped: kept ?? acted.stopped,
      change: kept !== null || acted.seen === null ? null : this.change(scope, held, acted.seen),
      frame: frame?.kind === 'given' ? frame.value : null,
    })
  }

  private async sight({ id, run }: Held): Promise<Sight | 'gone' | 'unread'> {
    const [seen, windows] = [await this.eyes.look(id, null), await this.eyes.windows(run)]
    if (seen.kind === 'gone' || windows === 'gone') return 'gone'
    if (seen.kind !== 'seen' || typeof windows === 'string') return 'unread'
    const { elements, complete, building } = seen
    return { elements, windows, complete: complete && !building }
  }

  private change(scope: string, held: Held, seen: Difference) {
    const [appeared, changed] = [named(held, seen.appeared), named(held, seen.changed)]
    const told = changed.slice(0, this.policy.changes)
    const shown = appeared.filter(worthTelling).slice(0, this.policy.changes - told.length)
    return {
      appeared: shown,
      changed: told,
      gone: seen.gone.length,
      more: appeared.length + changed.length - shown.length - told.length,
      windows: this.freeOf(held.run, seen.windows).map(window =>
        infoOf(this.hold(scope, held, window).ref, window),
      ),
    }
  }

  async guide(
    tenant: string,
    permissions: readonly Permission[],
  ): Promise<Answer<Readonly<{ missing: readonly Permission[] }>>> {
    const away = await this.away(tenant, [], 'locked-or-not')
    return away ?? given({ missing: await this.eyes.guide(permissions) })
  }

  async screens(tenant: string): Promise<Answer<readonly DesktopScreen[]>> {
    return (await this.away(tenant, ['screen-recording'])) ?? given(await this.eyes.screens())
  }

  async screenPicture(
    tenant: string,
    input: Readonly<{ screen: string; part: ScreenPart | null }>,
  ): Promise<Answer<ScreenPicture>> {
    const away = await this.away(tenant, ['screen-recording'])
    if (away !== undefined) return away
    const listed = await this.listFor(tenant)
    if ('kind' in listed) return listed
    const denied = await this.options.tenant.denied(tenant)
    if (denied === undefined) return refused({ why: 'away', because: 'list-unread' })
    const screen = (await this.eyes.screens()).find(({ id }) => id === input.screen)
    if (screen === undefined) return refused({ why: 'closed' })
    const part = input.part ?? { x: 0, y: 0, ...screen.pixels }
    const taken = await pictureOfScreen(
      this.eyes,
      { screen, part },
      {
        listed,
        denied,
        theirs: ({ run, number }) =>
          this.keeper.keptBy({ run, window: keyOf(run, { number }) }) !== undefined,
      },
    )
    return this.stopped() ?? (taken === 'gone' ? refused({ why: 'closed' }) : given(taken))
  }

  async waysOff(tenant: string): Promise<Answer<readonly WayOff[]>> {
    const kept = (await this.away(tenant, [], 'locked-or-not')) ?? (await this.kept(tenant))
    if (kept !== undefined) return kept
    return given(this.keeper.off.listed((await this.eyes.apps()).map(({ app }) => app)))
  }
  async reopen(tenant: string, way: string, app: string | null): Promise<Answer<null>> {
    const kept = await this.kept(tenant)
    if (kept !== undefined) return kept
    return (await this.keeper.off.reopen(way, app))
      ? given(null)
      : refused({ why: 'busy', with: 'record' })
  }

  async keepOut(tenant: string): Promise<Answer<KeepOutView>> {
    const away = await this.away(tenant, [], 'locked-or-not')
    if (away !== undefined) return away
    const denied = await this.options.tenant.denied(tenant)
    if (denied === undefined) return refused({ why: 'away', because: 'list-unread' })
    return given(keepOutView(await this.eyes.apps(), this.options.given, denied))
  }

  async done(
    tenant: string,
    scope: string,
    window: WindowRef | null,
  ): Promise<Answer<Readonly<{ released: number }>>> {
    const foreign = await this.foreign(tenant)
    if (foreign !== undefined) return foreign
    // Whoever opened one that the person has would take it from under their hands.
    const going = [...(this.scopes.get(scope)?.values() ?? [])].filter(
      ({ ref, key }) => (window === null || ref === window) && !this.keeper.isTheirs(key),
    )
    for (const { ref, key } of going) {
      this.keeper.holds.apply({ kind: 'let-go', scope, window: key })
      this.drop(scope, ref)
    }
    return given({ released: going.length })
  }

  async stop(tenant: string, scope: string): Promise<Answer<Readonly<{ stopped: number }>>> {
    const foreign = await this.foreign(tenant)
    if (foreign !== undefined) return foreign
    const { scopes, over } = this.keeper.acting.cut(call => call.scope === scope, 'cancelled')
    await over
    return given({ stopped: scopes.length })
  }

  /** True once nothing of this scope can come any more, and its windows are anybody's. */
  release(scope: string): Promise<boolean> {
    for (const ref of this.scopes.get(scope)?.keys() ?? []) this.drop(scope, ref)
    return this.keeper.release(scope, async () => (await this.eyes.readiness()).kind === 'ready')
  }

  async give(
    tenant: string,
    scope: string,
    input: Readonly<{ window: WindowRef; token: string; returnAfterMs: number | null }>,
  ): Promise<Answer<GivenWindow>> {
    const away = await this.away(tenant, [], 'locked-or-not')
    if (away !== undefined) return away
    const held = this.scopes.get(scope)?.get(input.window)
    const windows = held === undefined ? [] : await this.eyes.windows(held.run)
    const all = typeof windows === 'string' ? [] : windows
    const window = all.find(({ id }) => id === held?.id)
    if (held === undefined || window === undefined) return refused({ why: 'closed' })
    const none = this.keeper.holdFor(held.key, scope)
    if (none !== undefined) return refused(NOT_ACTED[none])
    const well = await this.keeper.sides.ask(held.key, input.token, input.returnAfterMs)
    if (!well) {
      const token = this.cardAt(held.key)
      return refused({ why: 'with-person', token, window: held.ref })
    }
    const app = (await this.eyes.apps()).find(({ run }) => run === held.run)?.app.name ?? ''
    return given({ app, title: window.title, name: held.key })
  }
  async takeBack(
    tenant: string,
    scope: string,
    { token, answered, name }: Readonly<{ token: string; answered: boolean; name?: string }>,
  ): Promise<Answer<null>> {
    const kept = await this.kept(tenant)
    if (kept !== undefined) return kept
    const window = this.keeper.givenWith(scope, token, name)
    if (window === undefined) return refused({ why: 'closed' })
    return (await this.keeper.sides.wake(window, token, answered))
      ? given(null)
      : refused({ why: 'with-person', token: this.cardAt(window), window: null })
  }

  private drop(scope: string, ref: WindowRef): void {
    const mine = this.scopes.get(scope)
    mine?.delete(ref)
    this.looks.delete(ref)
    if (mine?.size === 0) this.scopes.delete(scope)
    this.keeper.tells()
  }

  private async kept(tenant: string): Promise<Refused | undefined> {
    const foreign = await this.foreign(tenant)
    if (foreign !== undefined) return foreign
    return (await this.begin()) ? undefined : refused({ why: 'busy', with: 'record' })
  }
  private async foreign(tenant: string) {
    return tenant === (await this.options.owner())
      ? undefined
      : refused({ why: 'away', because: 'another-tenant' })
  }

  private async away(tenant: string, needs: readonly Permission[], locked?: 'locked-or-not') {
    const kept = await this.kept(tenant)
    if (kept !== undefined) return kept
    const stopped = () => (locked === undefined ? this.stopped() : undefined)
    const before = stopped()
    if (before !== undefined) return before
    const ready = await this.eyes.readiness()
    if (ready.kind === 'away') return refused({ why: 'away', because: ready.because })
    // Only one helper of this login user has the desktop, so none of before can be at it still.
    this.keeper.holds.apply({ kind: 'orphan-gone' })
    const after = stopped()
    if (after !== undefined) return after
    const [first, ...rest] = ready.missing.filter(permission => needs.includes(permission))
    return first === undefined
      ? undefined
      : refused({ why: 'needs-permission', missing: [first, ...rest] })
  }

  private async listFor(tenant: string) {
    const changes = await this.options.tenant.changes(tenant)
    return changes === undefined
      ? refused({ why: 'away', because: 'list-unread' })
      : listFor(this.options.given, changes)
  }

  private async known(tenant: string): Promise<readonly Known[] | Refused> {
    const changes = await this.options.tenant.changes(tenant)
    if (changes === undefined) return refused({ why: 'away', because: 'list-unread' })
    const [listed, letIn] = [listFor(this.options.given, changes), letInBy(changes)]
    return (await this.eyes.apps()).map(run => ({ run, judged: judgeApp(run.app, listed, letIn) }))
  }

  private async named(tenant: string, app: string) {
    const all = await this.known(tenant)
    if ('kind' in all) return all
    const exact = all.find(({ run }) => run.app.key === app)
    const wanted = plain(app)
    const same = all.filter(({ run }) => plain(run.app.name) === wanted)
    const known = exact ?? (same.length === 1 ? same[0] : undefined)
    if (known === undefined) {
      const near = all.map(({ run }) => run.app.name).filter(name => plain(name).includes(wanted))
      return same.length > 1
        ? refused({ why: 'many-apps', apps: same.map(identityOf) })
        : refused({ why: 'no-such-app', near: [...new Set(near)].slice(0, 5) })
    }
    const { standing, by, words } = known.judged
    return standing === 'off-limits' ? refused({ why: 'off-limits', by, words }) : known
  }

  private async allowed(tenant: string, { app, class: asked }: Allowed) {
    const known = await this.named(tenant, app)
    if ('kind' in known) return known
    return known.judged.class === asked
      ? known
      : refused({ why: 'other-class', app: identityOf(known) })
  }

  private async running({ run, judged }: Known, call: Call): Promise<Taken | Refused> {
    if (run.run !== null) {
      if (judged.standing !== 'look-only') await this.eyes.stage(run.run)
      return { run: run.run, launch: null }
    }
    if (judged.standing === 'look-only')
      return refused({ why: 'not-running-and-not-started', by: 'product' })
    const stopped = this.stopped(call)
    if (stopped !== undefined) return stopped
    const batch = this.keeper.acting.named(call)
    const started = await this.eyes.start(run.app.key, batch, this.policy.startWaitMs)
    if (typeof started === 'string') return refused(NOT_STARTED[started])
    await this.eyes.stage(started.run)
    return { run: started.run, launch: { started: true, cameForward: started.cameForward } }
  }

  private async withFile(known: Known, path: string, call: Call): Promise<Taken | Refused> {
    const { run, judged } = known
    const { standing, liftable } = judged
    if (standing === 'look-only') return refused({ why: 'look-only', liftable })
    const { app } = run
    const file = await this.eyes.file(path)
    if (file === 'gone') return refused({ why: 'no-such-file' })
    if (runsWhenOpened(file, app)) return refused({ why: 'runs-when-opened' })
    const ran = await this.running(known, call)
    if ('kind' in ran) return ran
    const { acting, off } = this.keeper
    // All of it at its turn: others may have opened windows there meanwhile, or seen it come forward over a file.
    const hand = async () => {
      if (ran.launch === null && off.off(app, 'native file'))
        return refused({ why: 'no-quiet-way' })
      const before = await this.eyes.windows(ran.run)
      const stopped = this.stopped(call)
      if (stopped !== undefined) return stopped
      const batch = acting.named(call)
      const handed = await this.eyes.openFile(app.key, file, batch, this.policy.startWaitMs)
      if (typeof handed === 'string') return refused(NOT_STARTED[handed])
      if (ran.launch === null && handed.cameForward) off.touched(app, 'native file', 'front')
      return { ...handed, old: typeof before === 'string' ? [] : before.map(({ id }) => id) }
    }
    const handed = await acting.alone(ran.run, call, hand)
    if ('kind' in handed) return handed.kind === 'refused' ? handed : refused(NOT_ACTED[handed.why])
    const window = await this.showing(handed.run, file.path, new Set(handed.old), call)
    const started = ran.launch !== null
    const cameForward = handed.cameForward || ran.launch?.cameForward === true
    const launch = started || cameForward ? { started, cameForward } : null
    return {
      run: handed.run,
      launch,
      file: file.path,
      ...(window === undefined ? {} : { window }),
    }
  }
  private async showing(run: string, path: string, old: ReadonlySet<string>, call: Call) {
    const until = this.timers.now() + this.policy.fileMs
    for (;;) {
      const windows = await this.eyes.windows(run)
      const all = typeof windows === 'string' ? [] : windows
      const shows = all.find(({ document }) => document === path)
      if (shows !== undefined) return shows
      if (this.timers.now() >= until || this.stopped(call) !== undefined) {
        const [one, ...more] = all.filter(({ id }) => !old.has(id))
        return more.length === 0 ? one : undefined
      }
      await new Promise<void>(done => void this.timers.after(FILE_LOOK_MS, done))
    }
  }

  private async chosen(scope: string, of: Of, wanted: WindowRef | null) {
    const windows = await this.eyes.windows(of.run)
    if (windows === 'withheld') return refused({ why: 'app-withheld' })
    if (windows === 'no-answer') return refused({ why: 'not-answering' })
    if (windows === 'gone' || windows.length === 0) return refused({ why: 'no-window' })
    if (wanted !== null) {
      const held = this.scopes.get(scope)?.get(wanted)
      return windows.find(({ id }) => id === held?.id) ?? refused({ why: 'closed' })
    }
    const [only, ...others] = windows
    if (others.length === 0) return only!
    const free = this.freeOf(of.run, windows)
    if (free.length < 2) return free[0] ?? only!
    const infos = free.map(window => infoOf(this.hold(scope, of, window).ref, window))
    return refused({ why: 'many-windows', windows: infos })
  }

  private freeOf(run: string, windows: readonly SeenWindow[]): readonly SeenWindow[] {
    return windows.filter(
      window => this.keeper.keptBy({ run, window: keyOf(run, window) }) === undefined,
    )
  }
  private hold(scope: string, { run, app }: Of, { id, number }: SeenWindow): Held {
    const mine = this.scopes.get(scope) ?? new Map<WindowRef, Held>()
    const known = [...mine.values()].find(held => held.run === run && held.id === id)
    if (known !== undefined) return known
    const idle = [...mine.values()].find(
      ({ key }) => this.keeper.holds.may(key, scope) === 'closed',
    )
    if (idle !== undefined && mine.size >= this.policy.windows) this.drop(scope, idle.ref)
    this.scopes.set(scope, mine)
    const held: Held = {
      ref: `w${this.options.mark}-${(this.minted += 1)}`,
      run,
      app,
      id,
      key: keyOf(run, { number }),
      look: 0,
      stops: -1,
      turn: -1,
    }
    mine.set(held.ref, held)
    this.keeper.tells()
    return held
  }

  private async place(
    tenant: string,
    scope: string,
    input: Readonly<{ allowed: Allowed; window: WindowRef }>,
    needs: readonly Permission[],
  ): Promise<Place | ReturnType<typeof refused>> {
    const away = await this.away(tenant, needs)
    if (away !== undefined) return away
    const held = this.scopes.get(scope)?.get(input.window)
    const known = await this.allowed(tenant, input.allowed)
    if ('kind' in known) {
      if (known.refusal.why === 'off-limits') this.drop(scope, input.window)
      return known
    }
    if (held === undefined || held.run !== known.run.run) return refused({ why: 'closed' })
    const stopped = this.stopped(undefined, held)
    if (stopped === undefined) this.keeper.used(held.key)
    return stopped ?? { known, held }
  }

  private async looked(
    tenant: string,
    scope: string,
    input: Readonly<{ allowed: Allowed; window: WindowRef }>,
    at: ElementRef | null,
  ) {
    const place = await this.place(tenant, scope, input, ['accessibility'])
    if ('kind' in place) return place
    const under = this.elementOf(place.held, at)
    if (under === undefined) return refused({ why: 'stale' })
    const seen = await this.eyes.look(place.held.id, under)
    const lost =
      lookLost(seen, under === null ? 'closed' : 'stale') ??
      (await this.keptBack(place.known, place.held, input.allowed))
    if (lost !== undefined) return lost
    return { held: place.held, seen: seen as Seen, items: this.items(place.held, seen as Seen) }
  }

  private heldByAny(window: WindowRef): Held | undefined {
    return [...this.scopes.values()].map(mine => mine.get(window)).find(Boolean)
  }

  private async siteAhead({ run, judged }: Known, wanted: WindowRef | null) {
    if (judged.class !== 'web' || run.run === null) return null
    if (wanted !== null) {
      const held = this.heldByAny(wanted)
      return held?.run === run.run ? this.eyes.site(held.id) : null
    }
    const windows = await this.eyes.windows(run.run)
    return Array.isArray(windows) && windows.length > 0 ? this.eyes.site(windows[0].id) : null
  }
  private inTime<T>(asked: Promise<T>, late: T): Promise<T> {
    return new Promise((resolve, reject) => {
      const cancel = this.timers.after(this.policy.aheadMs, () => resolve(late))
      asked.then(resolve, reject).finally(cancel)
    })
  }

  private async keptBack(
    { judged }: Known,
    at: Pick<Held, 'run' | 'key' | 'id'>,
    allowed: Allowed,
  ) {
    const site = judged.class === 'web' ? await this.eyes.site(at.id) : allowed.site
    const other = site === allowed.site ? undefined : refused({ why: 'other-site', site })
    return this.stopped(undefined, at) ?? other
  }
  private cardAt(window: string | undefined): string | null {
    const hold = window === undefined ? undefined : this.keeper.sides.of(window)?.hold
    return hold?.holder === 'person' ? hold.token : null
  }
  private stopped(call?: Call, at: Asked = {}) {
    const by = this.keeper.keptBy({ run: at.run, window: at.key })
    if (by === 'with-person')
      return refused({ why: by, token: this.cardAt(at.key), window: at.ref ?? null })
    if (by !== undefined) return refused({ why: 'locked', what: by })
    return call?.stopped === undefined ? undefined : refused(NOT_ACTED[call.stopped])
  }

  private items(held: Held, seen: Seen): readonly ElementInfo[] {
    held.look += 1
    held.stops = this.keeper.stops
    held.turn = this.keeper.turnOf(held.key)
    this.keeper.holds.apply({ kind: 'looked', window: held.key })
    return named(held, seen.elements)
  }

  private elementOf(held: Held, ref: ElementRef | null): string | null | undefined {
    if (ref === null) return null
    const prefix = `${held.ref}:`
    return ref.startsWith(prefix) ? ref.slice(prefix.length) : undefined
  }

  private spotOf(held: Held, spot: Spot): HandSpot | undefined {
    if (typeof spot === 'string') {
      const element = this.elementOf(held, spot)
      return typeof element === 'string' ? { element } : undefined
    }
    const [x, y] = spot
    const { picture } = held
    if (picture === undefined) return undefined
    const { part, image, window } = picture
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) return undefined
    const point = [
      part.x + (x * part.width) / image.width,
      part.y + (y * part.height) / image.height,
    ] as const
    return { point, size: window }
  }

  private async brief(
    known: Known,
    held: Held,
    window: SeenWindow,
    seen: Seen,
    launch: Launch | null,
    tenant: string,
  ): Promise<Answer<WindowBrief>> {
    const items = this.items(held, seen)
    const outline = items.filter(worthTelling).slice(0, this.policy.outline)
    const reading = readingOf(seen)
    const frame =
      reading === 'none' && (await this.away(tenant, ['screen-recording'])) === undefined
        ? await this.frame(held, null, this.policy.frameLongSide)
        : null
    return given({
      app: known.run.app.name,
      window: infoOf(held.ref, window),
      reading,
      outline,
      more: items.length - outline.length,
      frame: frame?.kind === 'given' ? frame.value : null,
      launch,
    })
  }

  private async frame(
    held: Held,
    under: string | null,
    longSide: number,
  ): Promise<Answer<WindowFrame>> {
    const before = this.stopped(undefined, held)
    if (before !== undefined) return before
    const picture = await this.eyes.picture(held.id, under, longSide)
    const after = this.stopped(undefined, held)
    if (after !== undefined) return after
    if (typeof picture === 'string')
      return refused({ why: WHY[picture] ?? (under === null ? 'closed' : 'stale') })
    held.picture = picture
    return given({ window: held.ref, image: picture.image, takenAt: this.options.now() })
  }

  private async readOn(
    tenant: string,
    scope: string,
    input: Readonly<{ allowed: Allowed; window: WindowRef; what: 'text' | 'structure' }>,
    cursor: string,
  ): Promise<Answer<ReadPart>> {
    const place = await this.place(tenant, scope, input, ['accessibility'])
    if ('kind' in place) return place
    const [look, from] = cursor.split('.').map(Number)
    const kept = this.looks.get(input.window)
    if (
      kept === undefined ||
      kept.look !== look ||
      kept.what !== input.what ||
      !Number.isSafeInteger(from)
    )
      return refused({ why: 'stale' })
    return given(this.part(input.window, input.what, kept.text, from!, look, kept.reading))
  }

  private part(
    window: WindowRef,
    what: 'text' | 'structure',
    text: string,
    from: number,
    look: number,
    reading: Reading,
  ): ReadPart {
    const to = from + this.policy.readChars
    const cursor = to < text.length ? `${look}.${to}` : null
    return { window, what, content: text.slice(from, to), cursor, reading }
  }
}

const FILE_LOOK_MS = 200
const NOT_STARTED: Readonly<Record<NotStarted | 'changed', Refusal>> = {
  'person-here': { why: 'person-here' },
  locked: { why: 'locked', what: 'all' },
  halted: { why: 'cut-off' },
  failed: { why: 'no-window' },
  changed: { why: 'no-such-file' },
}
const NOT_ACTED: Readonly<Record<NotActed['why'], Refusal>> = {
  held: { why: 'held' },
  full: { why: 'too-many-windows' },
  'look-first': { why: 'look-first' },
  closed: { why: 'closed' },
  gone: { why: 'closed' },
  locked: { why: 'locked', what: 'all' },
  'with-person': { why: 'with-person', token: null, window: null },
  halted: { why: 'cut-off' },
  busy: { why: 'busy', with: 'others' },
  dialog: { why: 'busy', with: 'dialog' },
  unclear: { why: 'busy', with: 'keys' },
  'no-record': { why: 'busy', with: 'record' },
}

const WHY = {
  gone: undefined,
  withheld: 'app-withheld',
  'not-on-screen': 'not-on-screen',
  'passwords-unsure': 'passwords-unsure',
  'no-answer': 'not-answering',
} as const satisfies Record<PictureKept, Refusal['why'] | undefined>

function lookLost(seen: Look, gone: 'closed' | 'stale' = 'closed') {
  return seen.kind === 'seen' ? undefined : refused({ why: WHY[seen.kind] ?? gone })
}
