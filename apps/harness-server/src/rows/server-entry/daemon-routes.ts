import type { RegistryForPipeline } from '@omne-harness/server-entry'
import type { ProtocolContract } from '@omne-harness/public-contract'
import type { Announcement } from '../../parent-channel.ts'
import { routesOf, startsOf, type RouteDeclaration } from '../../route-request.ts'

export type Declarations = Readonly<{ at(address: string): RouteDeclaration | undefined }>

export const NOTHING: Declarations = { at: () => undefined }

/** Says which mounted operations are routed by a session and which start one, now and again at each mount and unmount. */
export function reportRoutes(
  subscribe: RegistryForPipeline['subscribe'],
  announce: (message: Announcement) => void,
  limits: Readonly<{ caps: readonly number[]; owner: string | undefined }>,
): Declarations & Readonly<{ close(): void }> {
  const mounted = new Map<string, ProtocolContract>()
  const tell = (): void => {
    announce({
      announce: 'routes',
      routes: [...mounted.values()].flatMap(contract => routesOf(contract)),
      starts: [...mounted.values()].flatMap(contract => startsOf(contract)),
      maxBytes: Math.max(...limits.caps),
      ...(limits.owner === undefined ? {} : { owner: limits.owner }),
    })
  }
  const subscription = subscribe(change => {
    if (change.change !== 'mounted' && change.change !== 'unmounted') return
    const key = `${change.protocol.name}/v${String(change.protocol.major)}`
    if (change.change === 'mounted') mounted.set(key, change.protocol.contract)
    else mounted.delete(key)
    tell()
  })
  for (const protocol of subscription.protocols)
    mounted.set(`${protocol.name}/v${String(protocol.major)}`, protocol.contract)
  tell()
  return {
    close: () => subscription.unsubscribe(),
    at(address) {
      for (const contract of mounted.values())
        for (const route of routesOf(contract)) if (route.address === address) return route
      return undefined
    },
  }
}
