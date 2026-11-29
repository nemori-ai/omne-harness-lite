import { symbols, type Context, type Fiber, type Plugin } from '@deepseek-ai/cordis'

const ACTIVE = 2

/** A generation of a row that runs again stands by beside the old one: what it provides stays its own until it is put in service. */
export type Standby = Readonly<{
  plugin: Plugin.Object
  ready: () => boolean
  publish: () => void
}>

export function standby(plugin: Plugin.Object, provides: readonly string[]): Standby {
  let home: Context | undefined
  let own: Context | undefined
  const raw = (value: unknown): unknown =>
    value === undefined ? undefined : (Reflect.get(Object(value), symbols.original) ?? value)
  return {
    plugin: {
      ...plugin,
      apply(ctx: Context, config: unknown) {
        home = ctx
        own = provides.reduce((scope, key) => scope.isolate(key), ctx)
        return Reflect.apply(plugin.apply, plugin, [own, config]) as unknown
      },
    } satisfies Plugin.Object,
    /** It stood up when it provides, to itself, every key it declared. */
    ready: () => provides.every(key => own?.get(key, false) !== undefined),
    /** Once the old generation has left: the rows that wait for these keys run again on this one. */
    publish(): void {
      for (const key of provides) home?.provide(key, raw(own?.get(key, false)))
    },
  }
}

/** Waits until every fiber is active again, or the time is up: the supervision of the rows judges what did not. */
export async function standing(
  fibers: readonly Fiber[],
  within: Readonly<{ ms: number; now: () => number }>,
): Promise<void> {
  const end = within.now() + within.ms
  while (fibers.some(fiber => (fiber.state as number) !== ACTIVE) && within.now() < end)
    await new Promise(resolve => setTimeout(resolve, 25))
}
