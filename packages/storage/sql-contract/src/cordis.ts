import { Service, type Context } from '@deepseek-ai/cordis'
import type {
  HeldEpoch,
  HoldDomain,
  ScopePosition,
  SqlStorage,
  StorageControl,
  StorageHost,
  SessionDomainLookup,
  TenantDomainLookup,
  TenantDomains,
} from './types.ts'

/**
 * The storage capability seam. Key `storage` (IC-7). Providers extend this class and do not
 * provide the key again (IC-2). The operations carry no principal: injecting `storage` is an
 * assembly scope, not access control (IC-18).
 * @owner packages/storage/sql-contract
 */
export abstract class StorageService extends Service implements SqlStorage {
  static readonly provide = 'storage'

  constructor(ctx: Context) {
    super(ctx, StorageService.provide)
  }

  abstract readonly database: SqlStorage['database']
  abstract readonly registerCombination: SqlStorage['registerCombination']
  abstract readonly commit: SqlStorage['commit']
  abstract readonly query: SqlStorage['query']
  abstract readonly read: SqlStorage['read']
  /** A storage whose connection holds domains under a name gives this; one that does not leaves it undefined. */
  readonly hold: HoldDomain | undefined = undefined
  /** Beside `hold`: whether this process holds the domain now, read without claiming it. */
  readonly holding: HeldEpoch | undefined = undefined
  /** How far a scope has committed now, for a reader that keeps a view of another process's commits. */
  readonly position: ScopePosition | undefined = undefined
}
export const storageKey = StorageService.provide

/**
 * Runtime objects for the storage provider. Only the assembly entry provides it. Every property
 * is reachable by any plugin that injects `storageHost`, so the assembly gives the key only to the
 * `storage` row. This is assembly scope, not access control.
 * @owner packages/storage/sql-contract
 */
export abstract class StorageHostService extends Service implements StorageHost {
  static readonly provide = 'storageHost'

  constructor(ctx: Context) {
    super(ctx, StorageHostService.provide)
  }

  abstract readonly materials: StorageHost['materials']
  abstract readonly closeLeases: StorageHost['closeLeases']
  abstract readonly attachControl: StorageHost['attachControl']
}
export const storageHostKey = StorageHostService.provide

/**
 * Asks the storage of this assembly to put on disk what took effect. A row whose effects leave the
 * process injects it and waits for `synced` before each of them. Only the assembly entry provides
 * it. It carries no fact of any domain, so every row may see it.
 * @owner packages/storage/sql-contract
 */
export abstract class StorageSyncService extends Service {
  static readonly provide = 'storageSync'

  constructor(ctx: Context) {
    super(ctx, StorageSyncService.provide)
  }

  abstract readonly sync: StorageControl['sync']
}
export const storageSyncKey = StorageSyncService.provide

/**
 * Public deployment enumeration. The definition lives here until Context r3 may move it.
 * @owner packages/storage/sql-contract
 */
export abstract class TenantDomainsService<P> extends Service implements TenantDomains<P> {
  static readonly provide = 'tenantDomains'

  constructor(ctx: Context) {
    super(ctx, TenantDomainsService.provide)
  }

  abstract readonly enumerate: TenantDomains<P>['enumerate']
}
export const tenantDomainsKey = TenantDomainsService.provide

/**
 * Read-only lookup of a registered tenant's transaction domain in the published directory
 * snapshot. The session storage composite provides it in the trusted storage subtree; rows that
 * write joint commits (`agent-journal`) inject it. This is assembly scope, not access control.
 * @owner packages/storage/sql-contract
 */
export abstract class TenantDomainLookupService extends Service implements TenantDomainLookup {
  static readonly provide = 'tenantDomainLookup'

  constructor(ctx: Context) {
    super(ctx, TenantDomainLookupService.provide)
  }

  abstract readonly lookup: TenantDomainLookup['lookup']
}
export const tenantDomainLookupKey = TenantDomainLookupService.provide

/**
 * Read-only lookup of a session's transaction domain in the published owner domains. The stored
 * side of one session (`agent-journal`) resolves where its session lives through it.
 * @owner packages/storage/sql-contract
 */
export abstract class SessionDomainLookupService extends Service implements SessionDomainLookup {
  static readonly provide = 'sessionDomainLookup'

  constructor(ctx: Context) {
    super(ctx, SessionDomainLookupService.provide)
  }

  abstract readonly lookup: SessionDomainLookup['lookup']
}
export const sessionDomainLookupKey = SessionDomainLookupService.provide

/**
 * The transaction domain of one tenant's execution slot, in this process's published directory
 * snapshot. The session storage composite provides it; model and tool storage inject it, so their
 * commits land in the slot domain while tenant-level facts stay in the tenant domain.
 * @owner packages/storage/sql-contract
 */
export abstract class SlotDomainLookupService extends Service implements TenantDomainLookup {
  static readonly provide = 'slotDomainLookup'

  constructor(ctx: Context) {
    super(ctx, SlotDomainLookupService.provide)
  }

  abstract readonly lookup: TenantDomainLookup['lookup']
}
export const slotDomainLookupKey = SlotDomainLookupService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    storage: StorageService
    storageHost: StorageHostService
    storageSync: StorageSyncService
    tenantDomains: TenantDomainsService<unknown>
    tenantDomainLookup: TenantDomainLookupService
    sessionDomainLookup: SessionDomainLookupService
    slotDomainLookup: SlotDomainLookupService
  }
}
