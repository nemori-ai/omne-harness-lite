import type { Context, Plugin } from '@deepseek-ai/cordis'
import { createElement, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { deployment, tree, type Registry } from '@omne-harness/dynamis'
import {
  DRAWN_BY_ATTRIBUTE,
  type AttachedLayout,
  type FigureBoard,
  slots,
  type ItemOf,
  type ScopeSource,
  type ShellLogin,
  type SlotName,
  type ToastBoard,
  TOKENS_POINT,
  type DrawnAt,
  type Trouble,
  type TroubleMoment,
} from '@omne-harness/shell-contract'
import { ShellService, type Thrown } from '@omne-harness/shell-contract/cordis'
import { Arranged, Attached } from './attached.tsx'
import { Drawn } from './drawn.tsx'
import { TenantSpotFrame, encodeSpot, splitSpot } from './item.tsx'
import { goHome, toFront } from './home.ts'
import { ownActions, turnActions } from './keys.ts'
import { lackOf, type Lack, type LackSlot, type Standing } from './lacks.ts'
import { shellParts } from './parts.ts'
import { troubleBook } from './troubles.ts'
import {
  iconPoint,
  iconTroubles,
  projectedRange,
  redrawKeys,
  redrawPoints,
  redrawThrough,
} from './redraw.ts'
import type { TokenNow } from './changes-sheet.ts'
import type { Face, ShellState } from './state.ts'
import { isDeskPoint } from '../../shared/desk-points.ts'

const SLOT_NAMES = Object.keys(slots) as SlotName[]
const NO_LACKS: readonly Lack[] = Object.freeze([])
const UNTOLD: Standing = () => ({ kind: 'connecting' })

export class DesktopShell extends ShellService {
  readonly login: ShellLogin
  readonly scope: ScopeSource
  private readonly state: ShellState
  private problems: ReadonlySet<string> = new Set()
  private unsound: ReadonlySet<string> = new Set()
  private readonly watching = (listener: () => void): (() => void) => this.watchChanges(listener)
  private standing: Standing = UNTOLD
  private readonly lackWatchers = new Set<() => void>()
  private readonly book = troubleBook()

  told(point: string, id: string, moment: TroubleMoment): (thrown: unknown) => void {
    const [base, key, spotId] = splitSpot(point, id)
    return this.toldSpot({ point: base, key, id: spotId }, moment)
  }

  protected override actionThrew(id: string, thrown: unknown): void {
    this.told('shell.actions', id, 'event')(thrown)
  }

  private toldSpot(
    spot: Readonly<{ point: string; key: string; id: string }>,
    moment: TroubleMoment,
  ): (thrown: unknown) => void {
    const record = this.book.told(spot, moment)
    return thrown => {
      record(thrown)
      this.notifyAdoptions()
    }
  }

  override carries(point: string): boolean {
    return !isDeskPoint(point)
  }

  override form(): string {
    return 'main'
  }

  constructor(ctx: Context, state: ShellState) {
    super(ctx)
    this.state = state
    this.login = state.login
    this.scope = state.scope
    this.declareOwn(shellParts.map(part => part.declaration))
    for (const point of redrawPoints) point.declare(this)
    ctx.effect(() => state.redraw.bind(redrawThrough(this)), 'desktop-shell.redraw')
    ctx.effect(() => state.slots.bind(this), 'desktop-shell.slots')
    for (const action of ownActions(state)) this.contribute('actions', action, { lock: true })
    let turning: readonly (() => unknown)[] = []
    const turn = (): void => {
      for (const withdraw of turning) withdraw()
      turning = turnActions(state).map(action => this.contribute('actions', action, { lock: true }))
    }
    turn()
    ctx.effect(() => state.face.two.subscribe(turn), 'desktop-shell.turn')
    ctx.effect(() => state.login.subscribe(turn), 'desktop-shell.turn-login')
    ctx.effect(() => state.keys.bind(() => this.keyChanges()), 'desktop-shell.keys')
    ctx.effect(
      () =>
        state.phrases.bind({
          phrases: () => this.phrases(),
          watch: listener => this.watchChanges(listener),
        }),
      'desktop-shell.phrases',
    )
    ctx.effect(
      () =>
        state.outside.bind({
          warn: text => this.ctx.logger.warn(`shell: ${text}`),
          navigate: (pageId, subject) => this.navigate(pageId, subject),
        }),
      'desktop-shell.outside',
    )
    for (const slot of SLOT_NAMES)
      ctx.effect(
        () => this.subscribe(slot, () => this.reportConflicts(slot)),
        'desktop-shell.conflicts',
      )
    ctx.on('dynamis-cordis/changed', registry => this.reportProblems(registry))
    ctx.effect(() => this.watchChanges(() => this.restyle()), 'desktop-shell.sheet')
    ctx.effect(() => state.scope.subscribe(() => this.rescope()), 'desktop-shell.scope')
    this.restyle()
    ctx.effect(() => this.watchAdoptions(() => this.refell()), 'desktop-shell.fallen')
    ctx.effect(
      () =>
        state.lacks.bind({
          of: (slot, id) => this.lacks(slot, id),
          subscribe: listener => this.watchLacks(listener),
        }),
      'desktop-shell.lacks',
    )
    ctx.plugin({
      name: 'desktop-shell.standing',
      inject: ['connection'],
      apply: (inner: Context) => inner.effect(() => this.heed(inner.connection.availability)),
    })
  }

  /** Why a protocol is missing is the connection's to say: the registry only says that it is. */
  private heed(availability: Context['connection']['availability']): () => void {
    const told = (): void => {
      this.state.face.told(availability.revision() !== undefined)
      for (const listener of Array.from(this.lackWatchers)) listener()
    }
    this.standing = key => availability.standing(key)
    const stop = availability.subscribe(told)
    told()
    return () => {
      stop()
      this.standing = UNTOLD
      this.state.face.told(false)
      for (const listener of Array.from(this.lackWatchers)) listener()
    }
  }

  /** What the module that put this page or gate lacks now: the item is drawn as that, not as itself. */
  lacks(slot: LackSlot, id: string): readonly Lack[] {
    const module = this.owner(slot, id)
    const adoption = module === undefined ? undefined : this.adoption(module)
    if (adoption?.kind !== 'unavailable') return NO_LACKS
    return adoption.missing.map(missing => lackOf(missing, this.standing))
  }

  private watchLacks(listener: () => void): () => void {
    this.lackWatchers.add(listener)
    const stop = this.watchAdoptions(listener)
    return () => {
      stop()
      this.lackWatchers.delete(listener)
    }
  }

  protected override knowsToken(name: string): boolean {
    return this.state.knowsToken(name)
  }

  protected override troubles(): readonly Trouble[] {
    return [
      ...iconTroubles(this.items('pages'), name => this.drawsAt(iconPoint.name, name)),
      ...this.book.troubles(),
    ]
  }

  protected override dataKeysOf(point: string): readonly TokenNow[] | undefined {
    if (point === TOKENS_POINT) return this.state.tokens()
    return redrawKeys(point)?.map(name => ({ name, now: null }))
  }

  private refell(): void {
    const now = this.fallen()
    if (JSON.stringify(now) !== JSON.stringify(this.state.fallen.get())) this.state.fallen.set(now)
  }

  private restyle(): void {
    const { css, refused, conflicts, app, side } = this.changes()
    const projection = this.projection(projectedRange)
    this.state.sheet.set(css)
    this.state.appTokens.set({ tokens: app, look: this.look() })
    this.state.side.set(side)
    this.state.projection.set(projection)
    const said = [
      ...refused.map(
        out => `${out.point} ${out.key} put by ${out.by} does not count: ${out.reason}`,
      ),
      ...conflicts.map(out => `${out.point} ${out.key} is put two ways by ${out.by.join(', ')}`),
      ...projection.unreachable.map(
        out =>
          `${out.point} ${out.key} put by ${out.by.join(', ')} has no source: no other surface can draw it`,
      ),
    ]
    for (const text of said) if (!this.unsound.has(text)) this.ctx.logger.warn(`shell: ${text}`)
    this.unsound = new Set(said)
  }

  /** A point nobody declared, or one declared twice, shows nothing: the log says which point. */
  private reportProblems(registry: Registry): void {
    const now = new Set<string>()
    for (const { kind, point, detail } of tree(registry, deployment).problems) {
      const key = `${kind} ${point}`
      now.add(key)
      if (this.problems.has(key)) continue
      this.ctx.logger.error(`shell: the point ${point} has a problem (${kind}): ${detail}`)
    }
    this.problems = now
  }

  /** A conflict is an assembly mistake nobody threw: the log names the spot and who put there. */
  private reportConflicts(slot: SlotName): void {
    for (const { anchor, id, by } of this.conflicts(slot)) {
      const spot = [slot, anchor, id].filter(part => part !== undefined && part !== '').join(' ')
      this.ctx.logger.error(`shell: ${spot} is put by ${by.join(', ')}; none of them is drawn`)
    }
  }

  /** A page remembers the module that put it: that module is in front while its page is on show. */
  override contribute<K extends SlotName>(
    slot: K,
    item: ItemOf<K>,
    options: Readonly<{ lock?: true }> = {},
  ): () => unknown {
    const withdraw = super.contribute(slot, item, options)
    if (slot !== 'pages') return withdraw
    const { pageOwners } = this.state
    const owner = this.ctx.fiber
    this.ctx.effect(() => {
      pageOwners.set(item.id, [...(pageOwners.get(item.id) ?? []), owner])
      return () => {
        const left = (pageOwners.get(item.id) ?? []).filter(held => held !== owner)
        if (left.length === 0) pageOwners.delete(item.id)
        else pageOwners.set(item.id, left)
      }
    }, 'desktop-shell.page-owner')
    return withdraw
  }

  navigate(pageId: string, subject?: string): void {
    flushSync(() => this.bringUp(pageId, subject, (id, about) => this.state.page.choose(id, about)))
  }

  protected override face(): Face {
    return this.state.face.get()
  }

  protected override turn(): void {
    toFront(this.state.face)
  }

  protected override home(): void {
    goHome(this.state)
  }

  /** Only which page is on show: choosing one stays with `navigate`. */
  override get page(): ShellService['page'] {
    const { get, subscribe } = this.state.page
    return { get, subscribe }
  }

  attached(anchor: string, subject: string): ReactNode {
    return createElement(Attached, {
      slots: this.state.slots,
      scope: this.state.scope,
      anchor,
      subject,
    })
  }

  protected override wrapTenantDrawing(
    plugin: string | undefined,
    drawn: ReactNode,
    spot?: Readonly<{ point: string; key: string; id: string }>,
  ): ReactNode {
    if (plugin === undefined) return drawn
    if (spot === undefined)
      return createElement('div', { className: 'contents', [DRAWN_BY_ATTRIBUTE]: plugin }, drawn)
    return createElement(TenantSpotFrame, {
      plugin,
      spot: encodeSpot(spot.point, spot.key, spot.id),
      onEventFailure: this.toldSpot(spot, 'event'),
      children: drawn,
    })
  }

  protected override fallingBack<D>(
    pick: () => D | undefined,
    put: (drawing: D) => ReactNode,
    fallback: (thrown?: Thrown) => ReactNode,
    at?: DrawnAt,
  ): ReactNode {
    return createElement(Drawn<D & object>, {
      watch: this.watching,
      pick: pick as () => (D & object) | undefined,
      put,
      fallback,
      ...(at !== undefined && {
        fell: (drawing: D, error: unknown) => {
          this.toldSpot({ id: '', ...at }, 'draw')(error)
          this.fellBackAt(at, () => pick() === drawing)
        },
      }),
    })
  }

  arranged(anchor: string, subject: string, layout: AttachedLayout): ReactNode {
    return createElement(Arranged, {
      slots: this.state.slots,
      scope: this.state.scope,
      anchor,
      subject,
      layout,
    })
  }

  protected override toasts(): ToastBoard {
    return this.state.told
  }

  protected override figures(): FigureBoard {
    return this.state.figure
  }
}

export function shellPlugin(state: ShellState): Plugin.Object {
  return {
    name: 'desktop-shell',
    apply(ctx: Context) {
      ctx.plugin(DesktopShell, state)
    },
  }
}
