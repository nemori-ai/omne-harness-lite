import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import {
  createBrowserInstance,
  DEFAULT_BROWSER_POLICY,
  type BrowserBackend,
  type BrowserDecisionOracle,
  type BrowserInstance,
  type BrowserPolicy,
  type Lapse,
  type SecretAnswer,
  type SecretResolver,
  type TenantIdentityKeep,
} from '@omne-harness/browser'
import {
  personalAnswer,
  browserBackendFor,
  browserPrerequisites,
  serverRun,
  type BrowserProxyConfig,
  type BrowserSources,
} from '@omne-harness/browser-host-local'
import type {
  BrowserOperation,
  BrowserPrerequisites,
  BrowserSeat,
  HostBrowser,
  SeatAnswer,
  SeatCall,
} from '@omne-harness/browser-host-local'
import { tenantCodec } from '@omne-harness/legal-identity'
import { readSecretReference } from '@omne-harness/tool-contract'
import { packedBytes, unpackedBytes } from '../../bytes-across.ts'
import {
  ABSENT,
  localityKey,
  matchAsked,
  type BodyHandle,
  type Here,
  type Locality,
} from '../../locality/index.ts'
import { within } from '../../locality/within.ts'
import {
  machineProcesses,
  RUNNING_ASK_MS,
  seatLease,
  type Seated,
  type Seating,
} from './browser-processes.ts'
import { FORM_SECRET_KEEPER } from '../tool-hitl/bridge.ts'
import { formSecretOf, type FormSecretAnswer } from '../tool-hitl/form-secret-resolver.ts'
import { toolHitlHolder } from '../tool-hitl/holder.ts'
import { settingsSecretCustodyKey } from '../secret-custody/index.ts'
import { REMEMBERED_KEEPER, rememberedAtOf, rememberedSecrets } from './remembered-secrets.ts'
import { keptTenantIdentity } from './tenant-identity.ts'

export const BROWSER_TOPIC = 'execution.browser'

/** Longer than one act can take: twenty steps that each wait at most five seconds, and a navigation. */
export const BROWSER_ASK_MS = 180_000

export type BrowserParts = Readonly<{
  backend: BrowserBackend
  prerequisites: () => Promise<BrowserPrerequisites>
}>

export type BrowserSource = (
  input: Readonly<{
    executable: string
    stateDirectory: string
    proxy?: BrowserProxyConfig
    clock: () => string
    log: (line: string) => void
  }>,
) => Promise<BrowserParts | undefined>

/** The backend of the system this process runs on; `front` is the process of the server's front door. */
export const systemBrowser =
  (front: number, platform: NodeJS.Platform = process.platform): BrowserSource =>
  async ({ executable, stateDirectory, proxy, clock, log }) => {
    const sources: BrowserSources = {
      host: () => ({ executable, stateDirectory, ...(proxy === undefined ? {} : { proxy }) }),
      run: await serverRun(platform, front),
      clock,
      log,
    }
    const backend = await browserBackendFor(platform, sources)
    if (backend === undefined) {
      await browserPrerequisites(platform, sources)
      return undefined
    }
    return { backend, prerequisites: () => browserPrerequisites(platform, sources) }
  }

type Asking =
  | Readonly<{ tenant: string; call: SeatCall }>
  | Readonly<{ tenant: string; running: string }>

const OPERATIONS: Readonly<
  Record<BrowserOperation, (instance: BrowserInstance, scope: string, input: never) => unknown>
> = {
  open: (instance, scope, input) => instance.open(scope, input),
  find: (instance, scope, input) => instance.find(scope, input),
  read: (instance, scope, input) => instance.read(scope, input),
  act: (instance, scope, input) => instance.act(scope, input),
  shot: (instance, scope, input) => instance.shot(scope, input),
  tabs: (instance, scope, input) => instance.tabs(scope, input),
  give: (instance, scope, input) => instance.give(scope, input),
  takeBack: (instance, scope, input) => instance.takeBack(scope, input),
  signInFacts: (instance, scope, input) => instance.signInFacts(scope, input),
}

async function perform(instance: BrowserInstance, call: SeatCall): Promise<unknown> {
  if (call.op === 'release') {
    await instance.release(call.scope)
    return null
  }
  if (call.op === 'where') return (await instance.where(call.tab, call.refs)) ?? null
  if (call.op === 'person') return personalAnswer(instance, call.call)
  return OPERATIONS[call.op](instance, call.scope, call.input as never)
}

const unstarted = (op: SeatCall['op']): boolean =>
  op === 'release' || op === 'where' || op === 'person'

/** What the holder of a tenant unit answers; one that no longer holds it stops the browser it still has. */
function holderHere(
  locality: Locality,
  browsers: Map<string, BrowserInstance>,
  seated: ReadonlySet<string>,
  made: (tenant: string) => BrowserInstance,
  kept: (tenant: string) => TenantIdentityKeep,
): Here<Asking, unknown> {
  const letGo = async (tenant: string): Promise<void> => {
    const held = browsers.get(tenant)
    browsers.delete(tenant)
    await held?.stop()
  }
  return {
    async answer(asking) {
      if ('running' in asking) return seated.has(asking.running) ? true : ABSENT
      const { tenant, call } = asking
      if (!browsers.has(tenant) && call.op === 'person' && call.call.kind === 'clearIdentity')
        return kept(tenant).clear()
      if (!browsers.has(tenant) && unstarted(call.op)) return ABSENT
      if (!(await locality.ownsTenant(tenant))) {
        await letGo(tenant)
        return ABSENT
      }
      let instance = browsers.get(tenant)
      if (instance === undefined) {
        instance = made(tenant)
        browsers.set(tenant, instance)
      }
      return perform(instance, call)
    },
    read: unpackedBytes,
    packAnswer: packedBytes,
    drop(unit) {
      if (unit.kind === 'tenant') void letGo(unit.tenant)
    },
  }
}

/** The seat of this worker: every operation goes to the holder of the tenant unit, this worker or another. */
export function browserSeat(
  body: () => BodyHandle<Asking, unknown> | undefined,
  deadlineMs: number = BROWSER_ASK_MS,
): BrowserSeat {
  return {
    async ask(tenant, call): Promise<SeatAnswer> {
      const text = tenantCodec.encode(tenant)
      const handle = body()
      if (!text.ok || handle === undefined) return { kind: 'unavailable', holderGone: false }
      const asked = await within(handle.ask({ tenant: text.value, call }), deadlineMs)
      return matchAsked<unknown, SeatAnswer>(asked, {
        answered: answer => ({ kind: 'answered', answer }),
        absent: () => ({ kind: 'absent' }),
        unavailable: diagnostic => ({
          kind: 'unavailable',
          holderGone: diagnostic === 'unit_holder_down',
        }),
        unknown: () => ({ kind: 'unknown' }),
      })
    },
  }
}

export type BrowserChanges = Readonly<{
  subscribe(tenant: string, changed: () => void): () => void
}>

/** What there is to see of a tab where this process holds the browser of its tenant. */
export type BrowserWatch = (
  tenant: string,
  ...input: Parameters<BrowserInstance['watch']>
) => ReturnType<BrowserInstance['watch']>

export type HostedBrowser =
  | Readonly<{ seat: BrowserSeat; changes: BrowserChanges; watch: BrowserWatch; limit: number }>
  | 'none'

const seats = new WeakMap<Context, HostedBrowser>()

/** What the host row of this tree offers of a browser; undefined while the row is not loaded. */
export const hostBrowserOffer = (ctx: Context): HostedBrowser | undefined => seats.get(ctx.root)

export const hostBrowserSeat = (ctx: Context): BrowserSeat | undefined => {
  const hosted = seats.get(ctx.root)
  return hosted === 'none' ? undefined : hosted?.seat
}

function record(ctx: Context, hosted: HostedBrowser): void {
  ctx.effect(() => {
    seats.set(ctx.root, hosted)
    return () => {
      if (seats.get(ctx.root) === hosted) seats.delete(ctx.root)
    }
  }, 'execution-host.browser-record')
}

export const offerNoBrowser = (ctx: Context): void => record(ctx, 'none')

function changeFeed() {
  const heard = new Map<string, Set<() => void>>()
  const changes: BrowserChanges = {
    subscribe(tenant, changed) {
      const listening = heard.get(tenant) ?? new Set<() => void>()
      heard.set(tenant, listening.add(changed))
      return () => {
        listening.delete(changed)
        if (listening.size === 0) heard.delete(tenant)
      }
    },
  }
  const tell = (tenant: string) => {
    for (const changed of heard.get(tenant) ?? []) changed()
  }
  return { changes, tell }
}

const NO_SECRET: SecretAnswer = { kind: 'refused', reason: 'no-secret' }

export type SecretKeeper = (
  input: Readonly<{ scope: string; body: string; destination: string }>,
) => Promise<SecretAnswer>

/** A secret reference goes to the keeper it names; a name no keeper answers to has no value. */
export function resolverOf(keepers: ReadonlyMap<string, SecretKeeper>): SecretResolver {
  return async ({ scope, reference, destination }) => {
    const parts = readSecretReference(reference)
    const keeper = parts === undefined ? undefined : keepers.get(parts.keeper)
    return parts === undefined || keeper === undefined
      ? NO_SECRET
      : keeper({ scope, body: parts.body, destination })
  }
}

function secretsOf(ctx: Context, tenant: string): SecretResolver {
  const decoded = tenantCodec.parse(tenant)
  if (!decoded.ok) return async () => NO_SECRET
  const remembered = rememberedSecrets(
    () => ctx.get(settingsSecretCustodyKey, false) ?? undefined,
    decoded.value,
    rememberedAtOf(ctx),
  )
  return resolverOf(
    new Map<string, SecretKeeper>([
      [
        FORM_SECRET_KEEPER,
        async input => {
          const answer: FormSecretAnswer = await formSecretOf(
            toolHitlHolder(ctx),
            decoded.value,
          )(input)
          return answer.kind === 'secret'
            ? { kind: 'secret', text: answer.text, remembered: false }
            : answer
        },
      ],
      [REMEMBERED_KEEPER, ({ body, destination }) => remembered.take(body, destination)],
    ]),
  )
}

const UNKEPT: TenantIdentityKeep = {
  load: async () => 'unavailable',
  put: () => Promise.reject(new Error('the tenant cannot be read')),
  remove: () => Promise.reject(new Error('the tenant cannot be read')),
  loadStorage: async () => 'unavailable',
  putStorage: () => Promise.reject(new Error('the tenant cannot be read')),
  removeStorage: () => Promise.reject(new Error('the tenant cannot be read')),
  markUsed: () => Promise.reject(new Error('the tenant cannot be read')),
  unmarkUsed: () => Promise.reject(new Error('the tenant cannot be read')),
  clear: async () => 'unavailable',
  lost: () => undefined,
}

function identityOf(ctx: Context, tenant: string): TenantIdentityKeep {
  const decoded = tenantCodec.parse(tenant)
  const logger = ctx.logger('execution-host')
  if (!decoded.ok) return UNKEPT
  return keptTenantIdentity(
    () => ctx.get(settingsSecretCustodyKey, false) ?? undefined,
    decoded.value,
    line => logger.info('%s', line),
    rememberedAtOf(ctx),
  )
}

export type OfferedBrowser = Readonly<{
  parts: BrowserParts
  processes: number
  policy?: Partial<BrowserPolicy>
  clock: () => string
  deadlineMs?: number
  /** Nobody touched a tab of the tenant that a person has; true once the card it was given with is closed. */
  lapsed?: (tenant: string, lapse: Lapse, heard: (interrupted: boolean) => void) => Promise<boolean>
  decisions?: (tenant: string) => BrowserDecisionOracle | undefined
}>

export function offerBrowser(ctx: Context, offered: OfferedBrowser): HostBrowser {
  const browsers = new Map<string, BrowserInstance>()
  const seated = new Set<string>()
  const feed = changeFeed()
  let body: BodyHandle<Asking, unknown> | undefined
  let processes: BodyHandle<Seating, Seated> | undefined
  const policy = { ...DEFAULT_BROWSER_POLICY, ...offered.policy }
  const made = (tenant: string): BrowserInstance => {
    const incarnation = randomUUID().replaceAll('-', '').slice(0, 16)
    const decisions = offered.decisions?.(tenant)
    const instance = createBrowserInstance({
      backend: offered.parts.backend,
      lease: seatLease(() => processes, seated, tenant, incarnation),
      policy,
      clock: offered.clock,
      incarnation,
      secrets: secretsOf(ctx, tenant),
      tenantIdentity: identityOf(ctx, tenant),
      ...(decisions === undefined ? {} : { decisions }),
    })
    instance.onChange(() => feed.tell(tenant))
    const { lapsed } = offered
    if (lapsed !== undefined)
      instance.person.onLapse(lapse =>
        lapsed(tenant, lapse, interrupted => {
          if (lapse.notice !== null) instance.person.heard(lapse.tab, lapse.notice, interrupted)
        }),
      )
    return instance
  }
  ctx.effect(
    () => () => {
      const stopping = [...browsers.values()]
      browsers.clear()
      for (const instance of stopping) void instance.stop()
    },
    'execution-host.browsers',
  )
  ctx.inject([localityKey], child => {
    child.effect(() => {
      const locality = child.get(localityKey) as Locality
      const handle = locality.body<Asking, unknown>(
        BROWSER_TOPIC,
        ({ tenant }) => ({ kind: 'tenant', tenant }),
        holderHere(locality, browsers, seated, made, tenant => identityOf(ctx, tenant)),
      )
      const counted = machineProcesses(locality, offered.processes, (tenant, seat) =>
        within(handle.ask({ tenant, running: seat }), RUNNING_ASK_MS),
      )
      body = handle
      processes = counted
      return () => {
        if (body === handle) body = undefined
        if (processes === counted) processes = undefined
        handle.withdraw()
        counted.withdraw()
      }
    }, 'execution-host.browser-seat')
  })
  const seat = browserSeat(() => body, offered.deadlineMs)
  const watch: BrowserWatch = (tenant, ...input) => browsers.get(tenant)?.watch(...input)
  record(ctx, { seat, changes: feed.changes, watch, limit: policy.tabsPerTenant })
  return { seat, prerequisites: offered.parts.prerequisites }
}
