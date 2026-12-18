import { describe, expect, it } from 'vitest'
import {
  drbChangesKey,
  drbKey,
  drbPortsKey,
  type DrbChangesService,
} from '@omne-harness/drb-cordis-contract/cordis'
import { tenantIdSchema, type TenantId as DrbTenantId } from '@omne-harness/drb-contract'
import {
  notificationSendingKey,
  notificationSourcesKey,
  notificationStandingKey,
  notificationSubscriptionsKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { runtimeContextTenantBlocksKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import { localityKey } from '../../../src/locality/index.ts'
import { S0_ASSEMBLY_LIFECYCLE_KEY } from '../../../src/row.ts'
import { drbNotificationRow } from '../../../src/rows/drb-notification/index.ts'

const TENANT = 'org:acme/acct:ana' as DrbTenantId
const TENANT_ID = tenantIdSchema.parse(TENANT)

type Listener = Parameters<DrbChangesService['subscribe']>[0]

function world() {
  const changed: unknown[] = []
  const changes: Listener[] = []
  const signals: ((tenant: string) => void)[] = []
  const services = new Map<unknown, unknown>([
    [S0_ASSEMBLY_LIFECYCLE_KEY, { register: () => undefined }],
    [drbKey, {}],
    [
      drbChangesKey,
      {
        subscribe(listener: Listener) {
          changes.push(listener)
          return () => undefined
        },
      },
    ],
    [drbPortsKey, { attach: () => undefined, current: () => ({ consumers: [] }) }],
    [notificationSourcesKey, { register: () => () => undefined }],
    [notificationSendingKey, undefined],
    [notificationSubscriptionsKey, undefined],
    [runtimeContextTenantBlocksKey, { register: () => undefined }],
    [notificationStandingKey, { changed: (tenant?: unknown) => changed.push(tenant) }],
    [
      localityKey,
      {
        signal: () => ({
          subscribe: (listener: (tenant: string) => void) => {
            signals.push(listener)
            return () => undefined
          },
          withdraw: () => undefined,
        }),
        job: () => ({ withdraw: () => undefined, wake: async () => undefined }),
      },
    ],
  ])
  const disposers: unknown[] = []
  const ctx: Record<PropertyKey, unknown> = {
    get: (key: unknown) => services.get(key),
    inject: (_keys: readonly string[], cb: (child: unknown) => unknown) => {
      cb(ctx)
      return { dispose: async () => undefined }
    },
    effect: (start: () => unknown) => void disposers.push(start()),
    isolate: () => ctx,
    on: () => () => undefined,
  }
  for (const [key, value] of services) ctx[key as PropertyKey] = value
  return { ctx: ctx as never, changed, changes, signals, disposers }
}

describe('the unsettled standing items hear DRB writes', () => {
  it('tells the standing items when another process commits in the tenant, and when this one writes a close', async () => {
    const w = world()
    await (drbNotificationRow.apply as (ctx: unknown, config: unknown) => Promise<unknown>)(
      w.ctx,
      undefined,
    )
    expect(w.signals.length).toBeGreaterThan(0)
    for (const listener of w.signals) listener(TENANT)
    expect(w.changed).toContainEqual(TENANT_ID)
    w.changed.length = 0
    for (const listener of w.changes) listener(TENANT_ID, 'close')
    expect(w.changed).toContainEqual(TENANT_ID)
  })
})
