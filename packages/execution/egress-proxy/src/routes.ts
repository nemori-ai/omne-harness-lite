import { lookup } from 'node:dns/promises'
import { connect, isIP, type Socket } from 'node:net'
import type { Destination, ReachOpen } from '@omne-harness/execution-environment-contract'
import { reachOf, type Reach } from './address.ts'
import type { Told } from './book.ts'
import type { Upstream } from './upstream.ts'

type Address = Readonly<{ address: string; family: number }>
export type RouteWorld = Readonly<{
  upstream?: Upstream
  resolve?: (host: string) => Promise<readonly Address[]>
  reachOf?: (address: string) => Reach
}>

const CONNECT_MS = 30_000
const bare = (host: string) => host.replace(/^\[|\]$/gu, '')

const leadsTo = (reach: Exclude<Reach, 'public'>, to: Destination): Told =>
  reach === 'here'
    ? {
        why: `${to.host} leads to this machine itself`,
        next: 'name that port of this machine when starting the command',
      }
    : {
        why: `${to.host} leads into a private network, and it was let through for public addresses alone`,
        next: 'the person can let this destination through in the settings',
      }

/** Where a destination that was let through really is. */
export function createRoutes({
  upstream,
  resolve = host => lookup(host, { all: true }),
  reachOf: placed = reachOf,
}: RouteWorld) {
  /** The addresses it may go to; null leaves the name to the proxy above this one. */
  async function addressesOf(
    to: Destination,
    by: ReachOpen,
  ): Promise<readonly Address[] | null | Readonly<{ kind: 'refused' | 'failed' } & Told>> {
    const host = bare(to.host)
    const literal = isIP(host)
    if (literal === 0 && upstream?.takes(to) === true) return null
    const all =
      literal === 0 ? await resolve(host).catch(() => []) : [{ address: host, family: literal }]
    if (all.length === 0) return { kind: 'failed', why: 'there is no machine of this name' }
    const allowed = by.only === 'public' ? ['public'] : ['public', 'private']
    const good = all.filter(({ address }) => allowed.includes(placed(address)))
    if (good.length > 0) return good
    const isPrivate = all.some(({ address }) => placed(address) === 'private')
    return { kind: 'refused', ...leadsTo(isPrivate ? 'private' : 'here', to) }
  }

  function dial(to: Destination, addresses: readonly Address[] | null): Promise<Socket> {
    if (addresses === null || upstream?.takes(to) === true) return upstream!.connect(to, CONNECT_MS)
    return new Promise((settle, fail) => {
      const up = connect({
        host: bare(to.host),
        port: to.port,
        allowHalfOpen: true,
        noDelay: true,
        // Goes to the addresses looked at above, and to no other the name may have by now.
        lookup: (_host, options, answer) =>
          options.all === true
            ? answer(
                null,
                addresses.map(each => ({ ...each })),
              )
            : answer(null, addresses[0]!.address, addresses[0]!.family),
      })
      const timer = setTimeout(() => up.destroy(new Error('it did not answer in time')), CONNECT_MS)
      up.once('error', fail)
      up.once('close', () => clearTimeout(timer))
      up.once('connect', () => {
        clearTimeout(timer)
        up.off('error', fail)
        settle(up)
      })
    })
  }

  return { addressesOf, dial }
}
