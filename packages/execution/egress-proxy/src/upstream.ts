import { connect, type Socket } from 'node:net'
import type { Destination } from '@omne-harness/execution-environment-contract'

/** The proxy this machine itself goes out by, as whoever deploys this read it from the settings of the machine. */
export type UpstreamSetting = Readonly<{ host: string; port: number; bypass: readonly string[] }>

export type Upstream = Readonly<{
  takes(to: Destination): boolean
  connect(to: Destination, timeoutMs: number): Promise<Socket>
}>

const HEAD_BYTES = 16_384

export function createUpstream({ host, port, bypass }: UpstreamSetting): Upstream {
  const isBypassed = (name: string) =>
    bypass.some(each => {
      const suffix = each.replace(/^\*?\./u, '')
      return each === '*' || name === suffix || name.endsWith(`.${suffix}`)
    })
  return Object.freeze({
    takes: ({ host: name }) => !isBypassed(name),
    connect: ({ key }, timeoutMs) =>
      new Promise((settle, fail) => {
        const up = connect({ host, port, allowHalfOpen: true, noDelay: true })
        const timer = setTimeout(
          () => up.destroy(new Error('the proxy of this machine did not answer in time')),
          timeoutMs,
        )
        let head = Buffer.alloc(0)
        const read = (data: Buffer) => {
          head = Buffer.concat([head, data])
          const end = head.indexOf('\r\n\r\n')
          if (end < 0 && head.length <= HEAD_BYTES) return
          up.off('data', read)
          up.pause()
          clearTimeout(timer)
          const status = /^HTTP\/1\.[01] (\d{3})/u.exec(head.toString('latin1'))?.[1]
          if (end < 0 || status !== '200') {
            up.destroy(
              new Error(`the proxy of this machine answered ${status ?? 'something else'}`),
            )
            return
          }
          up.off('error', fail)
          const rest = head.subarray(end + 4)
          if (rest.length > 0) up.unshift(rest)
          settle(up)
        }
        up.on('data', read)
        up.once('error', fail)
        up.once('close', () => {
          clearTimeout(timer)
          fail(new Error('the proxy of this machine hung up'))
        })
        up.once('connect', () => up.write(`CONNECT ${key} HTTP/1.1\r\nHost: ${key}\r\n\r\n`))
      }),
  })
}
