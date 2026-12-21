import type { ActReport, BrowserDestination, BrowserIdentity, BrowserStep, BrowserTabId, BrowserTarget, ElementRef, FillValue, Matches, OutlineItem, PageBrief, PageEvent, PageFrame, ReadPage, SignInFacts, StepOutcome, TabHold, TabInfo } from '@omne-harness/browser-contract'
import type {
  BrowserBackend,
  BrowserPolicy,
  DocumentId,
  DriverAction,
  DriverOutcome,
  DriverPage,
  NodeId,
  Point,
  ProcessLease,
  ScopeKey,
  Timers,
  TreeNode,
} from './backend.ts'
import type { BrowserDecisionOracle } from './decision-oracle.ts'
import {
  AGENT_HOLD,
  givenBackHold,
  givenHold,
  hiddenHold,
  personHiddenHold,
  releasedHold,
  shownHold,
  takenBackHold,
} from './hold.ts'
import {
  changesBetween,
  itemOf,
  matchesFor,
  outlineOf,
  renderStructure,
  sameTree,
  signInFieldsOf,
  signInSubmitOf,
  structureNodesIn,
  structureNodesOf,
  textChangesBetween,
  type RefFor,
} from './outline.ts'
import { BrowserProcess, quietly } from './process.ts'
import { refNameOf, refOf, tabIdOf, tabNameOf } from './refs.ts'
import {
  sessionIdentity,
  TENANT_IDENTITY,
  TenantIdentity,
  type TenantIdentityKeep,
} from './tenant-identity.ts'

export type InstanceRefusal =
  | 'notFound'
  | 'closed'
  | 'conflict'
  | 'busy'
  | 'capacity'
  | 'unavailable'
  | 'invalidInput'
export type InstanceAnswer<T> =
  | { readonly kind: 'done'; readonly value: T }
  | { readonly kind: 'rejected'; readonly reason: InstanceRefusal; readonly why?: string }
  | { readonly kind: 'unknown' }

type TabInput = { readonly tab: BrowserTabId }
export type Knowing = 'yes' | 'no' | 'unknown'
export type Shown = 'shown' | 'not-present' | 'not-found' | 'failed'
export type CardAnswer = Readonly<{ token: string; waits: Knowing }>
export type GivenBack = 'returned' | 'card-waits' | 'not-found' | Readonly<{ ask: string }>
export type TabPicture = Readonly<{ info: TabInfo; frame: PageFrame }>
export type ElementName = Readonly<{ role: string; name: string }>
export type TabWhere = Readonly<{ site: string; elements: readonly (ElementName | null)[] }>
export interface BrowserInstance {
  open(
    scope: ScopeKey,
    input: {
      readonly tab: BrowserTabId | null
      readonly destination: BrowserDestination
      readonly identity?: BrowserIdentity
    },
  ): Promise<InstanceAnswer<PageBrief>>
  find(
    scope: ScopeKey,
    input: TabInput & { readonly query: string; readonly role: string | null },
  ): Promise<InstanceAnswer<Matches>>
  read(
    scope: ScopeKey,
    input: TabInput & {
      readonly what: 'text' | 'structure'
      readonly scope: ElementRef | null
      readonly cursor: string | null
      readonly limit?: number
    },
  ): Promise<InstanceAnswer<ReadPage>>
  act(
    scope: ScopeKey,
    input: TabInput & { readonly steps: readonly BrowserStep[]; readonly expect?: string },
  ): Promise<InstanceAnswer<ActReport>>
  shot(
    scope: ScopeKey,
    input: TabInput & { readonly scope: ElementRef | null; readonly longSide: number },
  ): Promise<InstanceAnswer<PageFrame>>
  tabs(
    scope: ScopeKey,
    input: { readonly close: BrowserTabId | null },
  ): Promise<InstanceAnswer<readonly TabInfo[]>>
  give(
    scope: ScopeKey,
    input: TabInput & { readonly token: string },
  ): Promise<InstanceAnswer<PageBrief>>
  takeBack(
    scope: ScopeKey,
    input: TabInput & { readonly token: string },
  ): Promise<InstanceAnswer<PageBrief>>
  signInFacts(scope: ScopeKey, input: TabInput): Promise<InstanceAnswer<SignInFacts>>
  show(tab: BrowserTabId, present: Knowing): Promise<Shown>
  hide(tab: BrowserTabId): Promise<'hidden' | 'not-found'>
  /** A tab held for a card goes back only with an answer about that very card, asked for first. */
  giveBack(tab: BrowserTabId, card: CardAnswer | null): Promise<GivenBack>
  picture(tab: BrowserTabId): Promise<TabPicture | 'not-found'>
  onChange(listener: () => void): () => void
  release(scope: ScopeKey): Promise<void>
  clearTenantIdentity(): Promise<'cleared' | 'unavailable'>
  /** The holder lets go of the tenant: the process stops and the instance answers no more. */
  stop(): Promise<void>
  /** Where a tab is now and what each reference names there, null if gone; undefined if unknown. */
  where(tab: BrowserTabId, refs: readonly ElementRef[]): Promise<TabWhere | undefined>
}

type Tab = {
  readonly id: BrowserTabId
  hold: TabHold
  touched: number
  readonly secretly: Set<NodeId>
  /** The origin remembered values were typed into, while every page read since has had a sign-in form. */
  autofilled: string | undefined
  notes: PageEvent[]
  readonly scope: ScopeKey
  readonly page: DriverPage
  document: DocumentId | undefined
  serial: number
  shot: Shot | null
  waiting: number
  chain: Promise<unknown>
}

type Shot = Readonly<{ width: number; height: number }>
type TabUse = 'changes' | 'reads'
const CANVAS_SHARE = 0.35

const done = <T>(value: T): InstanceAnswer<T> => ({ kind: 'done', value })
const rejected = (reason: InstanceRefusal, why?: string): InstanceAnswer<never> =>
  why === undefined ? { kind: 'rejected', reason } : { kind: 'rejected', reason, why }
const UNKNOWN: InstanceAnswer<never> = { kind: 'unknown' }
const AGENT: TabHold = AGENT_HOLD
const HELD = rejected('conflict', 'the person has the tab')
const USED: PageEvent = { kind: 'person-used' }
const PERSON_PICTURE_SIDE = 1280
const MOVED: StepOutcome = { kind: 'refused', reason: 'moved', candidates: [] }
const refused = (reason: SecretRefusal | 'no-shot' | 'off-shot' | 'unsuitable'): StepOutcome => ({
  kind: 'refused',
  reason,
  candidates: [],
})

type SecretRefusal = 'wrong-destination' | 'no-secret'
export type SecretAnswer =
  | { readonly kind: 'secret'; readonly text: string; readonly remembered: boolean }
  | { readonly kind: 'refused'; readonly reason: SecretRefusal }
export type SecretResolver = (input: {
  readonly scope: ScopeKey
  readonly reference: string
  readonly destination: string
}) => Promise<SecretAnswer>
const NO_SECRET: SecretAnswer = { kind: 'refused', reason: 'no-secret' }

function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin
  } catch {
    return undefined
  }
}
const CHARS = /^(0|[1-9]\d{0,9})$/


function webAddress(url: string): boolean {
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

function stepOutcomeOf(outcome: DriverOutcome, ref: RefFor): StepOutcome {
  switch (outcome.kind) {
    case 'done':
    case 'unknown':
      return { kind: outcome.kind }
    case 'obscured':
      return {
        kind: 'refused',
        reason: 'obscured',
        candidates: outcome.by === null ? [] : [itemOf(outcome.by, ref)],
      }
    case 'no-option':
      return { kind: 'refused', reason: 'not-found', candidates: [] }
    case 'disabled':
    case 'unsuitable':
      return { kind: 'refused', reason: outcome.kind, candidates: [] }
  }
}

class TabbedInstance implements BrowserInstance {
  private readonly open_ = new Map<BrowserTabId, Tab>()
  private readonly pending = new Map<BrowserTabId, ScopeKey>()
  private readonly released = new Set<ScopeKey>()
  private readonly policy: BrowserPolicy
  private readonly clock: () => string
  private readonly process: BrowserProcess
  private readonly incarnation: string
  private readonly secrets: SecretResolver
  private readonly tenant: TenantIdentity
  private readonly decisions: BrowserDecisionOracle | undefined
  private readonly listeners = new Set<() => void>()
  private readonly timers: Timers
  private idleSweep: (() => void) | undefined
  private opened = 0

  constructor(options: Parameters<typeof createBrowserInstance>[0]) {
    this.policy = options.policy
    this.clock = options.clock
    this.incarnation = options.incarnation
    this.secrets = options.secrets
    this.decisions = options.decisions
    const timers = options.timers ?? {
      after(ms, run) {
        const timer = setTimeout(run, ms)
        return () => clearTimeout(timer)
      },
    }
    this.timers = timers
    this.tenant = new TenantIdentity(options.tenantIdentity, timers)
    this.process = new BrowserProcess({
      backend: options.backend,
      lease: options.lease,
      policy: options.policy,
      timers,
      quiet: () => this.open_.size === 0 && this.pending.size === 0,
      ended: () => {
        this.cancelSweep()
        this.open_.clear()
        this.pending.clear()
        this.tenant.ended()
        this.changed()
      },
      settle: () => this.tenant.keep(),
    })
  }

  /** The order of the entry: stopped, the tripwire, the scope, then the tab's generation, owner and queue. */
  private refusalFor(scope: ScopeKey): InstanceAnswer<never> | undefined {
    if (this.process.stopped) return rejected('unavailable', 'the holder let go of the tenant')
    if (this.process.tripped !== undefined)
      return rejected('unavailable', `the seat tripwire was touched: ${this.process.tripped}`)
    if (this.released.has(scope)) return rejected('closed', 'the scope was released')
    return undefined
  }

  private tabFor(scope: ScopeKey, id: BrowserTabId): Tab | InstanceAnswer<never> {
    const refused = this.refusalFor(scope)
    if (refused !== undefined) return refused
    const name = tabNameOf(id)
    if (name === undefined) return rejected('notFound')
    if (name.incarnation !== this.incarnation)
      return rejected('closed', 'the browser that had this tab is gone')
    if (name.generation > this.process.issued) return rejected('notFound')
    if (name.generation !== this.process.current()?.generation)
      return rejected('closed', 'the browser process that had this tab is gone')
    const tab = this.open_.get(id)
    if (tab === undefined || tab.scope !== scope) return rejected('notFound')
    if (tab.waiting >= this.policy.queuePerTab) return rejected('busy')
    return tab
  }

  private onTab<T>(
    scope: ScopeKey,
    id: BrowserTabId,
    lost: 'closed' | 'unknown',
    use: TabUse,
    work: (tab: Tab) => Promise<InstanceAnswer<T>>,
  ): Promise<InstanceAnswer<T>> {
    const tab = this.tabFor(scope, id)
    if (!('page' in tab)) return Promise.resolve(tab)
    return this.turn(tab, lost, use, each =>
      each.hold.holder === 'person' ? Promise.resolve(HELD) : work(each),
    )
  }

  /** One operation at a time on a tab, in the order they came. */
  private async turn<T>(
    tab: Tab,
    lost: 'closed' | 'unknown',
    use: TabUse,
    work: (tab: Tab) => Promise<InstanceAnswer<T>>,
  ): Promise<InstanceAnswer<T>> {
    tab.waiting += 1
    const turn = tab.chain.then(async (): Promise<InstanceAnswer<T>> => {
      if (this.open_.get(tab.id) !== tab) return rejected('closed')
      try {
        return await work(tab)
      } catch {
        return lost === 'closed' ? rejected('closed') : UNKNOWN
      }
    })
    tab.chain = quietly(turn)
    try {
      return await turn
    } finally {
      tab.waiting -= 1
      tab.touched = /* wall-clock: operation-timing -- idle time of a tab */ Date.now()
      this.scheduleSweep()
      this.process.considerIdle()
      if (use === 'changes') this.changed()
    }
  }

  private changed(): void {
    for (const listener of this.listeners) listener()
  }

  private watchHidden(tab: Tab): void {
    tab.page.onHidden(() => {
      tab.hold = personHiddenHold(tab.hold)
      this.changed()
    })
  }

  private drain(tab: Tab): readonly PageEvent[] {
    return [...tab.notes.splice(0), ...tab.page.drain()]
  }

  private async returned(tab: Tab): Promise<void> {
    const released = releasedHold(tab.hold)
    if (released.hide) await tab.page.hide()
    tab.hold = released.hold
    tab.notes.push(USED)
    this.spendShot(tab)
  }

  private personTab(id: BrowserTabId): Tab | undefined {
    const tab = this.open_.get(id)
    return tab !== undefined && this.refusalFor(tab.scope) === undefined ? tab : undefined
  }

  private async refresh(tab: Tab): Promise<void> {
    const document = await tab.page.document()
    if (document !== tab.document) {
      tab.document = document
      tab.serial += 1
      tab.secretly.clear()
      this.spendShot(tab)
    }
  }

  private spendShot(tab: Tab): Shot | null {
    const shot = tab.shot
    tab.shot = null
    return shot
  }

  private async seen(tab: Tab): Promise<readonly TreeNode[]> {
    const nodes = await tab.page.tree()
    if (signInFieldsOf(nodes).length === 0) tab.autofilled = undefined
    return nodes
  }

  private async treeOf(tab: Tab): Promise<readonly TreeNode[]> {
    return (await this.seen(tab)).map(node =>
      tab.secretly.has(node.node) ? { ...node, secret: true } : node,
    )
  }

  private refFor(tab: Tab): RefFor {
    return node => refOf(tab.id, tab.serial, node)
  }

  /** A reference is live while its document is the tab's and its node resolves into that document. */
  private async resolve(tab: Tab, ref: ElementRef): Promise<NodeId | 'stale'> {
    const name = refNameOf(ref)
    if (name === undefined || name.tab !== tab.id) return 'stale'
    await this.refresh(tab)
    if (name.document !== tab.serial) return 'stale'
    return (await tab.page.alive(name.node)) ? name.node : 'stale'
  }

  private async brief(tab: Tab): Promise<PageBrief> {
    await this.refresh(tab)
    const outline = outlineOf(await this.treeOf(tab), this.refFor(tab), this.policy.outlineBytes)
    const [{ url, title }, challenge, viewport] = await Promise.all([
      tab.page.facts(),
      tab.page.challenge(),
      tab.page.viewport ? tab.page.viewport().catch(() => null) : Promise.resolve(null),
    ])
    return {
      tab: tab.id,
      url,
      title,
      outline: outline.items,
      more: outline.more,
      events: this.drain(tab),
      challenge,
      ...(viewport === null ? {} : { viewport }),
    }
  }

  private async navigate(
    tab: Tab,
    destination: BrowserDestination,
  ): Promise<InstanceAnswer<PageBrief>> {
    this.spendShot(tab)
    return (await tab.page.go(destination)) === 'unknown' ? UNKNOWN : done(await this.brief(tab))
  }

  private async placed(
    tab: Tab,
    { x, y }: Readonly<{ x: number; y: number }>,
    shot: Shot | null,
  ): Promise<NodeId | Point | StepOutcome> {
    if (shot === null) return refused('no-shot')
    if (!(x >= 0 && y >= 0 && x < shot.width && y < shot.height)) return refused('off-shot')
    const point = { fx: x / shot.width, fy: y / shot.height }
    return (await tab.page.hit(point)) ?? point
  }

  private async rerankCandidates(
    query: string,
    role: string | null,
    candidates: readonly OutlineItem[],
    limit: number,
  ): Promise<readonly string[] | null> {
    if (this.decisions?.rerank === undefined || candidates.length < 2) return null
    return this.decisions.rerank({ query, role, candidates, limit }).catch(() => null)
  }

  private async targetByName(tab: Tab, role: string, name: string): Promise<NodeId | StepOutcome> {
    await this.refresh(tab)
    const matches = (await this.treeOf(tab)).filter(
      each => each.role === role && each.name === name,
    )
    if (matches.length === 1 && matches[0] !== undefined) return matches[0].node
    const candidates = matches.map(each => itemOf(each, this.refFor(tab)))
    const ranked = await this.rerankCandidates(`${role} ${name}`, role, candidates.slice(0, 16), 1)
    const picked =
      ranked?.[0] === undefined
        ? undefined
        : matches.find(each => this.refFor(tab)(each.node) === ranked[0])
    if (picked !== undefined) return picked.node
    return { kind: 'refused', reason: matches.length === 0 ? 'not-found' : 'ambiguous', candidates }
  }

  private async target(
    tab: Tab,
    on: BrowserTarget,
    shot: Shot | null,
  ): Promise<NodeId | Point | StepOutcome> {
    if (on.by === 'point') return this.placed(tab, on, shot)
    if (on.by === 'ref') {
      const node = await this.resolve(tab, on.ref)
      return node === 'stale' ? { kind: 'refused', reason: 'stale', candidates: [] } : node
    }
    return this.targetByName(tab, on.role, on.name)
  }

  private async scrollAction(
    tab: Tab,
    step: Extract<BrowserStep, { do: 'scroll' }>,
    shot: Shot | null,
  ): Promise<DriverAction | StepOutcome> {
    const dir = step.direction === undefined ? {} : { direction: step.direction }
    if (step.on === undefined) return { do: 'scroll', ...dir }
    const node = await this.target(tab, step.on, shot)
    if (typeof node === 'object') return 'kind' in node ? node : refused('unsuitable')
    return { do: 'scroll', node, ...dir }
  }

  private async pointedAction(
    tab: Tab,
    step: Exclude<BrowserStep, { do: 'wait' | 'press' | 'scroll' }>,
    shot: Shot | null,
  ): Promise<DriverAction | StepOutcome> {
    const node = await this.target(tab, step.on, shot)
    if (typeof node === 'object' && 'kind' in node) return node
    if (typeof node === 'object') {
      if (step.do === 'click') return { do: 'point', ...node }
      if (step.do === 'hover') return { do: 'hover-point', ...node }
      return refused('unsuitable')
    }
    if (step.do === 'fill') return this.fill(tab, node, step.value)
    if (step.do === 'select') return { do: 'select', node, option: step.option }
    return { do: step.do, node }
  }

  private async stepOn(tab: Tab, step: BrowserStep, shot: Shot | null): Promise<StepOutcome> {
    if (step.do === 'wait')
      return (await tab.page.appears(step.text, this.policy.waitMs))
        ? { kind: 'done' }
        : { kind: 'refused', reason: 'not-appeared', candidates: [] }
    const next: DriverAction | StepOutcome =
      step.do === 'press'
        ? { do: 'press', key: step.key }
        : step.do === 'scroll'
          ? await this.scrollAction(tab, step, shot)
          : await this.pointedAction(tab, step, shot)
    if ('kind' in next) return next
    return stepOutcomeOf(await tab.page.perform(next), this.refFor(tab))
  }

  private async fill(tab: Tab, node: NodeId, value: FillValue): Promise<StepOutcome> {
    const perform = async (text: string, secret: boolean) =>
      stepOutcomeOf(await tab.page.perform({ do: 'fill', node, text, secret }), this.refFor(tab))
    if (value.kind === 'text') return perform(value.text, false)
    const destination = await tab.page.frameOriginOf(node)
    if (destination === undefined) return refused('wrong-destination')
    const answer = await this.secrets({
      scope: tab.scope,
      reference: value.reference,
      destination,
    }).catch(() => NO_SECRET)
    if (answer.kind === 'refused') return refused(answer.reason)
    if ((await tab.page.frameOriginOf(node)) !== destination) return refused('wrong-destination')
    const outcome = await perform(answer.text, true)
    if (outcome.kind === 'refused') return outcome
    tab.secretly.add(node)
    if (answer.remembered) tab.autofilled = originOf((await tab.page.facts()).url)
    return outcome
  }

  private async openNew(
    scope: ScopeKey,
    url: string,
    identity: BrowserIdentity,
  ): Promise<InstanceAnswer<PageBrief>> {
    const up = await this.process.ensureUp()
    if (typeof up === 'string') return this.refusalFor(scope) ?? rejected(up)
    if (identity === 'tenant' && (await this.tenant.ready(up.driver)) === 'unavailable')
      return rejected('unavailable', 'the login state of the tenant cannot be read')
    const refused = this.refusalFor(scope)
    if (refused !== undefined) return refused
    if (this.process.current() !== up)
      return rejected('closed', 'the browser process ended while starting')
    if (this.open_.size + this.pending.size >= this.policy.tabsPerTenant) this.reclaimIdle()
    if (this.open_.size + this.pending.size >= this.policy.tabsPerTenant)
      return rejected('capacity')
    this.opened += 1
    const id = tabIdOf(this.incarnation, up.generation, this.opened)
    this.pending.set(id, scope)
    this.process.considerIdle()
    const named = identity === 'tenant' ? TENANT_IDENTITY : sessionIdentity(scope)
    const page = await up.driver.open(named).catch(() => undefined)
    this.pending.delete(id)
    const late =
      page === undefined || this.process.current() !== up
        ? rejected('closed', 'the browser process ended')
        : this.refusalFor(scope)
    if (page === undefined || late !== undefined) {
      if (page !== undefined) void quietly(page.close())
      this.process.considerIdle()
      return late ?? rejected('closed')
    }
    const made: Tab = {
      id,
      hold: AGENT,
      touched: /* wall-clock: operation-timing -- idle time of a tab */ Date.now(),
      secretly: new Set(),
      autofilled: undefined,
      notes: [],
      scope,
      page,
      document: undefined,
      serial: 0,
      shot: null,
      waiting: 0,
      chain: Promise.resolve(),
    }
    this.watchHidden(made)
    this.open_.set(id, made)
    this.scheduleSweep()
    return this.onTab(scope, id, 'unknown', 'changes', tab => this.navigate(tab, { url }))
  }

  async open(
    scope: ScopeKey,
    { tab, destination, identity = 'session' }: Parameters<BrowserInstance['open']>[1],
  ) {
    if ('url' in destination ? !webAddress(destination.url) : tab === null)
      return rejected('invalidInput')
    if (tab !== null)
      return this.onTab(scope, tab, 'unknown', 'changes', each => this.navigate(each, destination))
    return (
      this.refusalFor(scope) ??
      this.openNew(scope, (destination as { readonly url: string }).url, identity)
    )
  }

  private async semanticFind(
    nodes: readonly TreeNode[],
    query: string,
    role: string | null,
    ref: RefFor,
    lexical: readonly OutlineItem[],
  ): Promise<readonly OutlineItem[] | null> {
    if (lexical.length > 0 && lexical.length <= 8) return null
    const pool =
      lexical.length === 0
        ? outlineOf(nodes, ref, 12_000).items.filter(item => role === null || item.role === role)
        : lexical
    const rankedRefs = await this.rerankCandidates(query, role, pool.slice(0, 32), 8)
    if (rankedRefs === null || rankedRefs.length === 0) return null
    const byRef = new Map(pool.map(item => [item.ref, item]))
    const picked = rankedRefs
      .map(id => byRef.get(id))
      .filter((item): item is OutlineItem => item !== undefined)
    if (picked.length === 0) return null
    const rest = lexical.filter(item => !rankedRefs.includes(item.ref))
    return [...picked, ...rest].slice(0, Math.max(picked.length, lexical.length))
  }

  async find(scope: ScopeKey, { tab, query, role }: Parameters<BrowserInstance['find']>[1]) {
    if (query.trim() === '') return rejected('invalidInput')
    return this.onTab(scope, tab, 'closed', 'reads', async each => {
      await this.refresh(each)
      const nodes = await this.treeOf(each)
      const ref = this.refFor(each)
      const found = matchesFor(nodes, query, role, ref, this.policy.outlineBytes)
      const reranked = await this.semanticFind(nodes, query, role, ref, found.items)
      return done({ tab: each.id, items: reranked ?? found.items, more: found.more })
    })
  }

  async read(
    scope: ScopeKey,
    { tab, what, scope: within, cursor, limit }: Parameters<BrowserInstance['read']>[1],
  ) {
    const start = cursor === null ? 0 : CHARS.test(cursor) ? Number(cursor) : undefined
    if (start === undefined) return rejected('invalidInput')
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1))
      return rejected('invalidInput')
    const size = Math.min(limit ?? this.policy.readChars, this.policy.readCharsMax)
    return this.onTab(scope, tab, 'closed', 'reads', async each => {
      const node = within === null ? null : await this.resolve(each, within)
      if (node === 'stale') return rejected('notFound', 'the element is no longer on the page')
      await this.refresh(each)
      const nodes =
        what === 'text'
          ? null
          : structureNodesOf(await this.treeOf(each), node, this.refFor(each))
      const whole = nodes === null ? await each.page.text(node) : renderStructure(nodes)
      const end = start + size
      const content = whole.slice(start, end)
      return done({
        tab: each.id,
        what,
        content,
        cursor: end < whole.length ? String(end) : null,
        ...(nodes === null ? {} : { nodes: structureNodesIn(nodes, start, end) }),
      })
    })
  }

  private async runSteps(
    each: Tab,
    steps: readonly BrowserStep[],
    expect: string | undefined,
    initialShot: Shot | null,
  ): Promise<StepOutcome[]> {
    const outcomes: StepOutcome[] = []
    const site = async () => originOf((await each.page.facts()).url)
    const held = expect ?? (await site())
    let shot = initialShot
    for (const step of steps) {
      if (held === undefined || (await site()) !== held) {
        outcomes.push(MOVED)
        break
      }
      const outcome = await this.stepOn(each, step, shot)
      shot = null
      outcomes.push(outcome)
      if (outcome.kind !== 'done') break
    }
    return outcomes
  }

  async act(scope: ScopeKey, { tab, steps, expect }: Parameters<BrowserInstance['act']>[1]) {
    if (steps.length === 0) return rejected('invalidInput')
    return this.onTab(scope, tab, 'unknown', 'changes', async each => {
      await this.refresh(each)
      const serial = each.serial
      const before = await this.treeOf(each)
      const outcomes = await this.runSteps(each, steps, expect, this.spendShot(each))
      await this.refresh(each)
      const after = await this.treeOf(each)
      const changes = changesBetween(before, after, this.refFor(each), this.policy.changeBytes)
      const [{ url, title }, challenge, canvasShare, viewport] = await Promise.all([
        each.page.facts(),
        each.page.challenge(),
        each.page.canvasShare(),
        each.page.viewport ? each.page.viewport().catch(() => null) : Promise.resolve(null),
      ])
      const textChanges = textChangesBetween(before, after)
      const scrolled = steps.some(step => step.do === 'scroll')
      return done({
        tab: each.id,
        url,
        title,
        outcomes,
        appeared: changes.appeared,
        gone: changes.gone,
        events: this.drain(each),
        challenge,
        canvas: canvasShare >= CANVAS_SHARE,
        unchanged:
          !scrolled &&
          outcomes.every(o => o.kind === 'done') &&
          each.serial === serial &&
          sameTree(before, after),
        ...(viewport === null ? {} : { viewport }),
        ...(textChanges.length === 0 ? {} : { textChanges }),
      })
    })
  }

  async shot(
    scope: ScopeKey,
    { tab, scope: within, longSide }: Parameters<BrowserInstance['shot']>[1],
  ) {
    if (!Number.isSafeInteger(longSide) || longSide < 1) return rejected('invalidInput')
    return this.onTab(scope, tab, 'closed', 'reads', async each => {
      const node = within === null ? null : await this.resolve(each, within)
      if (node === 'stale') return rejected('notFound', 'the element is no longer on the page')
      await this.refresh(each)
      this.spendShot(each)
      const { width, height, bytes } = await each.page.picture(node, longSide)
      if (node === null) each.shot = { width, height }
      return done({
        tab: each.id,
        image: { width, height, mediaType: 'image/png' as const, bytes },
        takenAt: this.clock(),
      })
    })
  }

  async tabs(scope: ScopeKey, { close }: Parameters<BrowserInstance['tabs']>[1]) {
    if (close !== null) {
      const closed = await this.onTab(scope, close, 'closed', 'changes', async each => {
        this.open_.delete(each.id)
        await each.page.close()
        return done(null)
      })
      if (closed.kind !== 'done') return closed
    }
    const refused = this.refusalFor(scope)
    if (refused !== undefined) return refused
    const mine = [...this.open_.values()].filter(each => each.scope === scope)
    const facts = await Promise.all(
      mine.map(each =>
        each.page.facts().then(
          ({ url, title }) => ({ tab: each.id, url, title, hold: each.hold }),
          () => undefined,
        ),
      ),
    )
    this.process.considerIdle()
    return done(facts.filter(each => each !== undefined))
  }

  async give(scope: ScopeKey, { tab, token }: Parameters<BrowserInstance['give']>[1]) {
    const found = this.tabFor(scope, tab)
    if (!('page' in found)) return found
    return this.turn(found, 'unknown', 'changes', async each => {
      const given = givenHold(each.hold, token)
      if (given.kind === 'conflict') return HELD
      each.hold = given.hold
      return done(await this.brief(each))
    })
  }

  async takeBack(scope: ScopeKey, { tab, token }: Parameters<BrowserInstance['takeBack']>[1]) {
    const found = this.tabFor(scope, tab)
    if (!('page' in found)) return found
    return this.turn(found, 'unknown', 'changes', async each => {
      const taken = takenBackHold(each.hold, token)
      if (taken.kind === 'conflict')
        return rejected('conflict', 'the tab is held for another hand-off')
      if (taken.kind === 'moved') {
        if (taken.hide) await each.page.hide()
        each.hold = taken.hold
        each.notes.push(USED)
        this.spendShot(each)
      }
      return done(await this.brief(each))
    })
  }

  async signInFacts(scope: ScopeKey, { tab }: TabInput) {
    return this.onTab(scope, tab, 'closed', 'reads', async each => {
      await this.refresh(each)
      const nodes = await this.seen(each)
      const fields = signInFieldsOf(nodes)
      const { url } = await each.page.facts()
      if (fields.length === 0) return done<SignInFacts>({ kind: 'none', tab: each.id, url })
      const origin = originOf(url) ?? url
      const ref = this.refFor(each)
      const submitOf = signInSubmitOf(nodes)
      return done<SignInFacts>({
        kind: 'form',
        tab: each.id,
        origin,
        fields: fields.map(field => ({ name: field.name, ref: ref(field.node) })),
        submit: submitOf === undefined ? null : ref(submitOf),
        rememberedFailed: each.autofilled === origin,
      })
    })
  }

  async show(id: BrowserTabId, present: Knowing): Promise<Shown> {
    const tab = this.personTab(id)
    if (tab === undefined) return 'not-found'
    if (present !== 'yes') return 'not-present'
    const answer = await this.turn(tab, 'closed', 'changes', async each => {
      const before = each.hold
      const { held, shown } = shownHold(before)
      each.hold = held
      if (await each.page.show().catch(() => false)) {
        each.hold = shown
        return done('shown' as const)
      }
      each.hold = before
      return done('failed' as const)
    })
    return answer.kind === 'done' ? answer.value : 'not-found'
  }

  async hide(id: BrowserTabId) {
    const tab = this.personTab(id)
    if (tab === undefined) return 'not-found' as const
    const answer = await this.turn(tab, 'closed', 'changes', async each => {
      const hidden = hiddenHold(each.hold)
      if (hidden.hide) await each.page.hide()
      each.hold = hidden.hold
      return done('hidden' as const)
    })
    return answer.kind === 'done' ? answer.value : 'not-found'
  }

  async giveBack(id: BrowserTabId, card: CardAnswer | null): Promise<GivenBack> {
    const tab = this.personTab(id)
    if (tab === undefined) return 'not-found'
    const answer = await this.turn(
      tab,
      'closed',
      'changes',
      async (each): Promise<InstanceAnswer<GivenBack>> => {
        const back = givenBackHold(each.hold, card)
        if (back.kind === 'ask') return done({ ask: back.token })
        if (back.kind === 'card-waits') return done('card-waits')
        if (back.hide) await each.page.hide()
        each.hold = back.hold
        if (back.used) {
          each.notes.push(USED)
          this.spendShot(each)
        }
        return done('returned')
      },
    )
    return answer.kind === 'done' ? answer.value : 'not-found'
  }

  async picture(id: BrowserTabId): Promise<TabPicture | 'not-found'> {
    const tab = this.personTab(id)
    if (tab === undefined) return 'not-found'
    const answer = await this.turn(tab, 'closed', 'reads', async each => {
      const { width, height, bytes } = await each.page.picture(null, PERSON_PICTURE_SIDE)
      const { url, title } = await each.page.facts()
      const image = { width, height, mediaType: 'image/png' as const, bytes }
      const frame = { tab: each.id, image, takenAt: this.clock() }
      return done({ info: { tab: each.id, url, title, hold: each.hold }, frame })
    })
    return answer.kind === 'done' ? answer.value : 'not-found'
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  async release(scope: ScopeKey) {
    this.released.add(scope)
    for (const tab of this.open_.values())
      if (tab.scope === scope) {
        this.open_.delete(tab.id)
        void quietly(tab.page.close())
      }
    this.changed()
    const up = this.process.current()
    if (up !== undefined) await quietly(up.driver.forget(sessionIdentity(scope)))
    this.scheduleSweep()
    this.process.considerIdle()
  }

  /** Closes tabs left without any operation longer than tabIdleMs, except those a person holds. */
  private reclaimIdle(): boolean {
    const now = /* wall-clock: operation-timing -- idle time of a tab */ Date.now()
    let closed = false
    for (const tab of this.open_.values()) {
      if (tab.hold.holder === 'person' || now - tab.touched < this.policy.tabIdleMs) continue
      this.open_.delete(tab.id)
      void quietly(tab.page.close())
      closed = true
    }
    if (closed) {
      this.changed()
      this.process.considerIdle()
    }
    this.scheduleSweep()
    return closed
  }

  private cancelSweep(): void {
    this.idleSweep?.()
    this.idleSweep = undefined
  }

  private scheduleSweep(): void {
    if (this.idleSweep !== undefined) return
    if (![...this.open_.values()].some(tab => tab.hold.holder !== 'person')) return
    this.idleSweep = this.timers.after(this.policy.tabIdleMs, () => {
      this.idleSweep = undefined
      this.reclaimIdle()
    })
  }

  clearTenantIdentity() {
    return this.tenant.clear()
  }

  stop() {
    return this.process.stop()
  }

  async where(tab: BrowserTabId, refs: readonly ElementRef[]) {
    const known = this.open_.get(tab)
    if (known === undefined) return undefined
    try {
      const site = originOf((await known.page.facts()).url)
      return site === undefined
        ? undefined
        : { site, elements: await this.namesAsLastRead(known, refs) }
    } catch {
      return undefined
    }
  }

  private async namesAsLastRead(
    tab: Tab,
    refs: readonly ElementRef[],
  ): Promise<readonly (ElementName | null)[]> {
    if (refs.length === 0) return []
    const tree = (await tab.page.document()) === tab.document ? await this.treeOf(tab) : []
    return refs.map(ref => {
      const name = refNameOf(ref)
      const found =
        name?.tab === tab.id && name.document === tab.serial
          ? tree.find(each => each.node === name.node)
          : undefined
      return found === undefined ? null : { role: found.role, name: found.name }
    })
  }
}

export function createBrowserInstance(options: {
  readonly backend: BrowserBackend
  readonly lease: ProcessLease
  readonly policy: BrowserPolicy
  readonly timers?: Timers
  /** When a picture was taken, as the deployment's clock reads it. */
  readonly clock: () => string
  readonly incarnation: string
  readonly secrets: SecretResolver
  readonly tenantIdentity: TenantIdentityKeep
  readonly decisions?: BrowserDecisionOracle | undefined
}): BrowserInstance {
  return new TabbedInstance(options)
}
