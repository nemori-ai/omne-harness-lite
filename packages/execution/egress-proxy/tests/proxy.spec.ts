/** @module-tag slow */
// 起真的代理进程：连接的字节从别的进程走，断了、写不成、坏字节都要照样不通。
import { execFileSync } from 'node:child_process'
import net from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { destinationOf, type ReachAnswer } from '@omne-harness/execution-environment-contract'
import {
  createEgressProxy,
  type Asker,
  type ConnectionRecord,
  type DoorInput,
  type EgressProxyInput,
} from '@omne-harness/egress-proxy'
import { openOutside, OPEN, said, shut, socksTo, tunnel } from './stand.ts'

let outside: Awaited<ReturnType<typeof openOutside>>
beforeAll(async () => {
  outside = await openOutside()
})
afterAll(() => outside.close())
const until = (holds: () => boolean) => expect.poll(holds, { timeout: 5_000 }).toBe(true)

// Names lead nowhere here, so what stands above this machine takes them all to the outside of the test.
async function openAbove() {
  const taken: string[] = []
  const server = net.createServer(client => {
    client.on('error', () => undefined)
    client.once('data', head => {
      const [, target] = /^CONNECT (\S+) /u.exec(head.toString('latin1')) ?? []
      taken.push(target ?? 'something else')
      if (target?.startsWith('nobody.') === true)
        return void client.end('HTTP/1.1 503 Nobody\r\n\r\n')
      const up = net.connect(outside.echo, '127.0.0.1', () => {
        client.write('HTTP/1.1 200 OK\r\n\r\n')
        client.pipe(up).pipe(client)
      })
      up.on('error', () => client.destroy())
      client.on('close', () => up.destroy())
    })
  })
  const port = await new Promise<number>(settle =>
    server.listen(0, '127.0.0.1', () => settle((server.address() as net.AddressInfo).port)),
  )
  return { taken, port, close: () => server.close() }
}

let above: Awaited<ReturnType<typeof openAbove>>
beforeAll(async () => {
  above = await openAbove()
})
afterAll(() => above.close())

const closing: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(closing.splice(0).map(close => close()))
})
let from = 43_000 + (process.pid % 1_000)
function proxyWith(more: Partial<EgressProxyInput> = {}) {
  from += 64
  const said: string[] = []
  const proxy = createEgressProxy({
    ports: { from, count: 60 },
    limits: { holdMs: 1_500, connections: 64 },
    upstream: { host: '127.0.0.1', port: above.port, bypass: [] },
    diagnose: line => said.push(line),
    ...more,
  })
  closing.push(() => proxy.close())
  return { proxy, said }
}
async function doorIn(
  proxy: ReturnType<typeof proxyWith>['proxy'],
  answer: (key: string) => ReachAnswer | Promise<ReachAnswer> = () => OPEN,
  more: Partial<DoorInput> = {},
) {
  const asked: string[] = []
  const records: ConnectionRecord[] = []
  const ask: Asker = async ({ destination }) => {
    asked.push(destination.key)
    return answer(destination.key)
  }
  const door = await proxy.open({
    holder: { id: 'one', ask },
    write: async record => void records.push(record),
    ...more,
  })
  if (door === undefined) throw new Error('no door')
  return { door, asked, records, ask }
}

describe('a sandbox and its door', () => {
  it('goes out by the proxy of the machine, and is told what went', async () => {
    const { door, records } = await doorIn(proxyWith().proxy)
    const { client, isOpen, body } = await tunnel(door.port, 'a.test:443')
    expect(isOpen).toBe(true)
    client.write('hello')
    await until(() => body() === 'hello')
    expect(above.taken).toContain('a.test:443')
    expect(await door.report()).toEqual({
      reached: [{ to: 'a.test:443', times: 1, sentBytes: 5, receivedBytes: 5 }],
      unreached: [],
      refused: [],
    })
    expect(records).toEqual([
      { kind: 'opening', call: 'one', connection: '1', to: 'a.test:443', because: 'told so' },
    ])
    expect((await tunnel(door.port, 'nobody.test:443')).status).toContain('502')
  })

  it('each knows only its own, fifty at once', async () => {
    const { proxy } = proxyWith()
    const doors = await Promise.all(Array.from({ length: 50 }, () => doorIn(proxy)))
    expect(new Set(doors.map(({ door }) => door.port)).size).toBe(50)
    await Promise.all(doors.map(({ door }, index) => tunnel(door.port, `h${index}.test:443`)))
    expect(doors.map(({ asked }) => asked)).toEqual(doors.map((_, index) => [`h${index}.test:443`]))
  })

  it('has none when every port is taken, and one again when one is given back', async () => {
    const { proxy } = proxyWith()
    const doors = []
    for (let index = 0; index < 60; index += 1) doors.push(await doorIn(proxy))
    const more: DoorInput = {
      holder: { id: 'x', ask: async () => OPEN },
      write: async () => undefined,
    }
    expect(await proxy.open(more)).toBeUndefined()
    await doors[0]!.door.close()
    expect((await proxy.open(more))?.port).toBe(doors[0]!.door.port)
  })

  it('lets nothing go of which no line could be written', async () => {
    const { door } = await doorIn(proxyWith().proxy, undefined, {
      write: () => Promise.reject(new Error('the disk is full')),
    })
    const before = above.taken.length
    expect((await tunnel(door.port, 'a.test:443')).status).toContain('could not be written')
    expect(above.taken).toHaveLength(before)
  })

  it('lets nothing go when who is asked throws', async () => {
    const { door } = await doorIn(proxyWith().proxy, () => Promise.reject(new Error('broken')))
    expect((await tunnel(door.port, 'a.test:443')).status).toContain('could not be told')
  })

  it('gives up the question with the call that is over, and heeds no late answer', async () => {
    let settle: (answer: ReachAnswer) => void = () => undefined
    const signals: AbortSignal[] = []
    const { door } = await doorIn(proxyWith().proxy, undefined, {
      holder: {
        id: 'one',
        ask: ({ signal }) => {
          signals.push(signal)
          return new Promise(answer => (settle = answer))
        },
      },
    })
    const waiting = tunnel(door.port, 'a.test:443')
    await until(() => signals.length === 1)
    await door.heldBy(null)
    expect((await waiting).status).toContain('is over')
    await until(() => signals[0]!.aborted)
    await door.heldBy({ id: 'two', ask: async () => shut('not for two') })
    settle(OPEN)
    expect((await tunnel(door.port, 'a.test:443')).status).toContain('not for two')
  })
})

describe('when the proxy goes down', () => {
  const kill = (proxyPid: number) => process.kill(proxyPid, 'SIGKILL')
  const childrenHere = () =>
    execFileSync('/bin/sh', ['-c', `pgrep -P ${process.pid} -f egress-proxy || true`], {
      encoding: 'utf8',
    })
      .split('\n')
      .filter(Boolean)
      .map(Number)

  it('cuts everything, writes that, and comes back at the same port with nothing open', async () => {
    const { proxy } = proxyWith()
    const brought = destinationOf('given.test:443')!
    const { door, asked, records } = await doorIn(proxy, undefined, {
      opened: [{ destination: brought, by: OPEN }],
    })
    const { client } = await tunnel(door.port, 'given.test:443')
    expect(asked).toEqual([])
    const cut = new Promise(settle => client.once('close', settle))
    client.resume()
    client.on('end', () => client.end())
    childrenHere().forEach(kill)
    await cut
    await until(() => records.at(-1)?.kind === 'lost')
    await expect
      .poll(async () => (await tunnel(door.port, 'given.test:443')).isOpen, { timeout: 10_000 })
      .toBe(true)
    expect(asked).toEqual(['given.test:443'])
    expect((await door.report()).lost).toBe(true)
    expect((await door.report()).lost).toBeUndefined()
  })
})

describe('whatever bytes come', () => {
  const hosts = [
    'ok.test',
    'OK.test.',
    'evil.test',
    'evil.test\x00.ok.test',
    'ok.test@evil.test',
    'ok.test:80@evil.test',
    'evil.test#ok.test',
    'evil.test/ok.test',
    'evil.test\\ok.test',
    'evil.test%2eok.test',
    '[::1]',
    '[::ffff:7f00:1]',
    '127.1',
    '0',
    '0x7f000001',
    'ok.test\t',
    ' ok.test',
    'xn--',
    'a'.repeat(300),
    '..',
    '-',
    '',
  ]
  /** The same ones for the same seed. */
  function* attempts(count: number, seed: number) {
    let state = seed
    const upTo = (most: number) => {
      state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7f_ff_ff_ff
      return state % most
    }
    const pick = <T>(all: readonly T[]): T => all[upTo(all.length)]!
    for (let index = 0; index < count; index += 1) {
      const [host, port] = [pick(hosts), pick(['443', '0', '65536', '-1', '4430', ' 443', 'x'])]
      const bytes = pick([
        () =>
          Buffer.from(
            `CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${pick(hosts)}\r\n\r\nhello`,
            'latin1',
          ),
        () =>
          Buffer.from(
            `GET http://${host}:${port}/ HTTP/1.1\r\nHost: ok.test\r\n${pick(['', 'Transfer-Encoding: chunked\r\nContent-Length: 5\r\n', 'Connection: host\r\n', 'Expect: 100-continue\r\nContent-Length: 3\r\n'])}\r\n${pick(['', 'abc', '5\r\nhello\r\n0\r\n\r\n', 'GET http://evil.test/ HTTP/1.1\r\n\r\n'])}`,
            'latin1',
          ),
        () => socksTo(host.slice(0, 255), 443),
        () => Buffer.from(Array.from({ length: upTo(200) }, () => upTo(256))),
      ])()
      for (let turn = upTo(3); turn > 0 && bytes.length > 0; turn -= 1)
        bytes[upTo(bytes.length)] = upTo(256)
      yield { bytes, cut: upTo(Math.max(bytes.length, 1)), stay: 10 + upTo(30) }
    }
  }
  const throwAt = (
    port: number,
    { bytes, cut, stay }: { bytes: Buffer; cut: number; stay: number },
  ) =>
    new Promise<void>(settle => {
      const client = net.connect(port, '127.0.0.1')
      const over = () => {
        clearTimeout(timer)
        client.destroy()
        settle()
      }
      const timer = setTimeout(over, stay)
      client.on('error', over)
      client.on('close', over)
      client.on('data', () => undefined)
      client.write(bytes.subarray(0, cut))
      setImmediate(() => client.destroyed || client.write(bytes.subarray(cut)))
    })

  it('nothing goes where nobody let it, all that goes is written down, and the proxy stands', async () => {
    const { proxy, said: told } = proxyWith()
    const isRight = (key: string) => key.startsWith('ok.test:')
    const { door, records } = await doorIn(proxy, key => (isRight(key) ? OPEN : shut('no')))
    const before = above.taken.length
    const all = [...attempts(4_000, 7)]
    await Promise.all(
      Array.from({ length: 40 }, async () => {
        for (let next = all.pop(); next !== undefined; next = all.pop())
          await throwAt(door.port, next)
      }),
    )
    await sleep(300)
    const taken = above.taken.slice(before)
    const written = records.flatMap(line => (line.kind === 'opening' ? [String(line.to)] : []))
    expect(taken.length).toBeGreaterThan(20)
    expect(taken.filter(key => !isRight(key))).toEqual([])
    for (const key of new Set(taken))
      expect(written.filter(each => each === key).length).toBeGreaterThanOrEqual(
        taken.filter(each => each === key).length,
      )
    expect(told).toEqual([])
    expect(await said(door.port, 'GET / HTTP/1.1\r\n\r\n')).toContain('400')
  })
})
