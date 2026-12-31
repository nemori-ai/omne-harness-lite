import { BlockList, isIPv6 } from 'node:net'
import { networkInterfaces } from 'node:os'

/** `here`: this machine, its own link, or no machine at all. Nobody is let to these by the name of something else. */
export type Reach = 'here' | 'private' | 'public'

const listOf = (v4: readonly (readonly [string, number])[], v6: typeof v4) => {
  const list = new BlockList()
  for (const [net, prefix] of v4) list.addSubnet(net, prefix, 'ipv4')
  for (const [net, prefix] of v6) list.addSubnet(net, prefix, 'ipv6')
  return list
}
const HERE = listOf(
  [
    ['0.0.0.0', 8],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4],
  ],
  [
    ['::', 96],
    ['fe80::', 10],
    ['ff00::', 8],
  ],
)
/** Not 198.18.0.0/15: proxies on the machines of people answer every name with an address of it. */
const PRIVATE = listOf(
  [
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['168.63.129.16', 32],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.168.0.0', 16],
  ],
  [
    ['64:ff9b:1::', 48],
    ['2001::', 32],
    ['2002::', 16],
    ['fc00::', 7],
    ['fec0::', 10],
  ],
)

const EMBEDDED = /^(?:64:ff9b::|::ffff:)(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/iu

/** The IPv4 address an IPv6 one stands for, by mapping or by translation; else itself. */
function meant(address: string): string {
  const [, dotted, high, low] = EMBEDDED.exec(address) ?? []
  if (dotted !== undefined) return dotted
  if (high === undefined || low === undefined) return address
  const [a, b] = [Number.parseInt(high, 16), Number.parseInt(low, 16)]
  return [a >> 8, a & 255, b >> 8, b & 255].join('.')
}

export function reachOf(given: string): Reach {
  const address = meant(given)
  const family = isIPv6(address) ? 'ipv6' : 'ipv4'
  const isOwn = Object.values(networkInterfaces())
    .flat()
    .some(own => own?.address === address)
  if (isOwn || HERE.check(address, family)) return 'here'
  return PRIVATE.check(address, family) ? 'private' : 'public'
}
