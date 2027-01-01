import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { ChangeFeed } from '@omne-harness/access-cordis-contract'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { IM_CHANGES } from '@omne-harness/im-access'
import { providersFor } from '@omne-harness/im-cordis-contract/cordis'
import { imPersistenceParticipant, type ImLocalApplication } from '@omne-harness/im-local'
import { createImLocalPlugin } from '@omne-harness/im-local/cordis'
import { createPerson } from '@omne-harness/im-cards'
import { createTalks } from '@omne-harness/im-session'
import { notificationSendingKey } from '@omne-harness/notification-cordis-contract/cordis'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import type { ImConfig } from './config.ts'
import type { Holding } from './holding.ts'
import type { ImHost } from './host.ts'
import { createNotices } from './notices.ts'
import { createOpens } from './opens.ts'

const platformsOf = (ctx: Context, tenant: string) =>
  providersFor((ctx.get(dynamisKey) as DynamisService).registry(), tenant)

/** Tells when a platform of this tenant came, went, or came in the place of another; nothing else on the registry is told. */
function watchPlatforms(ctx: Context, tenant: string, changed: () => void): () => void {
  const now = () => platformsOf(ctx, tenant).map(({ provider }) => provider)
  let last = now()
  return ctx.on('dynamis-cordis/changed', () => {
    const next = now()
    if (next.length === last.length && next.every((each, at) => each === last[at])) return
    last = next
    changed()
  })
}

/** The provider of the IM, one for every tenant. Session and Notification are looked up at each use: while one is away, what needs it answers that it is. */
export const imCore = (
  host: ImHost,
  sharedOf: (ctx: Context) => Readonly<{ holding: Holding; changes: ChangeFeed }>,
): Plugin.Object => ({
  name: 'im-core',
  inject: [storageKey, dynamisKey],
  async apply(ctx: Context, { policy }: ImConfig) {
    const logger = ctx.logger('im')
    const { now, timers, wait } = host.clock(ctx)
    const { holding, changes } = sharedOf(ctx)
    const platforms = (tenant: string) => platformsOf(ctx, tenant)
    const accounts = host.accounts(ctx)
    let application: Pick<ImLocalApplication, 'elsewhere'> | undefined
    const participants = [imPersistenceParticipant]
    host.elsewhere(ctx, { name: 'im.elsewhere', participants }, tenant => {
      application?.elsewhere(tenant)
      changes.changedTenant(tenant)
    })
    const provider = ctx.plugin(createImLocalPlugin(), {
      policy,
      sql: host.storage(ctx, {
        participants,
        report: (tenant, why) => logger.warn('no storage of the IM for tenant %s: %s', tenant, why),
      }),
      ports: {
        talks: createTalks(host.work(ctx, host.system(ctx)), createOpens(ctx, host), at =>
          host.waitsForRelease(ctx, at),
        ),
        accounts: {
          ...accounts,
          watch(tenant, changed) {
            const stops = [accounts.watch(tenant, changed), watchPlatforms(ctx, tenant, changed)]
            return () => stops.forEach(stop => stop())
          },
        },
        providers: {
          of: (tenant, platform) =>
            platforms(tenant).find(each => each.platform === platform)?.provider,
          isOfDeployment: (tenant, platform) =>
            platforms(tenant).some(each => each.platform === platform && each.ofDeployment),
        },
        services: host.services(ctx),
        person: given =>
          createPerson({ ...given, bindings: host.bindings(ctx), cards: host.cards(ctx) }),
        platforms: tenant =>
          platforms(tenant).map(({ platform, provider: { form, about } }) => ({
            platform,
            form,
            hearsUnaddressed: about.hearsUnaddressed,
          })),
        notices: createNotices(host.tell, () => ctx.get(notificationSendingKey, false)),
        changes: { changed: tenant => changes.changed(tenant, IM_CHANGES) },
        mayLeave: host.beforeOutbound(ctx),
      },
      clock: { now, wait },
      timers,
      report: (error: unknown) => logger.warn('IM work failed: %s', String(error)),
      mounted(made: Pick<ImLocalApplication, 'holds' | 'elsewhere'>) {
        application = made
        ctx.effect(() => holding.serve(made), 'im-holding')
      },
    })
    await provider.await()
  },
})
