import type { Context } from '@deepseek-ai/cordis'
import type { ImAccounts, ImBriefs, ImExchanges } from '@omne-harness/im-contract'
import { ImExchangesService } from '@omne-harness/im-cordis-contract/cordis'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import {
  createImLocalApplication,
  type ImLocalApplication,
  type ImLocalOptions,
} from './application.ts'

/** What the assembly gives: everything but the storage, which is injected. */
export type ImLocalConfiguration = Omit<ImLocalOptions, 'sql'> &
  Readonly<{
    sql: Omit<ImLocalOptions['sql'], 'storage'>
    /** Hands over how a tenant is held, and how the application hears of what other processes wrote. */
    mounted(application: Pick<ImLocalApplication, 'holds' | 'elsewhere'>): void
  }>

class LocalIm extends ImExchangesService {
  readonly exchanges: ImExchanges
  readonly accounts: ImAccounts
  readonly briefs: ImBriefs
  constructor(ctx: Context, { exchanges, accounts, briefs }: ImLocalApplication) {
    super(ctx)
    this.exchanges = exchanges
    this.accounts = accounts
    this.briefs = briefs
  }
}

export function createImLocalPlugin() {
  return {
    name: 'im-local',
    inject: [storageKey],
    async apply(ctx: Context, { mounted, ...config }: ImLocalConfiguration) {
      const sql = { ...config.sql, storage: ctx.storage }
      const application = createImLocalApplication({ ...config, sql })
      ctx.effect(() => () => application.close(), 'im-local-drain')
      mounted(application)
      await ctx.plugin(LocalIm, application).await()
    },
  }
}
