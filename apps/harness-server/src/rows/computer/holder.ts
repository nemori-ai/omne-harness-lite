import { randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import {
  Desktop,
  desktopOwner,
  systemTimers,
  type DesktopAccount,
  type Exclusion,
  type CloseCard,
  type TellAgent,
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
const CHANGES_MS = 50

type Asking = Readonly<{ tenant: string; call: DesktopCall }>

export type OfferedDesktop = Readonly<{
  open(): OpenDesktop
  account(): DesktopAccount
  tell: TellAgent
  close: CloseCard
  tenant: string | undefined
  given: readonly Exclusion[]
  says: TenantSays
  clock: () => string
  deadlineMs?: number
}>

export type OfferedHolder = DesktopHolder &
  Readonly<{
    /** Hears whenever the windows of the tenant may be others, whichever process holds the desktop. */
    subscribe(tenant: string, changed: () => void): () => void
  }>
const holders = new WeakMap<Context, OfferedHolder>()

export const desktopHolderOf = (ctx: Context): OfferedHolder | undefined => holders.get(ctx.root)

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
  owner: () => Promise<string | undefined>,
  changed: () => void,
) {
  let held: Readonly<{ desktop: Desktop; close: () => Promise<void> }> | undefined
  const letGo = () => {
    held?.desktop.end()
    void held?.close()
    held = undefined
  }
  const take = () => {
    const { close: letsGo, ...parts } = offered.open()
    const desktop = new Desktop({
      ...parts,
      account: offered.account(),
      tell: offered.tell,
      close: offered.close,
      owner,
      given: offered.given,
      tenant: offered.says,
      now: offered.clock,
      mark: randomBytes(3).toString('hex'),
    })
    desktop.person.onChange(changed)
    return { desktop, close: letsGo }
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

const CHANGED_TOPIC = 'computer.changed'
type Told = Readonly<{ slot: string; tenant: string }>
/** Said to every process, for any of them may serve whoever looks on; a burst of changes is one. */
function changesOf(tenants: () => Promise<string | undefined>) {
  const listening = new Map<string, Set<() => void>>()
  let others: ((tenant: string) => void) | undefined
  let owed = false
  const hear = (tenant: string) => {
    for (const changed of listening.get(tenant) ?? []) changed()
  }
  return {
    subscribe(tenant: string, changed: () => void) {
      const mine = listening.get(tenant) ?? new Set<() => void>()
      listening.set(tenant, mine.add(changed))
      return () => {
        mine.delete(changed)
        if (mine.size === 0) listening.delete(tenant)
      }
    },
    tell() {
      if (owed) return
      owed = true
      systemTimers.after(CHANGES_MS, () => {
        owed = false
        void tenants().then(tenant => {
          if (tenant === undefined) return
          hear(tenant)
          others?.(tenant)
        })
      })
    },
    over(locality: Locality) {
      const body = locality.body<Told, true>(
        CHANGED_TOPIC,
        ({ slot }) => ({ kind: 'slot', slot }),
        {
          answer: async ({ tenant }) => (hear(tenant), true),
          read: () => true,
          drop: () => undefined,
        },
      )
      const says = (tenant: string) => {
        for (const slot of locality.slots())
          if (slot !== locality.selfSlot()) void body.ask({ slot, tenant }).catch(() => undefined)
      }
      others = says
      return () => {
        if (others === says) others = undefined
        body.withdraw()
      }
    },
  }
}

export function offerDesktop(ctx: Context, offered: OfferedDesktop): DesktopHolder {
  let body: BodyHandle<Asking, unknown> | undefined
  const tenants = tenantsOf(ctx)
  const owner = desktopOwner(offered.tenant, tenants)
  const changes = changesOf(owner)
  const holder: OfferedHolder = {
    subscribe: changes.subscribe,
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
  ctx.inject([localityKey], child => {
    child.effect(() => {
      const locality = child.get(localityKey) as Locality
      const quiet = changes.over(locality)
      const { handle, withdraw } = holdHere(offered, locality, owner, changes.tell)
      body = handle
      return () => {
        if (body === handle) body = undefined
        quiet()
        withdraw()
      }
    }, 'computer.holder')
  })
  return holder
}
