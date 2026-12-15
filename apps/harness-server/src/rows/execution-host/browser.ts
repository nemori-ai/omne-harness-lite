import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import {
  createBrowserInstance,
  DEFAULT_BROWSER_POLICY,
  type BrowserBackend,
  type BrowserInstance,
  type ProcessLease,
} from '@omne-harness/browser'
import {
  browserBackendFor,
  browserPrerequisites,
  serverRun,
  type BrowserSources,
} from '@omne-harness/browser-host-local'
import type {
  BrowserOperation,
  BrowserPrerequisites,
  BrowserSeat,
  HostBrowser,
  SeatAnswer,
  SeatCall,
} from '@omne-harness/execution-environment-host-local'
import { tenantCodec } from '@omne-harness/legal-identity'
import { packedBytes, unpackedBytes } from '../../bytes-across.ts'
import {
  ABSENT,
  localityKey,
  matchAsked,
  type Asked,
  type BodyHandle,
  type Here,
  type Limit,
  type LimitLease,
  type Locality,
} from '../../locality/index.ts'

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
    clock: () => string
    log: (line: string) => void
  }>,
) => Promise<BrowserParts | undefined>

/** The backend of the system this process runs on; `front` is the process of the server's front door. */
export const systemBrowser =
  (front: number, platform: NodeJS.Platform = process.platform): BrowserSource =>
  async ({ executable, stateDirectory, clock, log }) => {
    const sources: BrowserSources = {
      host: () => ({ executable, stateDirectory }),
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

type Asking = Readonly<{ tenant: string; call: SeatCall }>

const OPERATIONS: Readonly<
  Record<BrowserOperation, (instance: BrowserInstance, scope: string, input: never) => unknown>
> = {
  open: (instance, scope, input) => instance.open(scope, input),
  find: (instance, scope, input) => instance.find(scope, input),
  read: (instance, scope, input) => instance.read(scope, input),
  act: (instance, scope, input) => instance.act(scope, input),
  shot: (instance, scope, input) => instance.shot(scope, input),
  tabs: (instance, scope, input) => instance.tabs(scope, input),
}

async function perform(instance: BrowserInstance, call: SeatCall): Promise<unknown> {
  if (call.op === 'release') {
    await instance.release(call.scope)
    return null
  }
  if (call.op === 'where') return (await instance.where(call.tab)) ?? null
  return OPERATIONS[call.op](instance, call.scope, call.input as never)
}

function processLease(limit: () => Limit | undefined): ProcessLease {
  let held: LimitLease | undefined
  return {
    async acquire() {
      const current = limit()
      if (current === undefined) return 'unreachable'
      const asked = await current.acquire('machine')
      if (asked.kind !== 'answered') return 'unreachable'
      if (asked.answer.kind === 'full') return 'full'
      held = asked.answer.lease
      return 'held'
    },
    async release() {
      const lease = held
      held = undefined
      await lease?.release()
    },
  }
}

/** What the holder of a tenant unit answers; one that no longer holds it stops the browser it still has. */
function holderHere(
  locality: Locality,
  browsers: Map<string, BrowserInstance>,
  made: () => BrowserInstance,
): Here<Asking, unknown> {
  const letGo = async (tenant: string): Promise<void> => {
    const held = browsers.get(tenant)
    browsers.delete(tenant)
    await held?.stop()
  }
  return {
    async answer({ tenant, call }) {
      if (!browsers.has(tenant) && (call.op === 'release' || call.op === 'where')) return ABSENT
      if (!(await locality.ownsTenant(tenant))) {
        await letGo(tenant)
        return ABSENT
      }
      let instance = browsers.get(tenant)
      if (instance === undefined) {
        instance = made()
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

const UNANSWERED: Asked<never> = { kind: 'unknown', diagnostic: 'browser_ask_deadline' }

function within<T>(asking: Promise<Asked<T>>, ms: number): Promise<Asked<T>> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<Asked<T>>(resolve => {
    timer = setTimeout(resolve, ms, UNANSWERED)
    timer.unref()
  })
  return Promise.race([asking.catch(() => UNANSWERED), late]).finally(() => clearTimeout(timer))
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

const seats = new WeakMap<Context, BrowserSeat>()

/** The browser seat of the host row of this tree; undefined while the host offers no browser. */
export const hostBrowserSeat = (ctx: Context): BrowserSeat | undefined => seats.get(ctx.root)

export type OfferedBrowser = Readonly<{
  parts: BrowserParts
  processes: number
  clock: () => string
  deadlineMs?: number
}>

export function offerBrowser(ctx: Context, offered: OfferedBrowser): HostBrowser {
  const browsers = new Map<string, BrowserInstance>()
  let body: BodyHandle<Asking, unknown> | undefined
  let limit: Limit | undefined
  const made = (): BrowserInstance =>
    createBrowserInstance({
      backend: offered.parts.backend,
      lease: processLease(() => limit),
      policy: DEFAULT_BROWSER_POLICY,
      clock: offered.clock,
      incarnation: randomUUID().replaceAll('-', '').slice(0, 16),
    })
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
      const counted = locality.limit('browser-processes', 'instance', offered.processes)
      const handle = locality.body<Asking, unknown>(
        BROWSER_TOPIC,
        ({ tenant }) => ({ kind: 'tenant', tenant }),
        holderHere(locality, browsers, made),
      )
      body = handle
      limit = counted
      return () => {
        if (body === handle) body = undefined
        if (limit === counted) limit = undefined
        handle.withdraw()
        counted.withdraw()
      }
    }, 'execution-host.browser-seat')
  })
  const seat = browserSeat(() => body, offered.deadlineMs)
  ctx.effect(() => {
    seats.set(ctx.root, seat)
    return () => {
      if (seats.get(ctx.root) === seat) seats.delete(ctx.root)
    }
  }, 'execution-host.browser-record')
  return { seat, prerequisites: offered.parts.prerequisites }
}
