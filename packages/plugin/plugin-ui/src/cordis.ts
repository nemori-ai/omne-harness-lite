import type { Plugin } from '@deepseek-ai/cordis'
import { createElement } from 'react'
import type { Backoff } from '@omne-harness/client-assembly'
import {
  NO_FLOOR,
  createLoader,
  floorKeyOf,
  heldOf,
  pluginOfFiber,
  pluginProtocol,
  standingOf,
  type FloorPort,
  type Listed,
  type Loader,
  type Member,
  type PluginProtocol,
} from '@omne-harness/plugin-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  lookScope,
  needPoint,
  FELL_BACK,
  needProtocol,
  serviceKey,
  tokensPutBy,
  tenantScope,
  type PointSink,
  type ServiceKey,
  type Hosted,
  type DrawnAt,
  type Trouble,
} from '@omne-harness/shell-contract'
import { defineUiModule, type ShellService } from '@omne-harness/shell-contract/cordis'
import { AsleepPlugins, type Asleep } from './asleep.ts'
import { followWanted, type Sleep } from './follow.ts'
import { keptDataOf } from './view/kept-data.ts'
import { operatorRowsOf } from './view/operator-rows.ts'
import { stockOf } from './view/stock.ts'
import {
  elsewhereOf,
  handedEntries,
  handedNames,
  installOn,
  runtimeText,
  lostOf,
  presentIn,
  type Code,
} from './install.ts'
import { createWear, memoryLookStore, type LookStore, type Wear } from './looks.ts'
import { createRefusals, failuresOf, systemClock, troublesOf, type Clock } from './refusals.ts'
import { createReporter, describedOf, reportsOf, type Reported, ladderOf } from './report.ts'
import { SKIN_CATEGORY, SKIN_TITLE, SkinPage } from './view/skin-page.tsx'
import { PLUGIN_CATEGORY, PLUGIN_TITLE, PluginPage } from './view/plugin-page.tsx'
import type { PluginGovernance } from './view/plugin-port.ts'

export type PluginUiOptions = Readonly<{
  backoff?: Backoff
  sleep?: Sleep
  code?: Code
  floor?: FloorPort
  /** Where the look a person chose is remembered; without one it lasts as long as this run. */
  looks?: LookStore
  /** The name this client goes by on the server; one of its own making when none is given. */
  clientId?: () => string
  reports?: boolean
  clock?: Clock
  governance?: ServiceKey<PluginGovernance>
}>

type Running = Readonly<{ quiet: () => void; stop: () => Promise<void> }>

const wearKey: ServiceKey<Wear> = serviceKey('plugin-ui.wear')
export const asleepPluginsKey: ServiceKey<Asleep> = serviceKey('plugin-ui.asleep')

const isSkin = (listed: Listed): boolean => listed.kind === 'skin'

const SILENT = Object.freeze({
  touch: () => undefined,
  anew: () => undefined,
  stop: () => undefined,
})

const formOf = (form: string | undefined) => (form === undefined ? {} : { form })

async function sendDown(
  reported: Reported,
  send: (told: Reported) => Promise<Readonly<{ outcome: string }>>,
): Promise<boolean> {
  const ladder = ladderOf(reported)
  for (const told of ladder.slice(0, -1)) {
    const answer = await send(told)
    if (answer.outcome !== 'unavailable') return answer.outcome === 'succeeded'
  }
  return (await send(ladder.at(-1) as Reported)).outcome === 'succeeded'
}

const servingBy = (serving: Map<string, Hosted>) => (name: string) => ({
  now: () => serving.get(name),
  took: (hosted: Hosted) => void serving.set(name, hosted),
  left: (hosted: Hosted) => void (serving.get(name) === hosted && serving.delete(name)),
})

const tokensOf = (shell: ShellService, skins: ReadonlySet<string>) =>
  new Map(
    [...skins].map(name => [
      name,
      tokensPutBy(shell.registry(), fiber => pluginOfFiber(fiber) === name),
    ]),
  )

function ownerIn(shell: ShellService, loader: Loader, trouble: Trouble): string | undefined {
  const states = loader.states()
  return shell
    .registry()
    .placed.filter(
      each => each.point === trouble.point && each.key === trouble.key && each.id === trouble.id,
    )
    .map(each => pluginOfFiber(each.instance.fiber))
    .find(name => name !== undefined && states.has(name) && states.get(name)?.kind !== 'loading')
}

function recheckOn(
  shell: ShellService,
  loader: Loader,
  membersOf: ReadonlyMap<string, readonly Member[]>,
  scopeOf: (name: string) => ReturnType<typeof tenantScope>,
): void {
  const described = shell.described()
  for (const [name, state] of loader.states()) {
    if (state.kind === 'waiting' && presentIn(described, state.lacks)) loader.appeared(name)
    if (state.kind !== 'loaded') continue
    const lacks = lostOf(shell, name, membersOf.get(name) ?? [], scopeOf(name))
    if (lacks.length > 0) loader.lost(name, lacks)
  }
}

const labelOf = (fiber: string, skins: ReadonlySet<string> | undefined): string => {
  const name = heldOf([fiber]).keys().next().value ?? fiber
  return skins?.has(name) === true ? `皮肤「${name}」` : `插件「${name}」`
}

function markHeld(
  shell: ShellService,
  {
    marked,
    held,
    skins,
  }: Readonly<{
    marked: Set<string>
    held: ReadonlySet<string>
    skins: ReadonlySet<string> | undefined
  }>,
): void {
  for (const fiber of marked) {
    if (held.has(fiber)) continue
    marked.delete(fiber)
    shell.markStart(fiber, 'gone')
  }
  for (const fiber of held) {
    marked.add(fiber)
    shell.markStart(fiber, 'held', labelOf(fiber, skins))
  }
}

function fellOf(
  shell: ShellService,
  membersOf: ReadonlyMap<string, readonly Member[]>,
): ReadonlyMap<string, readonly DrawnAt[]> {
  const worn = shell.look()
  if (worn === undefined) return new Map()
  const members = membersOf.get(worn) ?? []
  const fell = shell
    .described()
    .troubles.filter(
      trouble =>
        trouble.given === FELL_BACK &&
        members.some(member => member.point === trouble.point && member.key === trouble.key),
    )
    .map(({ point, key }) => ({ point, key }))
  return fell.length === 0 ? new Map() : new Map([[worn, fell]])
}

/** Loads what one tenant is to load for as long as it is the one signed in: a skin in the scope of its own look, the rest in the scope of the tenant. */
const runningOf = (code: Code | undefined, shell: ShellService) => ({
  handed: handedNames(code, shell),
  entries: handedEntries(code, shell),
  runtime: runtimeText(code),
})

function dropUnwanted(
  known: Set<string>,
  wanted: ReadonlySet<string>,
  unwant: (fiber: string) => void,
): void {
  for (const fiber of Array.from(known).filter(each => !wanted.has(each))) {
    known.delete(fiber)
    unwant(fiber)
  }
}

function loadFor(
  shell: ShellService,
  client: ClientOf<PluginProtocol>,
  text: string | undefined,
  options: PluginUiOptions,
  { wear, asleep }: Readonly<{ wear: Wear; asleep: AsleepPlugins }>,
): Running | undefined {
  const tenant = readTenantText(text ?? '')
  if (tenant === undefined || text === undefined) return undefined
  const scopeOf = (listed: Listed) =>
    isSkin(listed) ? lookScope(text, listed.name) : tenantScope(text)
  const {
    code,
    floor = NO_FLOOR,
    clientId = () => crypto.randomUUID(),
    looks: _looks,
    governance: _governance,
    reports = true,
    clock = systemClock,
    ...pace
  } = options
  let skins: ReadonlySet<string> | undefined
  let membersOf: ReadonlyMap<string, Parameters<typeof elsewhereOf>[1]> = new Map()
  const scopeOfName = (name: string) =>
    skins?.has(name) === true ? lookScope(text, name) : tenantScope(text)
  wear.open(text)
  const id = clientId()
  const risen = floor.rise(text)
  const known = new Set(risen.want)
  const marked = new Set<string>()
  const refusals = createRefusals(clock, () => reporter.touch())
  const servingOf = servingBy(new Map())
  const loader = createLoader({
    held: risen.held ? heldOf(risen.want) : new Map(),
    install(listed) {
      const key = floorKeyOf(listed.name, listed.version)
      floor.want(text, key)
      known.add(key)
      refusals.clear(listed.name)
      return installOn(
        shell,
        listed,
        scopeOf(listed),
        code,
        (target, rejection) => refusals.note(listed.name, target, rejection),
        servingOf(listed.name),
      )
    },
  })
  const [seen, seenFailures] = [new Map<string, string>(), new Map<string, string>()]
  const ownerOf = (trouble: Trouble): string | undefined => ownerIn(shell, loader, trouble)
  const mark = (held: ReadonlySet<string>): void => markHeld(shell, { marked, held, skins })
  const settleWear = (): void => {
    if (skins !== undefined)
      wear.settle(skins, loader.states(), tokensOf(shell, skins), fellOf(shell, membersOf))
  }
  /** Brings the floor and the marks on the shell to what the loader holds now. */
  const settle = (): void => {
    const standing = standingOf(loader.states())
    dropUnwanted(known, standing.wanted, fiber => floor.unwant(text, fiber))
    mark(standing.held)
    if (!standing.loading) floor.settle(text)
    settleWear()
    reporter.touch()
    asleep.changed()
  }
  const telling = (): Reported => {
    const described = shell.described()
    const troubled = troublesOf(described.troubles, ownerOf, seen, clock)
    const failed = failuresOf(described.troubles, ownerOf, seenFailures, clock)
    const refused = (name: string) => [...refusals.of(name), ...(troubled.get(name) ?? [])]
    return {
      plugins: reportsOf(
        loader.states(),
        shell.changes().conflicts,
        refused,
        name => elsewhereOf(shell, membersOf.get(name) ?? []),
        name => failed.get(name) ?? [],
      ),
      ...describedOf(described),
      ...runningOf(code, shell),
      ...formOf(shell.form()),
    }
  }
  const reporter = !reports
    ? SILENT
    : createReporter(telling, reported =>
        sendDown(reported, told => client['report-loaded']({ tenant, client: id, ...told })),
      )
  let [listed, hasFailed] = [false, false]
  /** The tree changed: a waiting plugin whose lacks are all declared now is loaded again in the same version; one up that lost what it stands on waits again. */
  const recheck = (): void => recheckOn(shell, loader, membersOf, scopeOfName)
  let fellSeen = '[]'
  const told = (): void => {
    recheck()
    const fell = JSON.stringify([...fellOf(shell, membersOf)])
    if (fell !== fellSeen) {
      fellSeen = fell
      settleWear()
    }
    if (listed) reporter.touch()
  }
  const unwatch = [
    shell.watchAdoptions(told),
    shell.watchChanges(told),
    shell.subscribe('pages', told),
  ]
  loader.watch(settle)
  asleep.follow(text, {
    states: loader.states,
    membersOf: name => membersOf.get(name) ?? [],
    listing: () => (listed ? 'known' : hasFailed ? 'unread' : 'reading'),
  })
  const stopFollowing = followWanted({
    client,
    tenant,
    id,
    onList(list, renewed) {
      membersOf = new Map(list.map(each => [each.name, each.members] as const))
      skins = new Set(list.filter(isSkin).map(each => each.name))
      loader.converge(list)
      if (renewed) loader.renewed()
      if (renewed) reporter.anew()
      listed = true
      settle()
      asleep.changed(true)
    },
    onUnread() {
      hasFailed = true
      asleep.changed()
    },
    ...pace,
  })
  const quiet = (): void => {
    reporter.stop()
    for (const stop of unwatch) stop()
  }
  return {
    quiet,
    async stop() {
      quiet()
      await stopFollowing()
      mark(new Set())
      wear.close()
      asleep.follow(null, null)
      await loader.stop()
      if (listed) floor.settle(text)
    },
  }
}

export function createPluginUiModule(options: PluginUiOptions = {}): Plugin.Object {
  return defineUiModule({
    name: 'plugin-ui',
    needs: {
      plugin: needProtocol<ClientOf<PluginProtocol>>(pluginProtocol),
      governance: needPoint(options.governance, { optional: true }),
    },
    apply(shell, { plugin: client, governance }, provide) {
      const asleep = new AsleepPlugins(
        options.governance === undefined ? null : () => governance.get(),
      )
      provide(asleepPluginsKey, asleep)
      const wear = createWear({
        wear: look => shell.wear(look),
        store: options.looks ?? memoryLookStore(),
      })
      provide(wearKey, wear)
      let wanted: string | undefined
      let running: Running | undefined
      let turning: Promise<void> = Promise.resolve()
      const turn = (text: string | undefined): void => {
        if (text === wanted) return
        wanted = text
        turning = turning.then(async () => {
          await running?.stop()
          running = undefined
          if (wanted === text && text !== undefined) await options.floor?.ready?.(text)
          if (wanted === text) running = loadFor(shell, client, text, options, { wear, asleep })
        })
      }
      const unsubscribe = shell.scope.subscribe(turn)
      turn(shell.scope.get())
      return () => {
        unsubscribe()
        running?.quiet()
        turn(undefined)
      }
    },
  })
}

export type PluginViewOptions = Readonly<{
  page: PointSink<Readonly<{ asset?: string }>>
  governance: ServiceKey<PluginGovernance>
  target: (category: string, name?: string) => Readonly<{ page: string; subject: string }>
}>

export function createPluginViewModule({ page, governance, target }: PluginViewOptions) {
  return defineUiModule({
    name: 'plugin-ui.view',
    needs: {
      governance: needPoint(governance),
      plugin: needProtocol<ClientOf<PluginProtocol>>(pluginProtocol),
      wear: needPoint(wearKey, { optional: true }),
    },
    apply(shell, bound) {
      const port = bound.governance.get()
      if (port === undefined) return
      const go = (category: string, name: string): void => {
        const at = target(category, name)
        shell.navigate(at.page, at.subject)
      }
      page.contribute(shell, {
        id: PLUGIN_CATEGORY,
        order: 0,
        label: PLUGIN_TITLE,
        render: ({ scope, subject }) =>
          scope === undefined
            ? null
            : createElement(PluginPage, {
                governance: port,
                tenant: scope,
                pointAt: subject.asset,
                go,
                data: keptDataOf(bound.plugin, scope),
                operator: operatorRowsOf(bound.plugin, scope),
                stock: stockOf(bound.plugin, scope),
              }),
      })
      page.contribute(shell, {
        id: SKIN_CATEGORY,
        order: 1,
        label: SKIN_TITLE,
        render: ({ scope, subject }) =>
          scope === undefined
            ? null
            : createElement(SkinPage, {
                governance: port,
                tenant: scope,
                pointAt: subject.asset,
                go,
                data: keptDataOf(bound.plugin, scope),
                wear: bound.wear.get(),
              }),
      })
    },
  })
}
