import { randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import {
  Desktop,
  desktopOwner,
  systemTimers,
  type DesktopAccount,
  type Exclusion,
  type TellStopped,
  type TenantSays,
} from '@omne-harness/computer'
import {
  answerDesktop,
  type OpenDesktop,
  type DesktopCall,
  type DesktopHolder,
  type DesktopReply,
} from '@omne-harness/computer-host-local'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { TenantDomains } from '@omne-harness/sql-contract'
import { tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { packedBytes, unpackedBytes } from '../../bytes-across.ts'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import {
  ABSENT,
  localityKey,
  matchAsked,
  type BodyHandle,
  type Locality,
} from '../../locality/index.ts'
import { within } from '../../locality/within.ts'
import { registeredTenants } from '../registered-tenants.ts'

export const DESKTOP_TOPIC = 'computer.desktop'

/** Longer than the longest question: a person who is asked for a permission of the system has two minutes. */
export const DESKTOP_ASK_MS = 200_000

const RISE_AGAIN_MS = 5_000

type Asking = Readonly<{ tenant: string; call: DesktopCall }>

export type OfferedDesktop = Readonly<{
  open(): OpenDesktop
  account(): DesktopAccount
  tell: TellStopped
  tenant: string | undefined
  /** What the assembly keeps the agent from, and what the tenant says of it. */
  given: readonly Exclusion[]
  says: TenantSays
  clock: () => string
  deadlineMs?: number
}>

const holders = new WeakMap<Context, DesktopHolder>()

/** The desktop the host row of this tree offers; undefined while there is none. */
export const desktopHolderOf = (ctx: Context): DesktopHolder | undefined => holders.get(ctx.root)

/** The tenants of this deployment, while the services that tell them are there. */
function tenantsOf(ctx: Context): () => Promise<readonly string[]> {
  let listing: (() => ReturnType<TenantDomains<unknown>['enumerate']>) | undefined
  ctx.inject([tenantDomainsKey, TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY], child => {
    child.effect(() => {
      const directory = child.get(tenantDomainsKey) as TenantDomains<unknown>
      const principal: unknown = child.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)
      listing = () => directory.enumerate({ principal })
      return () => (listing = undefined)
    }, 'computer.tenants')
  })
  const warn = (message: string) => ctx.logger('computer').warn(message)
  return async () => (listing === undefined ? [] : registeredTenants('computer', { listing, warn }))
}

/** One desktop for the machine: the worker that holds the system unit has it, and the others ask that one. */
function holdHere(
  offered: OfferedDesktop,
  locality: Locality,
  tenants: () => Promise<readonly string[]>,
) {
  let held: Readonly<{ desktop: Desktop; close: () => Promise<void> }> | undefined
  const letGo = () => {
    held?.desktop.end()
    void held?.close()
    held = undefined
  }
  const take = () => {
    const { close, ...parts } = offered.open()
    const desktop = new Desktop({
      ...parts,
      account: offered.account(),
      tell: offered.tell,
      owner: desktopOwner(offered.tenant, tenants),
      given: offered.given,
      tenant: offered.says,
      now: offered.clock,
      mark: randomBytes(3).toString('hex'),
    })
    return { desktop, close }
  }
  const rise = async (desktop: Desktop): Promise<void> => {
    if (held?.desktop !== desktop || (await desktop.begin())) return
    systemTimers.after(RISE_AGAIN_MS, () => void rise(desktop))
  }
  const handle = locality.body<Asking, unknown>(DESKTOP_TOPIC, () => ({ kind: 'system' }), {
    async answer({ tenant, call }) {
      if (!(await locality.ownsSystem())) {
        letGo()
        return ABSENT
      }
      held ??= take()
      return answerDesktop(held.desktop, tenant, call)
    },
    read: unpackedBytes,
    packAnswer: packedBytes,
    drop(unit) {
      if (unit.kind === 'system') letGo()
    },
  })
  // A stop stands again before any session asks. Who is no longer the holder lets go unasked: its helper keeps the next out.
  const job = locality.systemJob(
    'computer.stops',
    () => void rise((held ??= take()).desktop),
    letGo,
  )
  const withdraw = () => {
    job.withdraw()
    handle.withdraw()
    letGo()
  }
  return { handle, withdraw }
}

export function offerDesktop(ctx: Context, offered: OfferedDesktop): DesktopHolder {
  let body: BodyHandle<Asking, unknown> | undefined
  const holder: DesktopHolder = {
    async ask(tenant, call): Promise<DesktopReply> {
      const text = tenantCodec.encode(tenant)
      if (!text.ok || body === undefined) return { kind: 'unavailable' }
      const asking = body.ask({ tenant: text.value, call })
      return matchAsked<unknown, DesktopReply>(
        await within(asking, offered.deadlineMs ?? DESKTOP_ASK_MS),
        {
          answered: answer => answer as DesktopReply,
          absent: () => ({ kind: 'unavailable' }),
          unavailable: () => ({ kind: 'unavailable' }),
          unknown: () => ({ kind: 'unknown' }),
        },
      )
    },
  }
  ctx.effect(() => {
    holders.set(ctx.root, holder)
    return () => {
      if (holders.get(ctx.root) === holder) holders.delete(ctx.root)
    }
  }, 'computer.holder-record')
  const tenants = tenantsOf(ctx)
  ctx.inject([localityKey], child => {
    child.effect(() => {
      const { handle, withdraw } = holdHere(offered, child.get(localityKey) as Locality, tenants)
      body = handle
      return () => {
        if (body === handle) body = undefined
        withdraw()
      }
    }, 'computer.holder')
  })
  return holder
}
