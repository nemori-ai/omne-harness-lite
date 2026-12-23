import {
  barredHold,
  type ActReport,
  type BrowserDestination,
  type BrowserIdentity,
  type BrowserStep,
  type BrowserTabId,
  type BrowserTarget,
  type ElementRef,
  type FillValue,
  type Matches,
  type OutlineItem,
  type PageBrief,
  type PageEvent,
  type PageFrame,
  type ReadPage,
  type SignInFacts,
  type StepOutcome,
  type TabHold,
  type TabInfo,
} from '@omne-harness/browser-contract'
import {
  Stopped,
  type BrowserBackend,
  type BrowserPolicy,
  type DocumentId,
  type DriverAction,
  type DriverPage,
  type NodeId,
  type Point,
  type ProcessLease,
  type ScopeKey,
  type Timers,
  type TreeNode,
} from './backend.ts'
import { attendedPages, typedOn, type Typed } from './attended.ts'
import type { BrowserDecisionOracle } from './decision-oracle.ts'
import { AGENT_HOLD, givenHold, takenBackHold, takenHold } from './hold.ts'
import type {
  BrowserInstance,
  ElementName,
  InstanceAnswer,
  InstanceRefusal,
  SecretAnswer,
  SecretRefusal,
  SecretResolver,
  TabInput,
} from './instance-types.ts'
import { PageWatch, type ViewRoom } from './page-watch.ts'
import { PersonSide, type HeldTab } from './person-side.ts'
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
import { idleReclaimable, nextIdleAt, type CapacityTab } from './capacity.ts'
import { BrowserProcess, quietly } from './process.ts'
import { cursorIndexOf, originOf, stepOutcomeOf, webAddress } from './outcomes.ts'
import { refNameOf, refOf, tabIdOf, tabNameOf } from './refs.ts'
import {
  sessionIdentity,
  TENANT_IDENTITY,
  TenantIdentity,
  type TenantIdentityKeep,
} from './tenant-identity.ts'

type Tab = HeldTab & {
  touched: number
  readonly secretly: Set<NodeId>
  /** The origin remembered values were typed into, while every page read since has had a sign-in form. */
  autofilled: string | undefined
  readonly identity: BrowserIdentity
  typed: Typed | undefined
  notes: PageEvent[]
  readonly page: DriverPage
  /** Where the agent last knew the page to be. */
  known: Readonly<{ url: string; title: string }>
  /** The hold the turn at work began under. */
  turnEpoch: number
  document: DocumentId | undefined
  serial: number
  shot: Shot | null
  waiting: number
  /** Calls off the rest that follows the last thing the agent did here; null while it rests. */
  rests: (() => void) | null
  chain: Promise<unknown>
}

/** Whether the turn of the agent at work on the tab still has it: a turn that was cut off never goes on, not even once
 * the tab is back. */
const inHand = (tab: Tab): boolean => !barredHold(tab.hold) && tab.turnEpoch === tab.epoch

const capacityOf = (tab: Tab): CapacityTab => ({
  id: tab.id,
  scope: tab.scope,
  kept: barredHold(tab.hold) || tab.watch.watched,
  touched: tab.touched,
  waiting: tab.waiting,
})
type Shot = Readonly<{ width: number; height: number }>
type TabUse = 'changes' | 'reads'
const CANVAS_SHARE = 0.35
/** Between two things an agent does in a page it thinks; longer than this, it is not at work there. */
const RESTS_AFTER_MS = 2_000

const done = <T>(value: T): InstanceAnswer<T> => ({ kind: 'done', value })
const rejected = (reason: InstanceRefusal, why?: string): InstanceAnswer<never> =>
  why === undefined ? { kind: 'rejected', reason } : { kind: 'rejected', reason, why }
const UNKNOWN: InstanceAnswer<never> = { kind: 'unknown' }
const heldAnswer = (hold: TabHold) =>
  rejected('conflict', hold.locked ? 'the person locked the tab' : 'the person has the tab')
const USED: PageEvent = { kind: 'person-used' }
const unread = (error: unknown): null => {
  if (error instanceof Stopped) return null
  throw error
}
const stoppedStep = (error: unknown): StepOutcome => {
  if (error instanceof Stopped) return refused('stopped')
  throw error
}
const MOVED: StepOutcome = { kind: 'refused', reason: 'moved', candidates: [] }
const refused = (
  reason: SecretRefusal | 'no-shot' | 'off-shot' | 'unsuitable' | 'stopped',
): StepOutcome => ({
  kind: 'refused',
  reason,
  candidates: [],
})

const NO_SECRET: SecretAnswer = { kind: 'refused', reason: 'no-secret' }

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
  readonly person: PersonSide<Tab>
  private idleSweep: (() => void) | undefined
  private idleAt: number | undefined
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
    this.person = new PersonSide<Tab>({
      tabOf: id => this.personTab(id),
      used: tab => this.used(tab),
      moved: tab => {
        this.touched(tab)
        this.changed()
      },
      timers,
      retryMs: options.policy.lapseRetryMs,
    })
    this.tenant = new TenantIdentity(options.tenantIdentity, timers, {
      attended: () => attendedPages(this.open_.values()),
      kept: () => this.changed(),
    })
    this.process = new BrowserProcess({
      backend: options.backend,
      lease: options.lease,
      policy: options.policy,
      timers,
      quiet: () => this.open_.size === 0 && this.pending.size === 0,
      ended: () => {
        this.cancelSweep()
        for (const tab of this.open_.values()) this.taken(tab)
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
      barredHold(each.hold) ? Promise.resolve(heldAnswer(each.hold)) : work(each),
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
    this.atWork(tab)
    const turn = tab.chain.then(async (): Promise<InstanceAnswer<T>> => {
      if (this.open_.get(tab.id) !== tab) return rejected('closed')
      tab.turnEpoch = tab.epoch
      try {
        return await work(tab)
      } catch (error) {
        if (error instanceof Stopped) return heldAnswer(tab.hold)
        return lost === 'closed' ? rejected('closed') : UNKNOWN
      }
    })
    tab.chain = quietly(turn)
    try {
      return await turn
    } finally {
      tab.waiting -= 1
      if (tab.waiting === 0) this.restsSoon(tab)
      this.touched(tab)
      this.process.considerIdle()
      if (use === 'changes') this.changed()
    }
  }

  /** The agent does one thing after another: between two of them it still is at work. */
  private atWork(tab: Tab): void {
    tab.rests?.()
    if (tab.rests === null) this.changed()
    tab.rests = () => undefined
  }

  private restsSoon(tab: Tab): void {
    tab.rests = this.timers.after(RESTS_AFTER_MS, () => {
      tab.rests = null
      if (this.open_.get(tab.id) === tab) this.changed()
    })
  }

  private changed(): void {
    for (const listener of this.listeners) listener()
  }

  private drain(tab: Tab): readonly PageEvent[] {
    return [...tab.notes.splice(0), ...tab.page.drain()]
  }

  /** The person had the page: what it did meanwhile is theirs, and nothing seen before holds. */
  private used(tab: Tab): void {
    this.drain(tab)
    tab.notes.push(USED)
    this.spendShot(tab)
  }

  private async facts(tab: Tab) {
    tab.known = await tab.page.facts()
    return tab.known
  }

  private briefUnread(tab: Tab): PageBrief {
    const nothing = { outline: [], more: 0, events: [], challenge: null }
    return { tab: tab.id, ...tab.known, ...nothing, stopped: true }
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
      this.facts(tab),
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
    if ((await tab.page.go(destination)) === 'unknown') return UNKNOWN
    try {
      return done(await this.brief(tab))
    } catch (error) {
      if (!(error instanceof Stopped)) throw error
      return done(this.briefUnread(tab))
    }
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
    scope: ScopeKey,
    query: string,
    role: string | null,
    candidates: readonly OutlineItem[],
    limit: number,
  ): Promise<readonly string[] | null> {
    if (this.decisions?.rerank === undefined || candidates.length < 2) return null
    return this.decisions.rerank({ scope, query, role, candidates, limit }).catch(() => null)
  }

  private async targetByName(tab: Tab, role: string, name: string): Promise<NodeId | StepOutcome> {
    await this.refresh(tab)
    const matches = (await this.treeOf(tab)).filter(
      each => each.role === role && each.name === name,
    )
    if (matches.length === 1 && matches[0] !== undefined) return matches[0].node
    const candidates = matches.map(each => itemOf(each, this.refFor(tab)))
    const query = `${role} ${name}`
    const ranked = await this.rerankCandidates(tab.scope, query, role, candidates.slice(0, 16), 1)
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
    tab.typed = typedOn(destination)
    if (answer.remembered) tab.autofilled = originOf((await tab.page.facts()).url)
    return outcome
  }

  private async placeFor(
    scope: ScopeKey,
    identity: BrowserIdentity,
    hold: TabHold,
    returnAfterMs: number | null,
  ): Promise<Tab | InstanceAnswer<never>> {
    const up = await this.process.ensureUp()
    if (typeof up === 'string') return this.refusalFor(scope) ?? rejected(up)
    if (identity === 'tenant' && (await this.tenant.ready(up.driver)) === 'unavailable')
      return rejected('unavailable', 'the login state of the tenant cannot be read')
    const refused = this.refusalFor(scope)
    if (refused !== undefined) return refused
    if (this.process.current() !== up)
      return rejected('closed', 'the browser process ended while starting')
    if (this.open_.size + this.pending.size >= this.policy.tabsPerTenant) await this.reclaimIdle()
    if (this.open_.size + this.pending.size >= this.policy.tabsPerTenant)
      return rejected('capacity')
    this.opened += 1
    const id = tabIdOf(this.incarnation, up.generation, this.opened)
    this.pending.set(id, scope)
    this.process.considerIdle()
    up.driver.onOpened((opener, page) => this.adoptOpened(opener, page))
    const named = identity === 'tenant' ? TENANT_IDENTITY : sessionIdentity(scope)
    let made: Tab | undefined
    const gate = () => made !== undefined && inHand(made)
    const page = await up.driver.open(named, gate).catch(() => undefined)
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
    made = this.keepTab({ id, scope, identity, page, returnAfterMs }, hold)
    return made
  }

  private keepTab(
    of: Pick<Tab, 'id' | 'scope' | 'identity' | 'page' | 'returnAfterMs'>,
    hold: TabHold,
  ): Tab {
    const tab: Tab = {
      ...of,
      hold: AGENT_HOLD,
      epoch: 0,
      turnEpoch: 0,
      personAt: 0,
      interrupted: false,
      owed: null,
      lapse: undefined,
      attended: false,
      batch: undefined,
      watch: new PageWatch(of.page, () => this.touched(tab)),
      known: { url: '', title: '' },
      touched: /* wall-clock: operation-timing -- idle time of a tab */ Date.now(),
      secretly: new Set(),
      autofilled: undefined,
      typed: undefined,
      notes: [],
      document: undefined,
      serial: 0,
      shot: null,
      waiting: 0,
      rests: null,
      chain: Promise.resolve(),
    }
    this.open_.set(of.id, tab)
    of.page.onNews(news => {
      if (news.kind === 'closed') return this.discard(tab)
      tab.watch.tell(news)
      if (news.kind === 'face') this.changed()
    })
    this.person.move(tab, hold)
    return tab
  }

  /** A window a page opened for the person: a tab beside it, in their hands too. None when there is no room. */
  private adoptOpened(opener: DriverPage, page: DriverPage): (() => boolean) | undefined {
    const by = [...this.open_.values()].find(tab => tab.page === opener)
    const up = this.process.current()
    if (by === undefined || up === undefined || !by.attended) return undefined
    if (this.open_.size + this.pending.size >= this.policy.tabsPerTenant) return undefined
    this.opened += 1
    const { scope, identity, returnAfterMs } = by
    const id = tabIdOf(this.incarnation, up.generation, this.opened)
    const { hold } = takenHold(AGENT_HOLD)
    const tab = this.keepTab({ id, scope, identity, page, returnAfterMs }, hold)
    tab.attended = true
    return () => inHand(tab)
  }

  private touched(tab: Tab): void {
    tab.touched = /* wall-clock: operation-timing -- idle time of a tab */ Date.now()
    this.scheduleSweep()
  }

  /** Off the list of tabs, with those who watch it told. */
  private taken(tab: Tab): void {
    this.open_.delete(tab.id)
    tab.rests?.()
    this.person.drop(tab)
  }

  private discard(tab: Tab): void {
    this.taken(tab)
    void quietly(tab.page.close())
    this.changed()
    this.scheduleSweep()
    this.process.considerIdle()
  }

  private async openNew(
    scope: ScopeKey,
    url: string,
    identity: BrowserIdentity,
  ): Promise<InstanceAnswer<PageBrief>> {
    const made = await this.placeFor(scope, identity, AGENT_HOLD, null)
    if (!('page' in made)) return made
    made.known = { url, title: '' }
    return this.onTab(scope, made.id, 'unknown', 'changes', tab => this.navigate(tab, { url }))
  }

  async openForPerson(
    scope: ScopeKey,
    { url, identity, returnAfterMs }: Parameters<BrowserInstance['openForPerson']>[1],
  ): Promise<InstanceAnswer<BrowserTabId>> {
    if (url !== null && !webAddress(url)) return rejected('invalidInput')
    const refused = this.refusalFor(scope)
    if (refused !== undefined) return refused
    const { hold } = takenHold(AGENT_HOLD)
    const made = await this.placeFor(scope, identity, hold, returnAfterMs)
    if (!('page' in made)) return made
    await this.person.take(made.id, returnAfterMs)
    if (url !== null) await quietly(made.page.use([{ act: 'visit', url }]))
    return done(made.id)
  }

  async closeForPerson(id: BrowserTabId) {
    const tab = this.personTab(id)
    if (tab === undefined) return 'not-found'
    const notice = barredHold(tab.hold) ? null : `${tab.id}/closed`
    this.discard(tab)
    return { scope: tab.scope, notice }
  }

  watch(id: BrowserTabId, room: ViewRoom, signal: AbortSignal) {
    return this.personTab(id)?.watch.watch(room, signal)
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
    scope: ScopeKey,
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
    const rankedRefs = await this.rerankCandidates(scope, query, role, pool.slice(0, 32), 8)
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
      const reranked = await this.semanticFind(scope, nodes, query, role, ref, found.items)
      return done({ tab: each.id, items: reranked ?? found.items, more: found.more })
    })
  }

  async read(
    scope: ScopeKey,
    { tab, what, scope: within, cursor, limit }: Parameters<BrowserInstance['read']>[1],
  ) {
    const start = cursor === null ? 0 : cursorIndexOf(cursor)
    if (start === undefined) return rejected('invalidInput')
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1))
      return rejected('invalidInput')
    const size = Math.min(limit ?? this.policy.readChars, this.policy.readCharsMax)
    return this.onTab(scope, tab, 'closed', 'reads', async each => {
      const node = within === null ? null : await this.resolve(each, within)
      if (node === 'stale') return rejected('notFound', 'the element is no longer on the page')
      await this.refresh(each)
      const nodes =
        what === 'text' ? null : structureNodesOf(await this.treeOf(each), node, this.refFor(each))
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
      if (!inHand(each)) {
        outcomes.push(refused('stopped'))
        break
      }
      const outcome = await this.stepOn(each, step, shot).catch(stoppedStep)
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
      const { url, title } = await this.facts(each)
      const outcomes = await this.runSteps(each, steps, expect, this.spendShot(each))
      try {
        const scrolled = steps.some(step => step.do === 'scroll')
        return done(await this.reportOf(each, outcomes, { before, serial, scrolled }))
      } catch (error) {
        if (!(error instanceof Stopped)) throw error
        const nothing = { appeared: [], gone: 0, events: [], challenge: null, canvas: false }
        return done({
          tab: each.id,
          url,
          title,
          outcomes,
          ...nothing,
          unchanged: false,
          stopped: true as const,
        })
      }
    })
  }

  private async reportOf(
    each: Tab,
    outcomes: readonly StepOutcome[],
    was: Readonly<{ before: readonly TreeNode[]; serial: number; scrolled: boolean }>,
  ): Promise<ActReport> {
    await this.refresh(each)
    const after = await this.treeOf(each)
    const changes = changesBetween(was.before, after, this.refFor(each), this.policy.changeBytes)
    const [{ url, title }, challenge, canvasShare, viewport] = await Promise.all([
      this.facts(each),
      each.page.challenge(),
      each.page.canvasShare(),
      each.page.viewport ? each.page.viewport().catch(() => null) : Promise.resolve(null),
    ])
    const textChanges = textChangesBetween(was.before, after)
    return {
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
        !was.scrolled &&
        outcomes.every(o => o.kind === 'done') &&
        each.serial === was.serial &&
        sameTree(was.before, after),
      ...(viewport === null ? {} : { viewport }),
      ...(textChanges.length === 0 ? {} : { textChanges }),
    }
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
        this.taken(each)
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
        (barredHold(each.hold) ? Promise.resolve(each.known) : this.facts(each)).then(
          at => ({ tab: each.id, ...at, hold: each.hold }),
          () => undefined,
        ),
      ),
    )
    this.process.considerIdle()
    return done(facts.filter(each => each !== undefined))
  }

  async list() {
    const tabs = await Promise.all(
      [...this.open_.values()].map(async each => {
        const at = await each.page.facts().catch(() => undefined)
        const { id, hold, scope } = each
        const busy = each.rests !== null && !barredHold(hold)
        return at === undefined ? undefined : { tab: id, ...at, hold, scope, busy }
      }),
    )
    return tabs.filter(each => each !== undefined)
  }

  async give(
    scope: ScopeKey,
    { tab, token, returnAfterMs }: Parameters<BrowserInstance['give']>[1],
  ) {
    const found = this.tabFor(scope, tab)
    if (!('page' in found)) return found
    return this.turn(found, 'unknown', 'changes', async each => {
      if (givenHold(each.hold, token).kind === 'conflict') return heldAnswer(each.hold)
      const brief = inHand(each) ? await this.brief(each).catch(unread) : null
      const given = givenHold(each.hold, token)
      if (given.kind === 'conflict') return heldAnswer(each.hold)
      each.returnAfterMs = returnAfterMs
      this.person.move(each, given.hold)
      return done(brief ?? this.briefUnread(each))
    })
  }

  async takeBack(
    scope: ScopeKey,
    { tab, token, answered }: Parameters<BrowserInstance['takeBack']>[1],
  ) {
    const found = this.tabFor(scope, tab)
    if (!('page' in found)) return found
    return this.turn(found, 'unknown', 'changes', async each => {
      const taken = takenBackHold(each.hold, { token, answered })
      if (taken.kind === 'conflict') return heldAnswer(each.hold)
      if (taken.kind === 'moved') {
        this.person.move(each, taken.hold)
        if (taken.hold.holder === 'person') return heldAnswer(taken.hold)
        this.used(each)
        each.interrupted = false
        each.owed = null
      }
      const brief = inHand(each) ? await this.brief(each).catch(unread) : null
      return done(brief ?? this.briefUnread(each))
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
        this.taken(tab)
        void quietly(tab.page.close())
      }
    this.changed()
    const up = this.process.current()
    if (up !== undefined) await quietly(up.driver.forget(sessionIdentity(scope)))
    this.scheduleSweep()
    this.process.considerIdle()
  }

  /** Closes tabs left without any operation longer than tabIdleMs, except those a person holds or one with work waiting. */
  private async reclaimIdle(): Promise<void> {
    const now = /* wall-clock: operation-timing -- idle time of a tab */ Date.now()
    const closing: Tab[] = []
    for (const tab of this.open_.values()) {
      if (!idleReclaimable(capacityOf(tab), now, this.policy.tabIdleMs)) continue
      this.taken(tab)
      closing.push(tab)
    }
    await Promise.all(closing.map(tab => quietly(tab.page.close())))
    if (closing.length > 0) {
      this.changed()
      this.process.considerIdle()
    }
    this.scheduleSweep()
  }

  private cancelSweep(): void {
    this.idleSweep?.()
    this.idleSweep = undefined
    this.idleAt = undefined
  }

  private scheduleSweep(): void {
    const now = /* wall-clock: operation-timing -- idle time of a tab */ Date.now()
    const earliest = nextIdleAt([...this.open_.values()].map(capacityOf), this.policy.tabIdleMs)
    if (earliest === undefined) {
      this.cancelSweep()
      return
    }
    if ((this.idleAt ?? Number.POSITIVE_INFINITY) <= earliest) return
    this.cancelSweep()
    this.idleAt = earliest
    this.idleSweep = this.timers.after(Math.max(0, earliest - now), () => {
      this.idleSweep = undefined
      this.idleAt = undefined
      void this.reclaimIdle()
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
