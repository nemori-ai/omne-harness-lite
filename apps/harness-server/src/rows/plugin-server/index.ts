import { createHash } from 'node:crypto'
import type { Context, Fiber } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { scopeOfLayer, type HeldItem } from '@omne-harness/assets'
import { assetCategoriesKey, assetChangesKey } from '@omne-harness/assets-cordis-contract'
import type { AssetChanges } from '@omne-harness/assets-cordis-contract/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  adopt,
  ask,
  declare,
  lockOver,
  standingOf,
  type Binding,
  type Scope,
} from '@omne-harness/dynamis'
import {
  GUEST_FORMS_POINT,
  PORTS_POINT,
  createFailureBook,
  type FailureBook,
  createServerSide,
  createStrikes,
  exemplarsContract,
  guestFormsContract,
  heldPlugins,
  noMemberOf,
  portsContract,
  serverInstall,
  type GuestForm,
  type GuestFormItem,
  type HeldPlugin,
  type Needed,
  type PortCaller,
  type PortItem,
  type ServerSide,
  type ServerEntry,
  type ServerPoint,
  PLUGIN_CATEGORY,
} from '@omne-harness/plugin-host-local'
import {
  bindPorts,
  fiberOf,
  pluginOfFiber,
  wantedOf,
  type Absent,
  type Member,
  type PointRules,
  type PortFactory,
  type Outcome,
  type Wanted,
} from '@omne-harness/plugin-protocol'
import { createGuestModules } from '@omne-harness/execution-environment-program'
import type { TenantDomains } from '@omne-harness/sql-contract'
import { tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { LAST_FALL_KEY, type Fall } from '../../process-fall.ts'
import { localityKey, type Locality } from '../../locality/index.ts'
import { defineRow } from '../../row.ts'
import { memberSettings } from './member-settings.ts'
import { consentOfPort, consentStanding } from '../../entry/plugin-consents.ts'
import { heldPluginPorts } from '../plugin-host/held-ports.ts'
import { openRegisteredTenants } from '../registered-tenants.ts'
import { tenantAssetsKey, type TenantAssetsService } from '../tenant-assets/service.ts'
import { fileFloor } from './floor-file.ts'
import { followTenants, type Following } from './following.ts'
import { type HeldRef } from './load.ts'
import { officialHosts } from '../plugin-storage/points.ts'
import { guestUnits } from './guest.ts'
import { providePluginServer, pluginServerKey } from './service.ts'
import { standingOfSlots } from './standing.ts'

export const pluginServerRowConfig = z.strictObject({
  floorDirectory: z.string().min(1),
  guestCallMs: z.number().int().positive().default(30_000),
  guestFailureLimit: z.number().int().positive().default(10),
})

const assetsOf = (ctx: Context) => ctx.get(tenantAssetsKey) as TenantAssetsService | undefined
function fallOf(who: string | null | undefined): { tenant: string; fiber: string } | undefined {
  try {
    const [tenant, fiber] = JSON.parse(who ?? '') as unknown[]
    return typeof tenant === 'string' && typeof fiber === 'string' ? { tenant, fiber } : undefined
  } catch {
    return undefined
  }
}

const registryOf = (ctx: Context) => (ctx.get(dynamisKey) as DynamisService | undefined)?.registry()
const lockedBy = (
  registry: ReturnType<typeof registryOf>,
  point: string,
  key: string,
  id: string,
  scope: Scope,
): string | undefined =>
  registry === undefined ? undefined : lockOver(registry, point, key, id, scope)?.fiber

function guestFormOf(ctx: Context, point: string, tenant: string): GuestForm | undefined {
  const registry = registryOf(ctx)
  const scope = scopeOfLayer('tenant', tenant)
  const answer = registry && ask<GuestFormItem>(registry, GUEST_FORMS_POINT, point, scope)
  return answer?.kind === 'one' ? answer.entry.item.form : undefined
}

function goneOf(ctx: Context, tenant: string, points: readonly Absent[]): readonly Absent[] {
  const registry = registryOf(ctx)
  const scope = scopeOfLayer('tenant', tenant)
  return registry === undefined
    ? []
    : points.filter(({ name }) => standingOf(registry, name, scope).kind === 'undeclared')
}

/** The port a plugin was loaded with: an owner that left lends nothing; a later generation of the same owner is pinned anew. */
function pinned(ctx: Context, scope: Scope, binding: Binding) {
  return (): PortFactory<PortCaller> | undefined => {
    const registry = registryOf(ctx)
    const now = registry && ask<PortItem>(registry, PORTS_POINT, binding.key, scope)
    if (now?.kind !== 'one' || now.entry.digest !== binding.digest) return undefined
    const { instance } = now.entry
    const same = instance.fiber === binding.instance.fiber
    return same && instance.generation >= binding.instance.generation
      ? now.entry.item.make
      : undefined
  }
}

function pinnedGuards(ctx: Context, scope: Scope, binding: Binding) {
  return () => {
    const registry = registryOf(ctx)
    const now = registry && ask<PortItem>(registry, PORTS_POINT, binding.key, scope)
    if (now?.kind !== 'one' || now.entry.digest !== binding.digest) return undefined
    const { instance } = now.entry
    const same = instance.fiber === binding.instance.fiber
    return same && instance.generation >= binding.instance.generation
      ? now.entry.item.methods
      : undefined
  }
}

/** Pins the ports a plugin of one tenant needs, in the scope of that tenant; each call opens them as its caller, for that tenant and that plugin. */
function needsOf(
  ctx: Context,
  tenant: string,
  plugin: string,
  names: readonly string[],
  onMisfit?: (port: string, method: string, says: string) => void,
): Needed {
  const registry = registryOf(ctx)
  if (registry === undefined) return { kind: 'missing', names }
  const scope = scopeOfLayer('tenant', tenant)
  const references = Object.fromEntries(
    names.map(name => [name, { point: PORTS_POINT, anyOf: [name] }]),
  )
  const adopted = adopt(registry, references, scope)
  if (adopted.kind === 'unavailable')
    return { kind: 'missing', names: adopted.missing.map(each => each.slot) }
  const factories = Object.fromEntries(
    Object.entries(adopted.bindings).flatMap(([name, binding]) =>
      binding === null ? [] : [[name, pinned(ctx, scope, binding)]],
    ),
  )
  const guards = Object.fromEntries(
    Object.entries(adopted.bindings).flatMap(([name, binding]) =>
      binding === null ? [] : [[name, pinnedGuards(ctx, scope, binding)]],
    ),
  )
  const ofPort = consentOfPort(ctx)
  const callGuard = {
    guard: (port: string, method: string) => guards[port]?.()?.[method],
    onMisfit: onMisfit ?? (() => {}),
    standing(port: string) {
      const consent = ofPort(port)
      return consent && consentStanding(ctx, tenant, plugin, consent.id)
    },
  }
  return {
    kind: 'adopted',
    bind: (principal, call, asked) =>
      bindPorts(
        factories,
        {
          principal,
          tenant,
          plugin,
          ...(call === undefined ? {} : { call }),
          ...(asked === undefined ? {} : { asked }),
        },
        callGuard,
      ),
  }
}

type Placing = Readonly<{
  directory(at: string): unknown
  data(at: string): unknown
  from?: string
}>

const nowhere = (): never => {
  throw new Error('nothing is placed here')
}
const NOWHERE: Placing = { directory: nowhere, data: nowhere }

function heldIn(held: HeldRef | undefined, plugin: string): Placing {
  const item = (where: Pick<HeldItem, 'within' | 'valueAt'>): HeldItem => {
    if (held === undefined) throw new Error('the tenant no longer holds this version')
    const { asset, version } = held
    return {
      asset,
      version,
      disabled: false,
      immutable: true,
      replaceLocked: false,
      from: `${PLUGIN_CATEGORY}:${plugin}`,
      ...where,
    }
  }
  return {
    directory: within => item({ within }),
    data: valueAt => item({ valueAt }),
    from: `${PLUGIN_CATEGORY}:${plugin}`,
  }
}

const rulesRead = new WeakMap<object, string>()

function pointRulesOf(ctx: Context, tenant: string, point: string): string | undefined {
  const registry = registryOf(ctx)
  const declared =
    registry === undefined ? undefined : standingOf(registry, point, scopeOfLayer('tenant', tenant))
  if (declared?.kind !== 'declared') return undefined
  const known = rulesRead.get(declared.contract)
  if (known !== undefined) return known
  const told = createHash('sha256').update(JSON.stringify(declared.contract)).digest('hex')
  const rules = told.slice(0, 16)
  rulesRead.set(declared.contract, rules)
  return rules
}

export function serverPointOf(
  ctx: Context,
  name: string,
  tenant: string,
  placing: Placing = NOWHERE,
): ServerPoint | undefined {
  const registry = registryOf(ctx)
  const scope = scopeOfLayer('tenant', tenant)
  const declared = registry === undefined ? undefined : standingOf(registry, name, scope)
  if (declared?.kind !== 'declared') return undefined
  const category = ctx.get(assetCategoriesKey)?.view.atPoint(name, tenant)
  if (category === undefined)
    return { kind: 'point', rules: declared.contract as unknown as PointRules }
  const made = 'creation' in category ? category.creation : 'none'
  const why = noMemberOf(category.category, made)
  const named = category.category
  if (why !== undefined)
    return { kind: 'category', category: named, takes: 'none', why, place: () => undefined }
  if (made === 'data') {
    const { from } = placing
    const contract = () => ctx.get(assetCategoriesKey)?.view.lookup(named, tenant)
    return {
      kind: 'category',
      category: named,
      takes: 'data',
      place: at => placing.data(at),
      ...(from === undefined
        ? {}
        : {
            alongside: (key: string, data: unknown) => memberSettings(contract(), from, key, data),
          }),
    }
  }
  return {
    kind: 'category',
    category: named,
    takes: 'directory',
    place: at => placing.directory(at),
  }
}

/** Where the fibers of plugins grow: below this row, with the one trusted name it sees isolated away. */
export const pluginParent = (ctx: Context): Context =>
  ctx.isolate(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)

// An item a host's form holds (an engine, a channel) closes: it lends no more and settles when what it lent is back.
const closerOf = (item: unknown): readonly (() => Promise<unknown>)[] => {
  const close = typeof item === 'object' && item !== null ? Reflect.get(item, 'close') : undefined
  return typeof close === 'function' ? [() => Promise.resolve(close.call(item))] : []
}

export type Placed = Readonly<{ fiber: Fiber; dispose: () => unknown }>

type Installing = Readonly<{
  ctx: Context
  bare: Context
  units: ReturnType<typeof guestUnits>
  failures: FailureBook
  refs: Map<string, ReadonlyMap<string, HeldRef>>
  membersOf: Map<string, readonly Member[]>
  serving: Map<string, Fiber>
  released: (tenant: string, wanted: Wanted, release: () => Promise<boolean>) => Promise<void>
}>

const officialOf = (ctx: Context) => (host: string) => {
  const registry = registryOf(ctx)
  return registry !== undefined && officialHosts(registry).has(host)
}

async function installOne(
  world: Installing,
  tenant: string,
  wanted: Wanted,
  present?: readonly string[],
): Promise<Outcome> {
  const { ctx, bare, units, failures, refs, membersOf, serving, released } = world
  const release = units.hold(tenant, wanted)
  const held = refs.get(tenant)?.get(`${wanted.name}\n${wanted.version}`)
  const at = `${tenant}\n${wanted.name}`
  membersOf.set(at, wanted.members)
  const outcome = await serverInstall({
    scope: scopeOfLayer('tenant', tenant),
    point: name => serverPointOf(ctx, name, tenant, heldIn(held, wanted.name)),
    guestForm: point => guestFormOf(ctx, point, tenant),
    needs: names =>
      needsOf(ctx, tenant, wanted.name, names, (port, method, says) =>
        failures.told(tenant, wanted.name, {
          member: { point: PORTS_POINT, key: port, id: method },
          version: wanted.version,
          moment: 'port',
          when: /* wall-clock: observation-time -- when a guest port call misfits, by the clock of the host */ new Date().toISOString(),
          says,
        }),
      ),
    async load(file) {
      if (held === undefined) throw new Error('the tenant no longer holds this version')
      return units.load(tenant, wanted, held, (await assetsOf(ctx)?.open(tenant))?.packages, file)
    },
    async put(entries) {
      const placed = await putAs(bare, fiberOf(wanted.name), entries, serving.get(at))
      serving.set(at, placed.fiber)
      return () => {
        if (serving.get(at) === placed.fiber) serving.delete(at)
        return placed.dispose()
      }
    },
    lockedBy: (point, key, id) =>
      lockedBy(registryOf(ctx), point, key, id, scopeOfLayer('tenant', tenant)),
    official: officialOf(ctx),
    told: failure => failures.told(tenant, wanted.name, failure),
  })(wanted, present)
  if (outcome.kind !== 'installed') {
    await released(tenant, wanted, release)
    return outcome
  }
  return {
    ...outcome,
    remove: async () => {
      await outcome.remove()
      await released(tenant, wanted, release)
    },
  }
}

export async function putAs(
  parent: Context,
  name: string,
  entries: readonly ServerEntry[],
  previous?: Fiber,
): Promise<Placed> {
  let put = false
  const dynamis = parent.get(dynamisKey) as DynamisService | undefined
  const fiber = parent.plugin({
    name,
    inject: [dynamisKey],
    apply(inner: Context) {
      const closers = entries.flatMap(({ item }) => closerOf(item))
      const drain = () => Promise.all(closers.map(close => close())).then(() => undefined)
      ;(inner.get(dynamisKey) as DynamisService).put(entries, closers.length === 0 ? {} : { drain })
      put = true
    },
  })
  if (previous !== undefined) dynamis?.succeed(fiber, previous)
  try {
    await fiber.await()
  } catch (error) {
    await fiber.dispose()
    throw error
  }
  if (!put) {
    await fiber.dispose()
    throw new Error('the registry is not there now')
  }
  if (previous !== undefined && dynamis !== undefined) {
    const rolled = dynamis.rollout(fiber)
    if (rolled.kind === 'refused') {
      await fiber.dispose()
      throw new Error(`the new version could not take the place of the old: ${rolled.detail}`)
    }
  }
  return { fiber, dispose: () => fiber.dispose() }
}

/** Plugins on the server: what each tenant holds is loaded here, each plugin a fiber, under the floor of the server. */
function followCommitted(
  ctx: Context,
  following: Pick<Following, 'refresh'>,
  all: () => Promise<unknown>,
): void {
  ctx.inject([localityKey], function pluginServerFollowed(child) {
    const locality = child.get(localityKey) as Locality
    child.effect(
      () =>
        locality.view('plugin-server', {
          tenant: tenant => following.refresh(tenant),
          all,
        }).withdraw,
      'plugin-server.followed',
    )
  })
}

export const pluginServerRow = defineRow({
  row: 'plugin-server',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [pluginServerKey],
    injects: [
      dynamisKey,
      tenantAssetsKey,
      assetChangesKey,
      tenantDomainsKey,
      TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY,
    ],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'business' },
  async body(ctx: Context, raw) {
    const config = pluginServerRowConfig.parse(raw)
    const logger = ctx.logger('plugin-server')
    const warn = (message: string): void => logger.warn(message)
    const bare = pluginParent(ctx)
    const floor = fileFloor({ directory: config.floorDirectory, warn })
    const fall = fallOf((ctx.get(LAST_FALL_KEY) as Fall | null | undefined)?.who)
    if (fall !== undefined) floor.fell(fall.tenant, fall.fiber)
    ;(ctx.get(dynamisKey) as DynamisService).put([
      declare(portsContract),
      declare(guestFormsContract),
      declare(exemplarsContract),
    ])
    const guests = await createGuestModules()
    ctx.effect(() => () => void guests.close(), 'plugin-server.guests')
    let halting: ServerSide['halt'] = () => undefined
    const strikes = createStrikes({
      limit: config.guestFailureLimit,
      halt: (tenant, name, version, reason) => halting(tenant, name, version, reason),
    })
    const units = guestUnits(guests, config.guestCallMs, (tenant, wanted, kind, hostFell) =>
      strikes.settled(tenant, wanted.name, wanted.version, kind, hostFell),
    )
    const failures = createFailureBook()
    const released = async (
      tenant: string,
      wanted: Wanted,
      release: () => Promise<boolean>,
    ): Promise<void> => {
      if (await release()) strikes.clear(tenant, wanted.name, wanted.version)
    }
    const refs = new Map<string, ReadonlyMap<string, HeldRef>>()
    const membersOf = new Map<string, readonly Member[]>()
    const serving = new Map<string, Fiber>()
    const install = (
      tenant: string,
      wanted: Wanted,
      present?: readonly string[],
    ): Promise<Outcome> =>
      installOne(
        { ctx, bare, units, failures, refs, membersOf, serving, released },
        tenant,
        wanted,
        present,
      )
    const present = (tenant: string, lacks: readonly Absent[]): boolean =>
      lacks.every(({ kind, name }) =>
        kind === 'port'
          ? needsOf(ctx, tenant, '', [name]).kind === 'adopted'
          : serverPointOf(ctx, name, tenant) !== undefined,
      )
    const gone = (tenant: string, points: readonly Absent[]) => goneOf(ctx, tenant, points)
    const rulesOf = (tenant: string, point: string) => pointRulesOf(ctx, tenant, point)
    const side = createServerSide({ floor, install, present, rulesOf, gone })
    halting = side.halt
    const states = (tenant: string) => side.states(tenant)
    const wanted = new Map<string, readonly Wanted[]>()
    providePluginServer(
      ctx,
      states,
      standingOfSlots(ctx, states),
      (tenant, fiber) => {
        const plugin = pluginOfFiber(fiber)
        return plugin === undefined ? undefined : membersOf.get(`${tenant}\n${plugin}`)
      },
      (tenant, point, key) =>
        wanted
          .get(tenant)
          ?.some(({ members }) => members.some(each => each.point === point && each.key === key)),
      (tenant, name) => failures.of(tenant, name),
    )
    const converge = (tenant: string, plugins: readonly HeldPlugin[]): void => {
      refs.set(tenant, new Map(plugins.map(each => [`${each.name}\n${each.version}`, each.held])))
      failures.keep(
        tenant,
        plugins.map(each => each.name),
      )
      const listed = wantedOf(plugins, 'server')
      wanted.set(tenant, listed)
      side.converge(tenant, listed)
    }
    const following = followTenants({
      async read(tenant) {
        const assets = assetsOf(ctx)
        const standing = await assets?.standing(tenant)
        if (assets === undefined || standing === 'unknown') return undefined
        if (standing === 'unregistered') return []
        const read = await heldPlugins(heldPluginPorts(assets), tenant)
        return read.kind === 'read' ? read.plugins : undefined
      },
      converge,
      subscribe: (tenant, changed) =>
        (ctx.get(assetChangesKey) as AssetChanges).subscribe(tenant, {
          changed,
          closed: () => undefined,
        }),
      warn,
    })
    let discovering: Promise<unknown> | undefined
    let again = false
    const discover = (): void => {
      if (discovering !== undefined) return void (again = true)
      const directory = ctx.get(tenantDomainsKey) as TenantDomains<unknown>
      const principal: unknown = ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)
      discovering = openRegisteredTenants('plugin loading', {
        listing: () => directory.enumerate({ principal }),
        open: tenant => following.follow(tenant),
        warn,
      }).finally(() => {
        discovering = undefined
        if (again) discover()
        again = false
      })
    }
    // A tenant registered after the start shows on the registry once its assets are opened.
    ctx.on('dynamis-cordis/changed', discover)
    followCommitted(ctx, following, () => {
      discover()
      return discovering ?? Promise.resolve()
    })
    ctx.on('dynamis-cordis/changed', () => side.recheck())
    ctx.effect(() => {
      const first = setTimeout(discover, 0)
      return () => {
        clearTimeout(first)
        following.close()
      }
    }, 'plugin-server.follow')
    return {
      async stop() {
        following.close()
        await side.stop()
        floor.close()
        return { kind: 'settled' as const }
      },
    }
  },
})
