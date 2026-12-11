import type { RegistryForPipeline } from '@omne-harness/server-entry'
import type { ProtocolContract } from '@omne-harness/public-contract'
import type { Announcement } from '../../parent-channel.ts'
import { routesOf, startsOf, type RouteDeclaration } from '../../route-request.ts'

export type Declarations = Readonly<{
  at(address: string): RouteDeclaration | undefined
  starts(address: string): boolean
}>

export const NOTHING: Declarations = { at: () => undefined, starts: () => false }

/** Says which mounted operations are routed by a session and which start one, now and again at each mount and unmount. */
export function reportRoutes(
  subscribe: RegistryForPipeline['subscribe'],
  announce: (message: Announcement) => void,
  limits: Readonly<{ caps: readonly number[]; owner: string | undefined }>,
): Declarations & Readonly<{ close(): void }> {
  const mounted = new Map<string, ProtocolContract>()
  let routes: readonly RouteDeclaration[] = []
  let starts: readonly string[] = []
  const tell = (): void => {
    routes = [...mounted.values()].flatMap(contract => routesOf(contract))
    starts = [...mounted.values()].flatMap(contract => startsOf(contract))
    announce({
      announce: 'routes',
      routes,
      starts,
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
    at: address => routes.find(route => route.address === address),
    starts: address => starts.includes(address),
  }
}
