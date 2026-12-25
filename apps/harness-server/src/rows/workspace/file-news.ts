import type { Context } from '@deepseek-ai/cordis'
import {
  instanceId,
  type InstanceId,
  type WorkspaceFileNews,
} from '@omne-harness/workspace-contract'
import { workspaceContentsKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { localityKey, type Locality } from '../../locality/index.ts'

export const FILE_NEWS_TOPIC = 'workspace.file-news'

type Told = Readonly<{ slot: string; instance: InstanceId }>

function toldOf(raw: unknown): Told | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const slot: unknown = Reflect.get(raw, 'slot')
  const instance = instanceId(Reflect.get(raw, 'instance'))
  return typeof slot === 'string' && instance !== null ? { slot, instance } : undefined
}

export type FileNewsCarrier = Readonly<{
  here(instance: InstanceId): void
  /** One that is lost is not sent again. */
  elsewhere(instance: InstanceId): void
}>

/** That files of an instance may have changed, for what no record tells of: each process tells its own observers. */
export function carryFileNews(
  locality: Pick<Locality, 'body' | 'slots' | 'selfSlot'>,
  news: () => Pick<WorkspaceFileNews, 'tell'> | undefined,
): FileNewsCarrier & Readonly<{ withdraw(): void }> {
  const here = (instance: InstanceId): void => news()?.tell({ instance, change: null })
  const body = locality.body<Told, true>(FILE_NEWS_TOPIC, ({ slot }) => ({ kind: 'slot', slot }), {
    async answer({ instance }) {
      here(instance)
      return true
    },
    read: raw => (raw === true ? true : undefined),
    unpackAsking: toldOf,
    drop: () => undefined,
  })
  return {
    here,
    elsewhere(instance) {
      const own = locality.selfSlot()
      for (const slot of locality.slots())
        if (slot !== own) void body.ask({ slot, instance }).catch(() => undefined)
    },
    withdraw: () => body.withdraw(),
  }
}

const carriers = new WeakMap<Context, FileNewsCarrier>()

export const tellElsewhere = (ctx: Context, instance: InstanceId): void =>
  carriers.get(ctx.root)?.elsewhere(instance)

/** A tool call settled in this instance: what it wrote is there to be read now. */
export function callSettledIn(ctx: Context, instance: InstanceId): void {
  carriers.get(ctx.root)?.here(instance)
  tellElsewhere(ctx, instance)
}

export function offerFileNews(ctx: Context): void {
  ctx.inject([localityKey, workspaceContentsKey], child => {
    child.effect(() => {
      const carrier = carryFileNews(
        child.get(localityKey) as Locality,
        () => child.get(workspaceContentsKey)?.news,
      )
      carriers.set(ctx.root, carrier)
      return () => {
        if (carriers.get(ctx.root) === carrier) carriers.delete(ctx.root)
        carrier.withdraw()
      }
    }, 'workspace.file-news')
  })
}
