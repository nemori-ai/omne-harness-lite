import { CordisError, Service, type Context, type Fiber } from '@deepseek-ai/cordis'
import {
  CATALOG,
  adopt,
  ask,
  declare,
  deployment,
  list,
  report,
  standingOf,
  type Adoption,
  type Contract,
  type Entry,
  type Instance,
  type Reference,
  type Registry,
  type Scope,
} from '@omne-harness/dynamis'
import { DynamisRefused, type Made } from '@omne-harness/dynamis-cordis/cordis'
import type { ReactNode } from 'react'
import {
  laidOut,
  layoutContract,
  layoutEntry,
  lookScope,
  keyEntry,
  keymapContract,
  type KeyItem,
  type LayoutItem,
  phraseContract,
  phraseEntry,
  readChanges,
  RENDER_POINT,
  renderContract,
  renderEntry,
  shippedPhrases,
  styleContract,
  styleEntry,
  tenantScope,
  TOKENS_POINT,
  tokensContract,
  tokensEntry,
  type Changes,
  type ChangesRead,
  type Known,
  type Names,
  type PartStyle,
  type PhraseItem,
  type SayPhrase,
} from './change.ts'
import {
  GUEST_FORMS_POINT,
  HANDED_POINT,
  PORTS_POINT,
  itemEntry,
  pluginContracts,
  shellGuestForms,
  type ClientGuestForm,
  type ClientHandedPiece,
  type ClientPort,
} from './plugin-points.ts'
import { GRANTS_ITSELF } from './closed.ts'
import {
  choicesOn,
  namedChoice,
  sameChoices,
  type Choice,
  type ChoiceItem,
  type Choices,
  type ChoiceSpot,
  type NotDrawn,
  type PutBy,
} from './choice-point.ts'
import type { FigureBoard, FigureReport } from './figure-store.ts'
import {
  FELL_BACK,
  type Described,
  type DrawnAt,
  type Fallen,
  type Hosted,
  type ScopeSource,
  type ShellLogin,
  type Trouble,
} from './host.ts'
import {
  DRAWN_BY_ATTRIBUTE,
  PART_ATTRIBUTE,
  partEntry,
  partFault,
  partHostOf,
  partsContract,
  partsOn,
  type PartDeclaration,
  type PartRender,
} from './part.ts'
import {
  standingDrawing,
  type DrawingItem,
  type DrawingSource,
  type KeyRender,
  type StandingDrawing,
} from './point.ts'
import { projectionOn, type Projection, type ProjectionRange } from './projection.ts'
import type { ServiceKey } from './service-key.ts'
import {
  actionsContract,
  entryOf,
  sameView,
  shellContracts,
  viewOf,
  type SlotView,
} from './placement.ts'
import {
  ShellAssemblyError,
  slots,
  type AttachedLayout,
  type ItemOf,
  type PersonKeys,
  type ShellSlots,
  type SlotConflict,
  type SlotName,
} from './slots.ts'
import type { Toast, ToastBoard } from './toast-store.ts'

const GUEST_PLUGIN = /^plugin:([^~@]+)(?:~\d+)?$/u
const guestPluginName = (fiber: string | undefined): string | undefined =>
  fiber === undefined ? undefined : GUEST_PLUGIN.exec(fiber)?.[1]
const OFFICIAL: PutBy = { kind: 'official' }
const putBy = (fiber: string | undefined): PutBy => {
  const name = guestPluginName(fiber)
  return name === undefined ? OFFICIAL : { kind: 'plugin', name }
}
const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message || error.name : String(error)

/** What a drawing threw while it drew. */
export type Thrown = Readonly<{ error: unknown }>
const sameNames = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((each, at) => each === right[at])
type Withdrawing = Readonly<{ withdraw(owner: object): void }>

const NO_PAGE = { get: () => undefined, subscribe: () => () => undefined }

const SLOT_NAMES = Object.keys(slots) as SlotName[]

type Watcher = Readonly<{ slot: SlotName; listener: () => void }>

const offered = (name: string): Contract => ({
  name,
  tree: 'client',
  arity: 'one',
  keyFrom: null,
  key: 'none',
  gives: 'what the view module that declares it provides to other view modules',
  item: {
    kind: 'pure',
    fields: {},
    shape: {
      kind: 'opaque',
      name: 'what this module offers',
      says: `whatever the module that declares ${name} provides; only the modules that need it read it`,
    },
  },
  trial: `A view module of the app offers it; one that needs ${name} is handed it, or is drawn as lacking it.`,
  example: `the module that declares ${name} provides it; no member of a plugin is written here`,
  scopes: GRANTS_ITSELF,
  resolve: 'conflict',
  binding: 'run',
  onError: 'a module that needs it does without it, or is drawn as lacking it',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary: `What one view module provides to the others under ${name}.`,
  title: `界面模块提供的 ${name}`,
})

function adoptOn(registry: Registry, references: Readonly<Record<string, Reference>>): Adoption {
  const absent = Object.entries(references)
    .filter(
      ([, { optional, point }]) =>
        optional === true && standingOf(registry, point, []).kind === 'undeclared',
    )
    .map(([slot]) => slot)
  const asked = Object.entries(references).filter(([slot]) => !absent.includes(slot))
  const made = adopt(registry, Object.fromEntries(asked), [])
  if (made.kind !== 'adopted' || absent.length === 0) return made
  const empty = Object.fromEntries(absent.map(slot => [slot, null]))
  return { kind: 'adopted', bindings: { ...made.bindings, ...empty } }
}

const CONTRACTS = [
  ...shellContracts,
  actionsContract,
  keymapContract,
  partsContract,
  tokensContract,
  styleContract,
  renderContract,
  layoutContract,
  ...pluginContracts,
  phraseContract,
]

function checkedPart(declaration: PartDeclaration, host: string): Entry {
  const drawn = host === 'shell' && declaration.depths.includes('render')
  const fault = drawn ? 'a part of the shell does not open render' : partFault(declaration, host)
  if (fault !== null) throw new ShellAssemblyError('attached', declaration.name, 'invalid', fault)
  return partEntry(declaration)
}

/** @owner packages/frontend/shell-contract */
const hostedScopes = new WeakMap<object, Scope>()
const hostedFibers = new WeakMap<Hosted, Fiber>()

export abstract class ShellService extends Service implements ShellSlots {
  static readonly provide = 'shell'
  static readonly inject = ['dynamis']
  abstract readonly login: ShellLogin
  abstract readonly scope: ScopeSource
  /** The callers whose scope already carries the take-down of their toasts, and of their report. */
  private readonly toastCallers = new WeakSet<object>()
  private readonly figureCallers = new WeakSet<object>()

  private readonly views = new Map<SlotName, SlotView>()
  private readonly watchers = new Set<Watcher>()
  private readonly required = new Map<string, Readonly<Record<string, Reference>>>()
  private readonly adoptionWatchers = new Set<() => void>()
  private readonly fell = new Map<string, Omit<Fallen, 'name'>>()
  private readonly offered = new Map<string, Readonly<{ registry: Registry; read: Choices }>>()
  private readonly fellBack = new Map<string, Readonly<{ at: DrawnAt; still: () => boolean }>>()
  private readonly changeWatchers = new Set<() => void>()
  private worn: string | undefined
  private readonly personKeySources: PersonKeys[] = []
  private keysMade:
    | Readonly<{
        given: object
        person: object | undefined
        keys: Readonly<Record<string, string | null>>
      }>
    | undefined
  private read:
    | Readonly<{
        registry: Registry
        tenant: string | undefined
        look: string | undefined
        answer: ChangesRead
      }>
    | undefined
  private adopted: Readonly<{ registry: Registry; of: Map<string, Adoption> }> | undefined
  /** What stands on each key a point was asked for, while the registry is the one it was read from. */
  private drawings:
    | Readonly<{ registry: Registry; of: Map<string, StandingDrawing | undefined> }>
    | undefined
  /** One object for as long as the same item stands: a host tells by it whether to draw anew. */
  private readonly stood = new WeakMap<DrawingItem, StandingDrawing>()

  constructor(ctx: Context) {
    super(ctx, ShellService.provide)
    const { dynamis } = ctx
    for (const slot of SLOT_NAMES) this.views.set(slot, viewOf(dynamis.registry(), slot))
    dynamis.put([...CONTRACTS.map(contract => declare(contract)), ...shippedPhrases()])
    dynamis.put(
      Object.entries(shellGuestForms).map(([point, item]) =>
        itemEntry({ point: GUEST_FORMS_POINT, key: point }, item, [], 'shell'),
      ),
    )
    ctx.on('dynamis-cordis/changed', registry => this.follow(registry))
  }

  contribute<K extends SlotName>(
    slot: K,
    item: ItemOf<K>,
    options: Readonly<{ lock?: true }> = {},
  ): () => unknown {
    const scope = hostedScopes.get(this.ctx.fiber) ?? []
    return this.put(slot, item.id, instance => [
      entryOf(slot, item, instance, scope, options.lock === true),
    ])
  }

  contributeAll<K extends Exclude<SlotName, 'pages'>>(
    slot: K,
    items: readonly ItemOf<K>[],
  ): () => unknown {
    if (items.length === 0) return () => undefined
    const scope = hostedScopes.get(this.ctx.fiber) ?? []
    const ids = items.map(item => item.id).join(', ')
    return this.put(slot, ids, instance =>
      items.map(item => entryOf(slot, item, instance, scope, false)),
    )
  }

  declare(contract: Contract): void {
    this.put('attached', contract.name, [declare(contract)])
  }

  declarePart(declaration: PartDeclaration): void {
    this.put('attached', declaration.name, instance => [
      checkedPart(declaration, partHostOf(instance.fiber)),
    ])
  }

  protected declareOwn(declarations: readonly PartDeclaration[]): void {
    const whole = declarations.some(declaration => declaration.name === 'shell.app')
    this.ctx.dynamis.put([
      ...declarations.map(declaration => checkedPart(declaration, 'shell')),
      ...(whole ? [tokensEntry('shell.app', {}, [], true)] : []),
    ])
  }

  putTokens(
    part: string,
    tokens: Readonly<Record<string, string>>,
    scope: Scope = [],
    files?: string,
  ): () => unknown {
    return this.ctx.dynamis.put([tokensEntry(part, tokens, scope, false, files)])
  }

  putStyle(part: string, style: PartStyle, scope: Scope = [], files?: string): () => unknown {
    return this.ctx.dynamis.put([styleEntry(part, style, scope, files)])
  }

  putRender<P>(
    part: string,
    render: PartRender<P>,
    scope: Scope = [],
    source?: DrawingSource,
  ): () => unknown {
    return this.putDrawing(RENDER_POINT, part, render as never, scope, source)
  }

  putDrawing(
    point: string,
    key: string,
    render: KeyRender,
    scope: Scope = [],
    source?: DrawingSource,
  ): () => unknown {
    return this.ctx.dynamis.put(instance => [
      renderEntry(point, key, render, scope, `${instance.fiber}#${instance.generation}`, source),
    ])
  }

  carries(_point: string): boolean | undefined {
    return undefined
  }

  form(): string | undefined {
    return undefined
  }

  described(): Described {
    const registry = this.registry()
    const catalog = list<Contract>(registry, CATALOG, null, [])
    const declared = catalog.kind === 'read' ? catalog.items : []
    const lent = list<ClientPort & { example?: string }>(registry, PORTS_POINT, null, [])
    const ports = (lent.kind === 'read' ? lent.items : [])
      .map(({ entry }) => ({
        key: entry.key,
        methods: entry.item.methods,
        ...(typeof entry.item.example === 'string' && { example: entry.item.example }),
      }))
      .sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))
    const parts = partsOn(registry, lookScope(this.scope.get(), this.worn))
    return {
      ...(ports.length > 0 && { ports }),
      points: declared
        .map(({ entry }) => {
          const dataKeys = this.dataKeysOf(entry.key)
          const form = this.guestForm(entry.key)
          const told = { name: entry.key, summary: entry.item.summary, contract: entry.item }
          return {
            ...told,
            ...(dataKeys !== undefined && { dataKeys }),
            ...(form !== undefined && { form: { takes: form.takes, example: form.example } }),
          }
        })
        .sort((left, right) => (left.name < right.name ? -1 : 1)),
      parts: (parts.kind === 'read' ? parts.parts : [])
        .map(({ name, label, summary, depths, within, closed }) => ({
          name,
          label,
          summary,
          depths,
          within,
          ...(closed !== null && { closed }),
        }))
        .sort((left, right) => (left.name < right.name ? -1 : 1)),
      troubles: [
        ...this.troubles(),
        ...Array.from(this.fellBack.values())
          .filter(({ still }) => still())
          .map(({ at: { point, key, id = '' } }) => ({
            point,
            key,
            id,
            at: [],
            given: FELL_BACK,
            allows: 'a drawing that draws without throwing: the built-in is drawn there instead',
          })),
      ],
    }
  }

  protected troubles(): readonly Trouble[] {
    return []
  }

  protected drawsAt(point: string, key: string): boolean {
    return this.standingDrawingAt(point, key, lookScope(this.scope.get(), this.worn)) !== undefined
  }

  guestForm(point: string): ClientGuestForm | undefined {
    const answer = ask<ClientGuestForm>(this.registry(), GUEST_FORMS_POINT, point, [])
    return answer.kind === 'one' ? answer.entry.item : undefined
  }

  lentPort(name: string): ClientPort | undefined {
    const answer = ask<ClientPort>(this.registry(), PORTS_POINT, name, [])
    return answer.kind === 'one' ? answer.entry.item : undefined
  }

  lentPortNames(): readonly string[] {
    const answer = list<ClientPort>(this.registry(), PORTS_POINT, null, [])
    const names = answer.kind === 'read' ? answer.items.map(({ entry }) => entry.key) : []
    return [...new Set(names)].sort()
  }

  handedPieces(): readonly Readonly<{ name: string; piece: ClientHandedPiece }>[] {
    const answer = list<ClientHandedPiece>(this.registry(), HANDED_POINT, null, deployment)
    return answer.kind === 'read'
      ? answer.items.map(({ entry }) => ({ name: entry.key, piece: entry.item }))
      : []
  }

  putItem(
    spot: Readonly<{ point: string; key: string; id?: string; rank?: number }>,
    item: object,
    scope: Scope = [],
    code = false,
  ): () => unknown {
    return this.ctx.dynamis.put(instance => [
      itemEntry(spot, item, scope, code ? `${instance.fiber}#${instance.generation}` : undefined),
    ])
  }

  itemAt<T>(point: string, key: string): T | undefined {
    const answer = ask<T>(this.registry(), point, key, lookScope(this.scope.get(), this.worn))
    return answer.kind === 'one' ? answer.entry.item : undefined
  }

  putLayout(key: string, item: LayoutItem, scope: Scope = []): () => unknown {
    return this.ctx.dynamis.put([layoutEntry(key, item, scope)])
  }

  putPhrase(key: string, item: PhraseItem, scope: Scope = []): () => unknown {
    return this.ctx.dynamis.put([phraseEntry(key, item, scope)])
  }

  putKey(action: string, item: KeyItem, scope: Scope = []): () => unknown {
    return this.ctx.dynamis.put([keyEntry(action, item, scope)])
  }

  personKeys(keys: PersonKeys): () => void {
    const held = this.personKeySources
    held.push(keys)
    const remove = (): void => void (held.includes(keys) && held.splice(held.indexOf(keys), 1))
    this.ctx.effect(() => remove, 'shell.person-keys')
    return remove
  }

  keyChanges(): Readonly<Record<string, string | null>> {
    const given = this.answer().keys
    const person = this.personKeySources.at(-1)?.changes()
    const made = this.keysMade
    if (made?.given === given && made.person === person) return made.keys
    const keys = { ...given, ...person }
    this.keysMade = { given, person, keys }
    return keys
  }

  /** Opens scope `name` under the caller; after `after`, what it puts stands by and takes that one's place in one step. */
  async host(
    name: string,
    apply: (shell: ShellService) => void,
    scope: Scope = [],
    after?: Hosted,
  ): Promise<Hosted> {
    let placed: Instance = { fiber: name, generation: 0 }
    const previous = after === undefined ? undefined : hostedFibers.get(after)
    const fiber = this.ctx.plugin({
      name,
      inject: [ShellService.provide, 'dynamis'],
      apply: (ctx: Context) => {
        hostedScopes.set(ctx.fiber, scope)
        ctx.dynamis.put(instance => ((placed = instance), []))
        apply(ctx.shell)
      },
    })
    if (previous !== undefined) this.ctx.dynamis.succeed(fiber, previous)
    try {
      await fiber
    } catch (error) {
      await fiber.dispose()
      throw error
    }
    if (previous !== undefined) {
      const rolled = this.ctx.dynamis.rollout(fiber)
      if (rolled.kind === 'refused') {
        await fiber.dispose()
        throw new Error(`the new generation could not take the place of the old: ${rolled.detail}`)
      }
    }
    const hosted: Hosted = {
      by: placed.fiber,
      dispose: () => fiber.dispose(),
      effects: () => report(this.registry(), placed),
    }
    hostedFibers.set(hosted, fiber)
    return hosted
  }

  changes(): Changes {
    return this.answer().changes
  }

  phrases(): readonly SayPhrase[] {
    return this.answer().phrases
  }

  private answer(): ChangesRead {
    const registry = this.registry()
    const tenant = this.scope.get()
    const look = this.worn
    let read = this.read
    if (read?.registry !== registry || read.tenant !== tenant || read.look !== look) {
      read = { registry, tenant, look, answer: this.readFor(lookScope(tenant, look)) }
      this.read = read
    }
    return read.answer
  }

  changesFor(asker: Scope): Changes {
    return this.readFor(asker).changes
  }

  private readFor(asker: Scope): ChangesRead {
    return readChanges(this.registry(), asker, ...this.tokenNames())
  }

  projection(range: ProjectionRange): Projection {
    const asker = lookScope(this.scope.get(), this.worn)
    return projectionOn(this.registry(), asker, range, ...this.tokenNames())
  }

  private tokenNames(): readonly [Known, Names] {
    const known: Known = name => this.knowsToken(name)
    const names: Names = () => this.dataKeysOf(TOKENS_POINT)?.map(token => token.name)
    return [known, names]
  }

  look(): string | undefined {
    return this.worn
  }

  wear(look: string | undefined): void {
    if (look === this.worn) return
    this.worn = look
    this.rescope()
  }

  drawn(part: string, builtIn: () => ReactNode, props: unknown): ReactNode {
    const plugin = this.partRenderPlugin(part)
    const given = {
      props: props as never,
      part: {
        [PART_ATTRIBUTE]: part,
        ...(plugin !== undefined && { [DRAWN_BY_ATTRIBUTE]: plugin }),
      },
      builtIn,
    }
    return this.fallingBack(
      () => this.changes().renders.get(part),
      render =>
        this.wrapTenantDrawing(plugin, render(given), { point: RENDER_POINT, key: part, id: '' }),
      builtIn,
      { point: RENDER_POINT, key: part },
    )
  }

  drawnAt(
    point: string,
    key: string,
    subject: unknown,
    generic: () => ReactNode,
    frame: (drawn: ReactNode) => ReactNode = drawn => drawn,
  ): ReactNode {
    const tenant = (): string | undefined => this.scope.get()
    return this.fallingBack(
      () => this.standingDrawingAt(point, key, lookScope(tenant(), this.worn)),
      stood => {
        const current = tenant()
        const plugin =
          current !== undefined && current !== '' && sameNames(stood.scope, tenantScope(current))
            ? guestPluginName(stood.by[0])
            : undefined
        return frame(
          this.wrapTenantDrawing(
            plugin,
            stood.item.render({ scope: current, subject: subject as never, generic }),
            { point, key, id: '' },
          ),
        )
      },
      generic,
      { point, key },
    )
  }

  drawingItem(point: string, key: string): DrawingItem | undefined {
    return this.standingDrawingAt(point, key, lookScope(this.scope.get(), this.worn))?.item
  }

  putChoice(point: string, keys: readonly string[], item: ChoiceItem, lock?: true): () => unknown {
    const scope = hostedScopes.get(this.ctx.fiber) ?? []
    return this.ctx.dynamis.put(({ fiber, generation }) =>
      keys.map(key => ({
        ...itemEntry({ point, key, id: item.id }, item, scope, `${fiber}#${generation}`),
        ...(lock === true && { lock: true as const }),
      })),
    )
  }

  choicesAt(point: string, keys: readonly string[]): Choices {
    const registry = this.registry()
    const asker = lookScope(this.scope.get(), this.worn)
    const asked = JSON.stringify([point, keys, asker])
    const held = this.offered.get(asked)
    if (held?.registry === registry) return held.read
    const fresh = choicesOn(registry, point, keys, asker, putBy)
    const read = held !== undefined && sameChoices(held.read, fresh) ? held.read : fresh
    this.offered.set(asked, { registry, read })
    return read
  }

  drawnChoice(
    point: string,
    spot: ChoiceSpot,
    subject: unknown,
    generic: (why: NotDrawn | null) => ReactNode,
  ): ReactNode {
    const { key, id } = spot
    const now = (): Choice | NotDrawn => namedChoice(this.choicesAt(point, [key]), spot)
    const drawn = (): Choice['item'] | undefined => {
      const found = now()
      return 'item' in found ? found.item : undefined
    }
    return this.fallingBack(
      drawn,
      item => {
        const found = now()
        const by = 'item' in found ? found.by : OFFICIAL
        return this.wrapTenantDrawing(
          by.kind === 'plugin' ? by.name : undefined,
          item.render({
            scope: this.scope.get(),
            subject: subject as never,
            generic: () => generic(null),
          }),
          { point, key, id },
        )
      },
      thrown => {
        const found = now()
        if (!('item' in found)) return generic(found)
        const { by, title } = found
        const reason = thrown === undefined ? '' : reasonOf(thrown.error)
        return generic({ kind: 'threw', by, title, reason })
      },
      { point, key, id },
    )
  }

  protected wrapTenantDrawing(
    _plugin: string | undefined,
    drawn: ReactNode,
    _spot?: Readonly<{ point: string; key: string; id: string }>,
  ): ReactNode {
    return drawn
  }

  private partRenderPlugin(part: string): string | undefined {
    const tenant = this.scope.get()
    if (tenant === undefined || tenant === '') return undefined
    const stood = this.changes().standing.find(
      each => each.point === RENDER_POINT && each.key === part,
    )
    if (stood === undefined || !sameNames(stood.scope, tenantScope(tenant))) return undefined
    return guestPluginName(stood.by[0])
  }

  tenantPluginAt(point: string, key: string, id: string): string | undefined {
    const tenant = this.scope.get()
    if (tenant === undefined || tenant === '') return undefined
    const wanted = tenantScope(tenant)
    const matches = this.registry().placed.filter(
      each =>
        each.point === point && each.key === key && each.id === id && sameNames(each.scope, wanted),
    )
    return guestPluginName(matches.at(-1)?.instance.fiber)
  }

  private standingDrawingAt(point: string, key: string, asker: Scope): StandingDrawing | undefined {
    const registry = this.registry()
    if (this.drawings?.registry !== registry) this.drawings = { registry, of: new Map() }
    const known = JSON.stringify([point, key, asker])
    const { of } = this.drawings
    if (of.has(known)) return of.get(known)
    const found = this.asItStood(standingDrawing(registry, point, key, asker))
    of.set(known, found)
    return found
  }

  private asItStood(now: StandingDrawing | undefined): StandingDrawing | undefined {
    if (now === undefined) return undefined
    const was = this.stood.get(now.item)
    if (was !== undefined && sameNames(was.scope, now.scope) && sameNames(was.by, now.by))
      return was
    this.stood.set(now.item, now)
    return now
  }

  protected fallingBack<D>(
    pick: () => D | undefined,
    put: (drawing: D) => ReactNode,
    fallback: (thrown?: Thrown) => ReactNode,
    at?: DrawnAt,
  ): ReactNode {
    const drawing = pick()
    if (drawing === undefined) return fallback()
    try {
      return put(drawing)
    } catch (error) {
      if (at !== undefined) this.fellBackAt(at, () => pick() === drawing)
      return fallback({ error })
    }
  }

  /** A drawing threw where it drew: the built-in is drawn there instead, and the tree says so while that drawing still stands there. */
  protected fellBackAt(at: DrawnAt, still: () => boolean): void {
    const known = `${at.point}\n${at.key}\n${at.id ?? ''}`
    if (this.fellBack.get(known)?.still() === true) return
    this.fellBack.set(known, { at, still })
    this.notifyAdoptions()
  }

  protected notifyAdoptions(): void {
    queueMicrotask(() => {
      for (const listener of Array.from(this.adoptionWatchers)) listener()
    })
  }

  watchChanges(listener: () => void): () => void {
    this.changeWatchers.add(listener)
    return () => void this.changeWatchers.delete(listener)
  }

  protected rescope(): void {
    this.follow(this.registry())
  }

  protected knowsToken(_name: string): boolean {
    return false
  }

  protected dataKeysOf(
    _point: string,
  ): readonly Readonly<{ name: string; now: string | null }>[] | undefined {
    return undefined
  }

  items<K extends SlotName>(slot: K): readonly ItemOf<K>[] {
    return (this.views.get(slot) as SlotView<K>).items
  }

  conflicts(slot: SlotName): readonly SlotConflict[] {
    return (this.views.get(slot) as SlotView).conflicts
  }

  subscribe(slot: SlotName, listener: () => void): () => void {
    const watcher = { slot, listener }
    this.watchers.add(watcher)
    return () => void this.watchers.delete(watcher)
  }

  registry(): Registry {
    return this.ctx.dynamis.registry()
  }

  require(module: string, references: Readonly<Record<string, Reference>>): void {
    this.ctx.effect(() => {
      this.required.set(module, references)
      this.adopted = undefined
      return () => {
        this.required.delete(module)
        this.adopted = undefined
      }
    }, 'shell.require')
  }

  adoption(module: string): Adoption | undefined {
    const references = this.required.get(module)
    if (references === undefined) return undefined
    const registry = this.ctx.dynamis.registry()
    if (this.adopted?.registry !== registry) this.adopted = { registry, of: new Map() }
    const known = this.adopted.of.get(module)
    if (known !== undefined) return known
    const made = adoptOn(registry, references)
    this.adopted.of.set(module, made)
    return made
  }

  fallen(): readonly Fallen[] {
    return Array.from(this.fell, ([name, fallen]) => ({ name, ...fallen })).sort((left, right) =>
      left.name < right.name ? -1 : 1,
    )
  }

  markStart(name: string, outcome: Fallen['why'] | 'started' | 'gone', label?: string): void {
    const before = this.fell.get(name)?.why
    const after = outcome === 'threw' || outcome === 'held' ? outcome : undefined
    if (after === undefined) this.fell.delete(name)
    else this.fell.set(name, { why: after, ...(label !== undefined && { label }) })
    if (after === 'threw') this.ctx.logger.warn(`shell: the module ${name} threw while it started`)
    if (after === before) return
    for (const listener of Array.from(this.adoptionWatchers)) listener()
  }

  offer<T>(key: ServiceKey<T>, value: NoInfer<T>): void {
    this.ctx.dynamis.put(instance => [
      declare(offered(key)),
      {
        point: key,
        key: '',
        id: '',
        scope: [],
        rank: 0,
        digest: `${instance.fiber}#${instance.generation}`,
        item: value,
      },
    ])
  }

  owner(slot: Exclude<SlotName, 'attached'>, id: string): string | undefined {
    const point = `shell.${slot}`
    return this.ctx.dynamis
      .registry()
      .placed.find(
        placed => placed.point === point && placed.id === (slots[slot].kind === 'one' ? '' : id),
      )?.instance.fiber
  }

  watchAdoptions(listener: () => void): () => void {
    this.adoptionWatchers.add(listener)
    return () => void this.adoptionWatchers.delete(listener)
  }

  private put(slot: SlotName, id: string, made: Made): () => unknown {
    try {
      return this.ctx.dynamis.put(made)
    } catch (error) {
      if (!(error instanceof DynamisRefused)) throw error
      const reason = error.reason === 'held' ? 'duplicate' : 'invalid'
      throw new ShellAssemblyError(slot, id, reason, error.message)
    }
  }

  private follow(registry: Registry): void {
    const order = this.changes().layouts['shell.pages']
    const asker = lookScope(this.scope.get(), this.worn)
    const changed = SLOT_NAMES.filter(slot => {
      const read = viewOf(registry, slot, asker)
      const fresh = slot === 'pages' ? { ...read, items: laidOut(read.items, order) } : read
      if (sameView(this.views.get(slot) as SlotView, fresh)) return false
      this.views.set(slot, fresh)
      return true
    })
    for (const watcher of Array.from(this.watchers)) {
      if (!changed.includes(watcher.slot)) continue
      try {
        watcher.listener()
      } catch {
        this.ctx.logger.warn(`shell: a watcher of ${watcher.slot} threw`)
      }
    }
    for (const listener of Array.from(this.adoptionWatchers)) {
      try {
        listener()
      } catch {
        this.ctx.logger.warn('shell: a watcher of the adoptions threw')
      }
    }
    for (const listener of Array.from(this.changeWatchers)) {
      try {
        listener()
      } catch {
        this.ctx.logger.warn('shell: a watcher of the changes threw')
      }
    }
  }

  toast(toast: Toast): void {
    this.handOver(this.toasts(), this.toastCallers, 'shell.toast', (board, caller) =>
      board.show(caller, toast),
    )
  }

  figure(report: FigureReport): void {
    this.handOver(this.figures(), this.figureCallers, 'shell.figure', (board, caller) =>
      board.report(caller, report),
    )
  }

  private handOver<B extends Withdrawing>(
    board: B | undefined,
    callers: WeakSet<object>,
    label: string,
    give: (board: B, caller: object) => void,
  ): void {
    if (board === undefined) return
    const caller = this.ctx.fiber
    if (caller.committed === undefined) return
    if (!callers.has(caller) && !this.bindTakeDown(caller, board, callers, label)) return
    give(board, caller)
  }

  private bindTakeDown(
    caller: object,
    board: Withdrawing,
    callers: WeakSet<object>,
    label: string,
  ): boolean {
    try {
      this.ctx.effect(() => {
        callers.add(caller)
        return () => {
          callers.delete(caller)
          board.withdraw(caller)
        }
      }, label)
      return true
    } catch (error) {
      if (error instanceof CordisError && error.code === 'INACTIVE_EFFECT') return false
      throw error
    }
  }

  abstract navigate(pageId: string, subject?: string): void

  protected face(): 'front' | 'back' {
    return 'front'
  }

  protected turn(): void {
    return undefined
  }

  protected home(): void {
    return undefined
  }

  protected bringUp(
    pageId: string,
    subject: string | undefined,
    show: (pageId: string, subject?: string) => void,
  ): void {
    if (!this.items('pages').some(page => page.id === pageId)) return
    if (this.face() === 'back') this.turn()
    show(pageId, subject)
  }

  get page(): Readonly<{
    get(): string | undefined
    subscribe(listener: (page: string | undefined) => void): () => void
  }> {
    return NO_PAGE
  }

  abstract attached(anchor: string, subject: string): ReactNode

  abstract arranged(anchor: string, subject: string, layout: AttachedLayout): ReactNode

  protected toasts(): ToastBoard | undefined {
    return undefined
  }

  protected figures(): FigureBoard | undefined {
    return undefined
  }
}
export const shellKey = ShellService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    shell: ShellService
  }
}

export { defineUiModule, type Provide, type UiModuleDefinition } from './ui-module.ts'
