import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  instanceId,
  type InstanceId,
  type WorkspaceFileNews,
} from '@omne-harness/workspace-contract'
import { workspaceContentsKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { ABSENT, localityKey, type Locality } from '../../locality/index.ts'

export const FILE_NEWS_TOPIC = 'workspace.file-news'

/** `arrived`: another process sent it, so it goes no further. */
type Told = Readonly<{ tenant: string; instance: InstanceId; arrived: boolean }>

function toldOf(raw: unknown): Told | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const tenant: unknown = Reflect.get(raw, 'tenant')
  const instance = instanceId(Reflect.get(raw, 'instance'))
  return typeof tenant === 'string' && instance !== null
    ? { tenant, instance, arrived: true }
    : undefined
}

type TellSettled = (tenant: TenantId, instance: InstanceId) => void

/** Tells here, and tells the process that holds the tenant, where its observers are. One that is lost is not sent again. */
export function carryFileNews(
  locality: Pick<Locality, 'body'>,
  news: () => Pick<WorkspaceFileNews, 'tell'> | undefined,
): Readonly<{ tell: TellSettled; withdraw(): void }> {
  const body = locality.body<Told, true>(
    FILE_NEWS_TOPIC,
    ({ tenant }) => ({ kind: 'tenant', tenant }),
    {
      async answer({ instance, arrived }) {
        news()?.tell({ instance, change: null })
        return arrived ? true : ABSENT
      },
      read: raw => (raw === true ? true : undefined),
      unpackAsking: toldOf,
      drop: () => undefined,
    },
  )
  return {
    tell(tenant, instance) {
      const text = tenantCodec.encode(tenant)
      if (!text.ok) return
      void body.ask({ tenant: text.value, instance, arrived: false }).catch(() => undefined)
    },
    withdraw: () => body.withdraw(),
  }
}

const carriers = new WeakMap<Context, TellSettled>()

/** A tool call settled in this instance: what it wrote is there to be read now. */
export const callSettledIn = (ctx: Context, tenant: TenantId, instance: InstanceId): void =>
  carriers.get(ctx.root)?.(tenant, instance)

export function offerFileNews(ctx: Context): void {
  ctx.inject([localityKey, workspaceContentsKey], child => {
    child.effect(() => {
      const { tell, withdraw } = carryFileNews(
        child.get(localityKey) as Locality,
        () => child.get(workspaceContentsKey)?.news,
      )
      carriers.set(ctx.root, tell)
      return () => {
        if (carriers.get(ctx.root) === tell) carriers.delete(ctx.root)
        withdraw()
      }
    }, 'workspace.file-news')
  })
}
